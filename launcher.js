import { createEditor } from "./editor.js";
// App definitions and actions ship with the PWA. Remote values are data only.
const registry = [
  {
    id: "codex",
    label: "Codex",
    detail: "Sessions & chat",
    path: "M3 4h18v13H9l-5 4V4M8 9h8M8 13h5",
    color: "#a7ec99",
  },
  {
    id: "shell",
    label: "Shell",
    detail: "Live terminal",
    path: "M4 6l6 6-6 6m9 0h7",
    color: "#72ddbe",
  },
  {
    id: "neovim",
    label: "Neovim",
    detail: "Edit files on host",
    color: "#9fddaa",
    path: "M4 20V4l5 4 11 12V4l-4 3v5M4 4l4 5v8z",
  },
  {
    id: "tmux",
    label: "tmux",
    detail: "Windows & panes",
    path: "M3 4h18v16H3zM11 4v16m0-8h10",
    color: "#97baff",
    render: windows,
    action: "tmux.list",
  },
  {
    id: "notes",
    label: "Notes",
    detail: "Host scratchpad",
    path: "M5 3h14v12l-6 6H5zM13 21v-6h6M9 8h6m-6 4h3",
    color: "#ffd48a",
    render: notes,
    action: "notes.read",
  },
  {
    id: "gpu",
    label: "NVIDIA",
    detail: "GPU activity",
    path: "M5 5h14v14H5zM9 9h6v6H9zM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3",
    color: "#b2da83",
    render: gpu,
    action: "gpu",
  },
  {
    id: "tailscale",
    label: "Tailscale",
    detail: "Network & peers",
    path: "M12 8v4M6 16l6-4 6 4M9 5a3 3 0 1 0 6 0 3 3 0 1 0-6 0M2 18a3 3 0 1 0 6 0 3 3 0 1 0-6 0m14 0a3 3 0 1 0 6 0 3 3 0 1 0-6 0",
    color: "#7ad2ef",
    render: network,
    action: "tailscale",
  },
  {
    id: "jupyter",
    label: "Jupyter",
    detail: "Run a cell",
    path: "M3 10q9-10 18 0M3 14q9 10 18 0M7 3h.1M17 21h.1",
    color: "#ffa07a",
    render: kernels,
    action: "kernel.list",
  },
  {
    id: "updates",
    label: "Updates",
    detail: "Windows host & PWA",
    path: "M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5",
    color: "#8acfff",
    render: updates,
    action: "update.status",
  },
  {
    id: "settings",
    label: "Settings",
    detail: "Trust & preferences",
    path: "M4 7h5m4 0h7M4 17h9m4 0h3M9 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0m4 10a2 2 0 1 0 4 0 2 2 0 1 0-4 0",
    color: "#b8bcd5",
  },
];
const $ = (s) => document.querySelector(s);
function el(tag, text, cls) {
  const n = document.createElement(tag);
  if (text != null) n.textContent = text;
  if (cls) n.className = cls;
  return n;
}
function button(text, fn) {
  const n = el("button", text);
  n.onclick = fn;
  return n;
}
function card(parent, title, detail) {
  const box = el("div", null, "appCard");
  box.append(el("strong", title), el("span", detail));
  parent.append(box);
}
function editor(label) {
  const field = el("textarea");
  field.setAttribute("aria-label", label);
  field.spellcheck = false;
  field.autocomplete = "off";
  field.autocapitalize = "off";
  return field;
}

function updates(api, data) {
  const { body, act } = api;
  const { Current, Latest, Pending, State } = data;
  function request(action, args = {}) {
    act(action, args, (next) => {
      body.replaceChildren();
      updates(api, next);
    });
  }
  card(body, "Windows host & PWA", "Running " + Current);
  if (State === "restarting") {
    api.restarting();
    card(
      body,
      "Restart requested",
      "Wait for Pollux to start, then reload and sign in again.",
    );
    return;
  }
  if (Pending && State !== "staging" && State !== "checking") {
    card(
      body,
      Pending + " verified and staged",
      data.CanRestart
        ? "Save your work before restarting. All clients will disconnect."
        : data.RestartBlocked ||
            "Restart Pollux on Windows, then reload this app.",
    );
    if (data.CanRestart) {
      body.append(
        button("Restart and apply", () => {
          if (
            confirm(
              "Restart Pollux to apply " +
                Pending +
                "? All clients will disconnect. Reopen Shell or Neovim to resume your work. Reload and sign in again after the restart.",
            )
          ) {
            request("update.restart", { target: Pending });
          }
        }),
      );
    }
    return;
  }
  if (State === "checking" || State === "staging") {
    body.append(
      el(
        "p",
        State === "checking"
          ? "Checking GitHub Releases…"
          : "Downloading and verifying the update…",
      ),
    );
    const versionCard = body.firstChild;
    setTimeout(() => {
      if (body.isConnected && body.firstChild === versionCard)
        request("update.status");
    }, 2000);
    return;
  }
  if (State === "failed") {
    body.append(
      el(
        "p",
        "Update failed. Your running version is unchanged. Retry or run Pollux.ps1 -UpdateNow on Windows for details.",
      ),
    );
  } else if (Latest && Latest !== Current) {
    card(
      body,
      Latest + " available",
      "Download and verify the latest stable release now. It takes effect on the next host restart.",
    );
    body.append(button("Stage update", () => request("update.stage")));
  } else if (Latest) {
    body.append(el("p", "You're up to date."));
  }
  body.append(button("Check for updates", () => request("update.check")));
}

function windows({ body, act, open }, items) {
  const choose = (action, target) =>
    act(action, { target }, () => open("shell"));
  body.append(button("＋ New window", () => choose("tmux.new")));
  for (const item of items) {
    const row = button(item.Name, () => choose("tmux.select", item.ID));
    row.append(
      el(
        "span",
        (item.Active ? "Active · " : "") +
          item.Panes +
          (item.Panes === "1" ? " pane" : " panes"),
      ),
    );
    body.append(row);
  }
}
function gpu({ body }, items) {
  if (!items?.length) body.append("No GPUs found.");
  for (const [index, name, load, used, total, temp] of items ?? []) {
    card(
      body,
      index + " · " + name,
      load + "% load  ·  " + temp + " °C  ·  " + used + " / " + total + " MiB",
    );
    const meter = el("meter");
    meter.max = 100;
    meter.value = Number(load) || 0;
    meter.setAttribute("aria-label", "GPU utilization");
    body.lastChild.append(meter);
  }
}
function network({ body }, status) {
  card(
    body,
    status.Self.HostName + " · " + status.BackendState,
    (status.Self.TailscaleIPs ?? []).join(" · "),
  );
  const peers = Object.values(status.Peer ?? {});
  body.append(el("h3", "Peers (" + peers.length + ")"));
  for (const peer of peers.sort(
    (a, b) => Number(b.Online) - Number(a.Online),
  )) {
    card(
      body,
      peer.HostName,
      (peer.Online ? "Online" : "Offline") +
        " · " +
        (peer.TailscaleIPs ?? []).join(" · "),
    );
  }
}
function notes({ body, act, dirty }, data) {
  const field = editor("Notes");
  field.value = data.text;
  field.oninput = () => dirty(true);
  body.append(
    el(
      "p",
      "Saved as plain text on this host. Unsaved edits are lost on disconnect.",
    ),
    field,
    button("Save on host", () =>
      act(
        "notes.save",
        { text: field.value, revision: data.revision },
        (saved) => {
          data.revision = saved.revision;
          dirty(false);
          return "Saved on host";
        },
      ),
    ),
  );
}
function kernels({ body, act, dirty }, names) {
  if (!names.length) {
    body.append("No kernels installed.");
    return;
  }
  const field = editor("Code"),
    select = el("select"),
    output = el("pre");
  select.setAttribute("aria-label", "Kernel");
  for (const name of names) select.append(el("option", name));
  field.oninput = () => dirty(!!field.value);
  body.append(
    el(
      "p",
      "Run trusted code only. Each run starts a fresh kernel with your SSH account’s permissions.",
    ),
    select,
    field,
    button("Run cell", () => {
      if (!field.value.trim()) return;
      output.textContent = "";
      act(
        "kernel.run",
        { target: select.value, text: field.value },
        (result) => {
          output.textContent = result || "No text output";
        },
      );
    }),
    output,
  );
}

export function createLauncher(send, activate, native = false) {
  const apps = registry
    .filter((app) => native || app.id !== "updates")
    .map((app) =>
      native && app.id === "tmux"
        ? { ...app, label: "Terminals", detail: "psmux windows" }
        : app,
    );

  const root = $("#apps"),
    session = $("#session"),
    pending = new Map(),
    views = new Map();
  let editor;
  let seq = 0,
    current,
    restarting = false,
    disposed = false;
  function invoke(action, args = {}) {
    return new Promise((resolve, reject) => {
      const id = ++seq;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(Error("Timed out. Verify host state before retrying."));
      }, 38000);
      pending.set(id, { resolve, reject, timer });
      send(JSON.stringify({ id, action, ...args }));
    });
  }
  function receive(value) {
    const result = JSON.parse(value);
    if (result.editor) {
      editor?.receive(result.editor);
      return;
    }
    const { ID, Body, Error: problem } = result,
      job = pending.get(ID);
    if (!job) return;
    clearTimeout(job.timer);
    pending.delete(ID);
    if (problem) {
      job.reject(Error(problem));
      return;
    }
    const data = JSON.parse(Body);
    if (data?.error) job.reject(Error(data.error));
    else job.resolve(data);
  }
  function panel({ id, label, render, action }) {
    const view = el("div", null, "appView"),
      bar = el("div", null, "bar"),
      status = el("p"),
      body = el("fieldset");
    let edited = false;
    status.setAttribute("role", "status");
    const refresh = button("Refresh", load);
    bar.append(el("h2", label), refresh);
    view.append(bar, status, body);
    function dirty(flag) {
      edited = flag;
      status.textContent = flag ? "Unsaved" : "";
    }
    async function act(action, args, complete) {
      if (body.disabled) return;
      body.disabled = refresh.disabled = true;
      status.textContent = "Working…";
      try {
        const data = await invoke(action, args);
        if (disposed) return;
        status.textContent = complete(data) || "";
      } catch (e) {
        status.textContent = e.message;
      } finally {
        body.disabled = refresh.disabled = false;
      }
    }
    const api = {
      body,
      act,
      dirty,
      restarting: () => {
        restarting = true;
      },
      open: (next) => {
        if (current === id) open(next);
      },
    };
    function load() {
      if (edited && !confirm("Discard your edits and reload?")) return;
      act(action, {}, (data) => {
        body.replaceChildren();
        edited = false;
        render(api, data);
      });
    }
    load();
    return view;
  }
  const home = el("div", null, "appView"),
    grid = el("div", null, "appGrid"),
    header = el("div", null, "bar launcherHead"),
    market = el("div", null, "appView marketplace"),
    list = el("div", null, "catalog"),
    search = el("input"),
    summary = el("p"),
    empty = el("p", "Your launcher is empty. Open Marketplace to add apps."),
    restore = button("Restore all", () => {
      hidden.clear();
      update(true);
    });
  const browse = button("Marketplace", () => open("marketplace"));
  browse.id = "marketplace";
  browse.prepend(
    iconFor({
      path: "M3 10V4h6v6zM15 10V4h6v6zM3 20v-6h6v6zM18 14v7m-3.5-3.5h7",
      color: "var(--accent)",
    }),
  );
  header.append(el("h2", "Desktop apps"), browse);
  home.append(header, grid, empty);
  const heading = el("div", null, "bar");
  heading.append(el("h2", "Marketplace"), restore);
  search.type = "search";
  search.placeholder = "Search apps";
  search.setAttribute("aria-label", "Search apps");
  summary.setAttribute("role", "status");
  market.append(
    heading,
    el(
      "p",
      "Choose shortcuts for this browser. Removing a shortcut leaves the app and its sessions running.",
    ),
    search,
    summary,
    list,
  );
  views.set("marketplace", market);

  // Only locally registered IDs can become launchers. Never run code from storage.
  const preference = "pollux.hiddenApps.v1";
  const hidden = new Set(),
    entries = [];
  try {
    const saved = JSON.parse(localStorage.getItem(preference));
    if (Array.isArray(saved))
      for (const { id } of registry) if (saved.includes(id)) hidden.add(id);
  } catch {}
  function iconFor({ path, color }) {
    const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg"),
      stroke = document.createElementNS(icon.namespaceURI, "path");
    icon.setAttribute("viewBox", "0 0 24 24");
    icon.setAttribute("aria-hidden", "true");
    stroke.setAttribute("d", path);
    icon.append(stroke);
    icon.style.color = color;
    return icon;
  }
  for (const app of apps) {
    const { id, label, detail } = app;
    const tile = button(null, () =>
      id === "settings" ? $("#settings").click() : open(id),
    );
    tile.id = "app-" + id;
    tile.append(iconFor(app), el("strong", label), el("span", detail));
    const row = el("div", null, "catalogRow"),
      copy = el("div");
    copy.append(el("strong", label), el("span", detail));
    const toggle = button("", () => {
      if (hidden.has(id)) hidden.delete(id);
      else hidden.add(id);
      update(true);
    });
    row.append(iconFor(app), copy, toggle);
    list.append(row);
    entries.push({ app, tile, row, toggle });
  }
  let temporary = false;
  function update(save = false) {
    if (save) {
      try {
        if (hidden.size)
          localStorage.setItem(preference, JSON.stringify([...hidden]));
        else localStorage.removeItem(preference);
        temporary = false;
      } catch {
        temporary = true;
      }
    }
    grid.replaceChildren();
    const query = search.value.trim().toLowerCase();
    let matches = 0;
    for (const { app, tile, row, toggle } of entries) {
      const add = hidden.has(app.id);
      if (!add) grid.append(tile);
      toggle.textContent = add ? "＋ Add" : "Remove";
      toggle.classList.toggle("add", add);
      toggle.setAttribute("aria-label", (add ? "Add " : "Remove ") + app.label);
      row.hidden = !(app.label + " " + app.detail + " " + app.id)
        .toLowerCase()
        .includes(query);
      if (!row.hidden) matches++;
    }
    empty.hidden = grid.childElementCount > 0;
    restore.disabled = grid.childElementCount === apps.length;
    summary.textContent =
      (matches
        ? grid.childElementCount + " of " + apps.length + " on your launcher"
        : "No matching apps") +
      (temporary ? " · Changes only last until disconnect." : "");
  }
  search.oninput = () => update();
  update();
  function open(id) {
    if (disposed) return;
    current = id;
    if (id === "marketplace") {
      search.value = "";
      update();
    }
    const app = apps.find((a) => a.id === id);
    const deck = id !== "shell" && id !== "codex";
    session.classList.toggle("deck", deck);
    session.classList.toggle("chat", id === "codex");
    $("#appTitle").textContent = app?.label ?? "Pollux";
    $("#home").hidden = !id;
    $("#mode").hidden = deck;
    $("#expand").hidden = id !== "shell";
    $("#mode").textContent = id === "shell" ? "Chat" : "Terminal";
    root.hidden = !deck;
    if (id === "tmux" || id === "updates") views.delete(id);
    if (id === "neovim" && !editor) {
      editor = createEditor(send);
      views.set(id, editor.view);
    }
    if (app?.render && !views.has(id)) views.set(id, panel(app));
    root.replaceChildren(views.get(id) ?? home);
    root.scrollTop = 0;
    activate(id);
  }
  $("#home").onclick = () => open(null);
  $("#mode").onclick = () => open(current === "shell" ? "codex" : "shell");
  open(null);
  return {
    native,
    get restarting() {
      return restarting;
    },
    windows: () => open("tmux"),
    invoke,
    receive,
    dispose() {
      disposed = true;
      for (const job of pending.values()) {
        clearTimeout(job.timer);
        job.reject(Error("Disconnected"));
      }
      pending.clear();
      editor?.dispose();
      views.clear();
      root.replaceChildren();
      root.hidden = true;
      $("#home").onclick = $("#mode").onclick = null;
    },
  };
}
