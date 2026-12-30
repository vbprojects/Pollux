// SSH attaches to a persistent app-server. No web requests,
// HTML interpretation, or local transcript persistence.
const $ = (id) => document.getElementById(id);
function node(tag, text) {
  const el = document.createElement(tag);
  el.textContent = text;
  return el;
}
const title = (t) => t.name || t.preview || "Untitled session";

export function createChat(write) {
  // Keep live turn IDs and unanswered requests independent of the visible pane.
  const running = new Map(),
    approvals = new Map(),
    completed = new Map();
  const turnFor = (id) => running.get(id);
  const waiting = (id) =>
    Array.from(approvals.values()).find((m) => m.params.threadId === id);
  const pending = new Map(),
    items = new Map(),
    changes = new Map(),
    drafts = new Map();
  const list = $("threadList"),
    timeline = $("timeline"),
    message = $("message");
  let seq = 0,
    disposed = false,
    offline = false,
    ready = false,
    loading = false,
    poll;
  let threads = [],
    cursor,
    current,
    resumed = false,
    busy = false,
    approval;
  const emit = (obj) => {
    if (!disposed && !offline) write(JSON.stringify(obj));
  };
  function report(text = "") {
    if (disposed) return;
    $("chatError").textContent = text;
    $("chatError").hidden = !text;
  }
  function request(method, params) {
    if (offline || disposed)
      return Promise.reject(Error("Codex is disconnected."));
    const id = ++seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        fail(
          "Codex did not respond. Check the host and reconnect before retrying.",
        );
      }, 60000);
      pending.set(id, { resolve, reject, timer });
      emit({ id, method, params });
    });
  }
  function settle(error) {
    for (const task of pending.values()) {
      clearTimeout(task.timer);
      task.reject(Error(error));
    }
    pending.clear();
  }
  function fail(reason) {
    if (disposed || offline) return;
    offline = true;
    ready = busy = false;
    running.clear();
    approvals.clear();
    clearApproval();
    settle(reason);
    if (!threads.length)
      list.replaceChildren(
        node("p", "Chat disconnected. Switch to Terminal or reconnect."),
      );
    controls();
    report(reason);
  }
  function controls() {
    if (disposed) return;
    const turnId = turnFor(current?.id);
    $("newChat").disabled = !ready || busy;
    $("refresh").disabled = $("older").disabled = !ready || loading;
    $("sendChat").disabled =
      !ready || busy || !!turnId || !message.value.trim();
    $("sendChat").hidden = !!turnId;
    $("interrupt").hidden = !turnId;
    $("back").disabled = busy;
    $("directory").disabled = busy;
    $("progress").textContent = busy ? "Opening…" : turnId ? "Working…" : "";
    for (const row of list.children)
      if (row.tagName === "BUTTON") row.disabled = busy;
  }
  function renderList() {
    list.replaceChildren();
    const query = $("search").value.trim().toLowerCase();
    const active = (t) => running.has(t.id) || t.status?.type === "active";
    const ordered = threads
      .slice()
      .sort((a, b) => Number(active(b)) - Number(active(a)));
    const count = ordered.filter(active).length;
    $("sessionsLabel").textContent = count
      ? "Sessions · " + count + " active"
      : "Sessions";
    for (const t of ordered) {
      if (![title(t), t.preview, t.cwd].join(" ").toLowerCase().includes(query))
        continue;
      const row = node("button", "");
      row.className = "thread";
      row.setAttribute("aria-current", String(t.id === current?.id));
      const date = new Date(t.updatedAt * 1000).toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
      });
      row.append(
        node("span", title(t)),
        node("small", (t.cwd?.split(/[\\/]/).pop() || "/") + "  ·  " + date),
      );
      if (active(t)) {
        row.classList.add("running");
        const asked = waiting(t.id) || t.status?.activeFlags?.length;
        row.append(node("b", asked ? "Needs input" : "Running"));
        row.classList.toggle("waiting", !!asked);
      }
      row.onclick = () => open(t.id);
      list.append(row);
    }
    if (!list.children.length)
      list.append(
        node(
          "p",
          loading
            ? "Loading sessions…"
            : query
              ? "No matching sessions."
              : "Start a new chat to get going.",
        ),
      );
    $("older").hidden = !cursor;
    controls();
  }
  async function refresh(more = false) {
    if (loading || !ready || disposed) return;
    clearTimeout(poll);
    loading = true;
    renderList();
    try {
      const result = await request("thread/list", {
        limit: 40,
        sortKey: "updated_at",
        modelProviders: [],
        cursor: more ? cursor : null,
      });
      if (disposed) return;
      threads = [
        ...new Map(
          [...(more ? threads : []), ...result.data].map((t) => [t.id, t]),
        ).values(),
      ];
      for (const [id] of running) {
        if (!threads.some((t) => t.id === id))
          threads.push(
            id === current?.id
              ? current
              : { id, name: "Active session", updatedAt: Date.now() / 1000 },
          );
      }
      cursor = result.nextCursor;
      // Restored sessions stream after resume. Poll unopened sessions for completion.
      if (
        !more &&
        threads.some((t) => t.status?.type === "active" && !running.has(t.id))
      )
        poll = setTimeout(() => refresh(), 15000);
    } catch (e) {
      report(e.message);
    } finally {
      loading = false;
      if (!disposed) renderList();
    }
  }
  function showItem(item, delta = false, history = false) {
    const kind = item.type;
    let text;
    if (kind === "userMessage")
      text = item.content.map((c) => c.text ?? "[" + c.type + "]").join("\n");
    else if (kind === "agentMessage" || kind === "plan") text = item.text;
    else if (kind === "commandExecution")
      text = "$ " + item.command + " · " + item.status;
    else if (kind === "fileChange")
      text =
        "Files · " +
        item.status +
        "\n" +
        item.changes.map((c) => c.path).join("\n");
    else if (kind === "mcpToolCall")
      text = item.server + " / " + item.tool + " · " + item.status;
    else return;
    if (kind === "fileChange") {
      if (item.status === "inProgress") changes.set(item.id, item.changes);
      else changes.delete(item.id);
    }
    const follow =
      !history &&
      timeline.scrollHeight - timeline.clientHeight - timeline.scrollTop < 90;
    let entry = items.get(item.id);
    if (!entry) {
      const block = node("div", "");
      block.className =
        "entry " +
        (["agentMessage", "userMessage"].includes(kind) ? kind : "activity");
      entry = node("div", "");
      block.append(entry);
      timeline.append(block);
      items.set(item.id, entry);
    }
    if (delta) entry.append(document.createTextNode(text));
    else entry.textContent = text;
    if (follow) timeline.scrollTop = timeline.scrollHeight;
  }
  function show(thread) {
    clearApproval();
    current = thread;
    const live = thread.turns?.findLast((t) => t.status === "inProgress");
    if (live) running.set(thread.id, live.id);
    else if (thread.status?.type === "idle") running.delete(thread.id);
    $("workspace").classList.add("open");
    $("emptyChat").hidden = true;
    $("chatView").hidden = false;
    $("title").textContent = thread.id ? title(thread) : "New chat";
    $("folder").textContent = thread.cwd || "Host working directory";
    $("directory").hidden = !!thread.id;
    timeline.replaceChildren();
    items.clear();
    changes.clear();
    for (const turn of thread.turns || []) {
      for (const item of turn.items) showItem(item, false, true);
      if (turn.error) timeline.append(node("p", turn.error.message));
    }
    timeline.scrollTop = timeline.scrollHeight;
    displayApproval();
    renderList();
  }
  async function open(id) {
    if (busy || !ready) return;
    if (current) drafts.set(current.id, message.value);
    busy = true;
    controls();
    report();
    try {
      let live =
        id &&
        (running.has(id) ||
          threads.find((t) => t.id === id)?.status?.type === "active");
      let t =
        id && !live
          ? (await request("thread/read", { threadId: id, includeTurns: true }))
              .thread
          : {};
      live = live || t.status?.type === "active";
      if (live) t = (await request("thread/resume", { threadId: id })).thread;
      if (disposed) return;
      resumed = !!live;
      message.value = drafts.get(id) || "";
      show(t);
    } catch (e) {
      report(e.message);
    } finally {
      busy = false;
      controls();
    }
  }
  function started(id, turn) {
    if (completed.get(id) === turn.id) return;
    running.set(id, turn.id);
    if (!threads.some((t) => t.id === id) && current?.id === id)
      threads.unshift(current);
    renderList();
    displayApproval();
  }
  function finish(id, turn) {
    if (running.has(id) && running.get(id) !== turn.id) return;
    completed.set(id, turn.id);
    running.delete(id);
    for (const [key, m] of approvals)
      if (m.params.threadId === id) approvals.delete(key);
    const row = threads.find((t) => t.id === id);
    if (row) row.status = { type: "idle" };
    if (id === current?.id) {
      clearApproval();
      if (turn.error) report(turn.error.message);
      else if (turn.status === "interrupted") report("Turn stopped.");
    }
    renderList();
    refresh();
  }
  async function send() {
    const text = message.value;
    if (!current || !ready || busy || running.has(current.id) || !text.trim())
      return;
    const cwd = $("directory").value.trim();
    if (!current.id && cwd && !/^(?:\/|[A-Za-z]:[\\/])/.test(cwd))
      return report("Use an absolute path on the host.");
    report();
    busy = true;
    controls();
    try {
      if (!resumed) {
        const id = current.id;
        const { thread } = await (id
          ? request("thread/resume", { threadId: id })
          : request("thread/start", cwd ? { cwd } : {}));
        if (disposed) return;
        resumed = true;
        drafts.delete(id);
        show(thread);
        if (running.has(thread.id))
          return report(
            "Already running. Your draft is ready for the next turn.",
          );
      }
      const { turn } = await request("turn/start", {
        threadId: current.id,
        input: [{ type: "text", text, text_elements: [] }],
      });
      if (disposed) return;
      if (message.value === text) message.value = "";
      if (!current.name && !current.preview) {
        current.preview = text;
        $("title").textContent = text;
      }
      started(current.id, turn);
    } catch (e) {
      report(e.message);
    } finally {
      busy = false;
      controls();
    }
  }
  function clearApproval() {
    approval = null;
    $("approval").hidden = true;
    $("approval").replaceChildren();
  }
  function challenge({ id, method, params: p }) {
    const command = method === "item/commandExecution/requestApproval";
    if (!command && method !== "item/fileChange/requestApproval") {
      emit({ id, error: { code: -32601, message: "Unsupported in Relay" } });
      report(
        "Codex requested an unsupported action. Use the CLI for this workflow.",
      );
      return;
    }
    approvals.set(id, { id, method, params: p });
    displayApproval();
    renderList();
  }
  function displayApproval() {
    const next = waiting(current?.id);
    if (
      !next ||
      approval != null ||
      next.params.turnId !== turnFor(current?.id)
    )
      return;
    const { id, method, params: p } = next;
    const command = method === "item/commandExecution/requestApproval";
    approval = id;
    const panel = $("approval");
    panel.hidden = false;
    const files = changes.get(p.itemId);
    panel.textContent =
      (command ? "Run command?" : "Allow file changes?") +
      "\n" +
      [
        p.cwd,
        p.reason,
        p.command,
        p.grantRoot,
        files?.map((c) => c.path + "\n" + c.diff).join("\n"),
      ]
        .filter(Boolean)
        .join("\n");
    const button = (label, decision) => {
      const b = node("button", label);
      b.onclick = () => {
        if (
          approval === id &&
          current?.id === p.threadId &&
          turnFor(p.threadId) === p.turnId &&
          approvals.delete(id)
        ) {
          clearApproval();
          emit({ id, result: { decision } });
          displayApproval();
          renderList();
        }
      };
      panel.append(b);
    };
    panel.append(node("br", ""));
    button("Decline", "decline");
    // Offer only narrowly scoped approvals with enough detail for review.
    if (
      command
        ? p.command &&
          (!p.kind || p.kind === "command") &&
          !p.networkApprovalContext
        : !p.grantRoot && files?.length && files.every((c) => c.diff)
    )
      button("Allow once", "accept");
  }
  function receive(line) {
    if (disposed || offline) return;
    if (!line)
      return fail(
        "Persistent Codex unavailable. Check codex app-server proxy on the host and replace the old Relay authorized_keys entry. Terminal is still available.",
      );
    try {
      const msg = JSON.parse(line);
      if (msg.id != null) {
        if (msg.method) return challenge(msg);
        const task = pending.get(msg.id);
        if (!task) return;
        pending.delete(msg.id);
        clearTimeout(task.timer);
        if (msg.error) task.reject(Error(msg.error.message));
        else task.resolve(msg.result);
        return;
      }
      const p = msg.params;
      if (msg.method === "serverRequest/resolved") {
        approvals.delete(p.requestId);
        if (p.requestId === approval) clearApproval();
        displayApproval();
        renderList();
        return;
      }
      if (msg.method === "turn/started") return started(p.threadId, p.turn);
      if (msg.method === "turn/completed") return finish(p.threadId, p.turn);
      if (msg.method === "thread/status/changed") {
        const t = threads.find((t) => t.id === p.threadId);
        if (t) t.status = p.status;
        renderList();
        return;
      }
      if (!current?.id || p?.threadId !== current.id) return;
      switch (msg.method) {
        case "item/started":
        case "item/completed":
          showItem(p.item);
          break;
        case "item/agentMessage/delta":
          showItem({ type: "agentMessage", id: p.itemId, text: p.delta }, true);
          break;
        case "error":
          report(p.error.message);
          break;
      }
    } catch {
      fail("Unexpected Codex response. Check the CLI version and SSH command.");
    }
  }
  $("search").oninput = renderList;
  $("refresh").onclick = () => {
    report();
    refresh();
  };
  $("older").onclick = () => refresh(true);
  $("newChat").onclick = () => open();
  $("back").onclick = () => $("workspace").classList.remove("open");
  $("sendChat").onclick = send;
  message.oninput = controls;
  message.onkeydown = (e) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      send();
    }
  };
  $("interrupt").onclick = async () => {
    try {
      const threadId = current.id,
        turnId = turnFor(threadId);
      if (turnId) await request("turn/interrupt", { threadId, turnId });
    } catch (e) {
      report(e.message);
    }
  };
  return {
    receive,
    async start() {
      controls();
      list.replaceChildren(node("p", "Connecting to Codex…"));
      try {
        await request("initialize", {
          clientInfo: { name: "relay", title: "Relay", version: "1.0.0" },
        });
        if (disposed) return;
        emit({ method: "initialized" });
        ready = true;
        refresh();
      } catch (e) {
        fail(e.message);
      }
    },
    dispose() {
      disposed = true;
      clearTimeout(poll);
      settle("Detached");
      clearApproval();
      drafts.clear();
      running.clear();
      approvals.clear();
      completed.clear();
      items.clear();
      changes.clear();
      threads = [];
      current = null;
      for (const id of [
        "threadList",
        "timeline",
        "folder",
        "title",
        "progress",
        "chatError",
      ])
        $(id).replaceChildren();
      for (const id of ["message", "directory", "search"]) $(id).value = "";
      $("workspace").classList.remove("open");
      $("emptyChat").hidden = false;
      $("chatView").hidden = $("chatError").hidden = $("older").hidden = true;
    },
  };
}
