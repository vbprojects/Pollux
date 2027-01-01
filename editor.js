// Neovim's external line grid is the source of truth. No ANSI parsing or
// browser copy of the file. Redraw batches are committed at "flush".
function node(tag, cls, text) {
  const el = document.createElement(tag);
  el.className = cls;
  if (text != null) el.textContent = text;
  return el;
}
function button(text, label, action) {
  const b = node("button", "", text);
  b.type = "button";
  b.title = label;
  b.setAttribute("aria-label", label);
  b.onclick = action;
  return b;
}
function color(rgb, fallback) {
  return Number.isInteger(rgb) && rgb >= 0
    ? "#" + rgb.toString(16).padStart(6, "0")
    : fallback;
}
export function createEditor(transmit) {
  const view = node("div", "nv"),
    bar = node("div", "nvBar"),
    title = node("strong", "nvTitle", "Untitled"),
    screen = node("div", "nvScreen"),
    canvas = node("canvas", "nvGrid"),
    ctx = canvas.getContext("2d"),
    input = node("textarea", "nvInput"),
    mode = node("strong", "nvMode", "Starting"),
    status = node("span", "nvStatus"),
    info = node("div", "nvInfo"),
    keys = node("div", "nvKeys"),
    motion = node("div", "nvMotion"),
    picker = node("div", "nvPicker"),
    path = node("input", "nvPath"),
    listing = node("div", "nvList");
  let grid = [],
    attrs = [],
    fg = "#e1e2eb",
    bg = "#14161b",
    row = 0,
    col = 0,
    cols = 0,
    rows = 0,
    active = false,
    started = false,
    disposed = false,
    insert = false,
    ctrl = false,
    frame = 0,
    folder = "",
    saveAs = false,
    modified = false,
    untitled = true;
  const cw = 9,
    ch = 21;
  function send(editor, extra = {}) {
    if (!disposed) transmit(JSON.stringify({ editor, ...extra }));
  }
  function message(text, error = false) {
    status.textContent = text;
    status.classList.toggle("nvError", error);
    status.title = text;
  }
  function focus() {
    if (active && picker.hidden) input.focus({ preventScroll: true });
  }
  function key(text) {
    if (active && picker.hidden) send("input", { text });
  }
  function run(text) {
    focus();
    key(text);
  }
  function browse(save) {
    if (!active) return;
    input.blur();
    picker.hidden = false;
    saveAs = save;
    choose.textContent = save ? "Save as" : "Open";
    path.placeholder = save ? "File name or full path" : "File or folder path";
    path.value = "";
    listing.replaceChildren();
    send("list", { text: folder });
  }
  const files = button("Files", "Browse host files", () => browse(false)),
    save = button("Save", "Save file", () =>
      untitled ? browse(true) : send("save"),
    ),
    retry = button("Retry", "Restart Neovim", () => {
      started = false;
      resize();
    });
  bar.append(files, title, save, retry);
  input.setAttribute("aria-label", "Neovim keyboard");
  input.autocomplete = "off";
  input.autocapitalize = "off";
  input.spellcheck = false;
  input.setAttribute("autocorrect", "off");
  input.wrap = "off";
  canvas.setAttribute("aria-label", "Neovim editing grid");
  status.setAttribute("role", "status");
  info.append(mode, status);
  const pathBar = node("div", "nvPathBar"),
    folderBar = node("div", "nvFolder"),
    parent = button("↑", "Parent folder", () =>
      send("list", { text: parent.dataset.path }),
    ),
    current = node("span", "nvTitle"),
    cancel = button("Close", "Close files", () => {
      picker.hidden = true;
      focus();
    });
  function choosePath() {
    if (!path.value) return;
    const name = path.value,
      sep = folder.includes("\\") ? "\\" : "/";
    const text = /^(?:[A-Za-z]:[\\/]|[\\/])/.test(name)
      ? name
      : folder + (folder.endsWith(sep) ? "" : sep) + name;
    if (!saveAs && /[\\/]$/.test(text)) send("list", { text });
    else send(saveAs ? "save" : "open", { text });
  }
  const choose = button("Open", "Confirm path", choosePath);
  path.setAttribute("aria-label", "Host file path");
  path.autocapitalize = "off";
  path.autocomplete = "off";
  path.spellcheck = false;
  path.onkeydown = (e) => {
    if (e.key === "Enter") choosePath();
    if (e.key === "Escape") cancel.click();
  };
  folderBar.append(parent, current, cancel);
  pathBar.append(path, choose);
  picker.append(folderBar, pathBar, listing);
  picker.hidden = true;
  function list(data) {
    folder = data.path;
    current.textContent = folder;
    parent.dataset.path = data.parent;
    parent.disabled = folder === data.parent;
    listing.replaceChildren();
    for (const item of data.items) {
      const b = button(
        (item.Dir ? "▸  " : "    ") + item.Name,
        item.Name,
        () => {
          if (item.Dir) send("list", { text: item.Path });
          else if (saveAs) path.value = item.Name;
          else send("open", { text: item.Path });
        },
      );
      b.className = item.Dir ? "nvDir" : "nvFile";
      listing.append(b);
    }
    if (data.more)
      listing.append(
        node("small", "", "First 500 entries. Enter a path for other files."),
      );
    if (!data.items.length) listing.append(node("small", "", "Empty folder"));
  }
  screen.append(canvas, input, picker);
  view.append(bar, screen, info, keys, motion);
  function toolbar(parent, text, label, fn) {
    const b = button(text, label, fn);
    b.onpointerdown = (e) => e.preventDefault();
    parent.append(b);
    return b;
  }
  toolbar(keys, "Esc", "Escape", () => {
    setCtrl(false);
    run("<Esc>");
  });
  const ins = toolbar(keys, "Insert", "Insert mode", () => run("<Esc>i"));
  const control = toolbar(keys, "Ctrl", "Control modifier", () => {
    setCtrl(!ctrl);
    focus();
  });
  function setCtrl(flag) {
    ctrl = flag;
    control.setAttribute("aria-pressed", flag);
  }
  setCtrl(false);
  for (const [name, label, value] of [
    ["Tab", "Tab", "<Tab>"],
    [":", "Command", "<Esc>:"],
    ["/", "Search", "<Esc>/"],
    ["↶", "Undo", "<Esc>u"],
    ["↷", "Redo", "<Esc><C-r>"],
    ["y", "Yank", "y"],
    ["p", "Put", "p"],
    ["New", "New buffer", "<Esc>:enew<CR>"],
    ["‹ buf", "Previous buffer", "<Esc>:bp<CR>"],
    ["buf ›", "Next buffer", "<Esc>:bn<CR>"],
  ])
    toolbar(keys, name, label, () => run(value));
  toolbar(keys, "Paste", "Paste clipboard text", async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (!disposed && view.isConnected && active && picker.hidden) paste(text);
    } catch {
      message(
        "Allow clipboard access or use your keyboard’s paste action.",
        true,
      );
    }
  });
  for (const [name, label, value] of [
    ["←", "Left", "<Left>"],
    ["↑", "Up", "<Up>"],
    ["↓", "Down", "<Down>"],
    ["→", "Right", "<Right>"],
    ["⌫", "Backspace", "<BS>"],
    ["↵", "Enter", "<CR>"],
  ])
    toolbar(motion, name, label, () => run(value));
  toolbar(motion, "⌨", "Toggle keyboard", () =>
    document.activeElement === input ? input.blur() : focus(),
  );
  function type(text) {
    if (ctrl && /^[a-zA-Z]$/.test(text)) {
      key("<C-" + text + ">");
      setCtrl(false);
    } else key(text.replaceAll("<", "<LT>"));
  }
  const named = {
    Escape: "Esc",
    ArrowLeft: "Left",
    ArrowRight: "Right",
    ArrowUp: "Up",
    ArrowDown: "Down",
    Backspace: "BS",
    Delete: "Del",
    Enter: "CR",
    Tab: "Tab",
    Home: "Home",
    End: "End",
    PageUp: "PageUp",
    PageDown: "PageDown",
  };
  input.onkeydown = (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      save.click();
      return;
    }
    if (
      e.isComposing ||
      e.metaKey ||
      e.key === "Process" ||
      e.key === "Unidentified"
    )
      return;
    const special = named[e.key];
    if (!special && e.key.length !== 1) return;
    if (e.ctrlKey && e.key.toLowerCase() === "v") return;
    if (e.getModifierState("AltGraph")) return;
    e.preventDefault();
    if (e.ctrlKey || e.altKey || special) {
      const mods =
        (e.ctrlKey ? "C-" : "") +
        (e.altKey ? "A-" : "") +
        (e.shiftKey && special ? "S-" : "");
      key("<" + mods + (special || e.key) + ">");
    } else type(e.key);
  };
  // A sentinel allows phone keyboards to issue backspace on an empty field.
  const reset = () => {
    input.value = " ";
    input.setSelectionRange(1, 1);
  };
  reset();
  input.oninput = (e) => {
    if (e.isComposing) return;
    if (e.inputType === "deleteContentBackward") key("<BS>");
    else if (e.inputType === "deleteContentForward") key("<Del>");
    else if (
      e.inputType === "insertLineBreak" ||
      e.inputType === "insertParagraph"
    )
      key("<CR>");
    else type(e.data ?? input.value.slice(1));
    reset();
  };
  input.onpaste = (e) => {
    e.preventDefault();
    paste(e.clipboardData.getData("text/plain"));
  };
  function paste(text) {
    if (text.length > 64000)
      message("Paste up to 64,000 characters at once.", true);
    else if (text) send("paste", { text });
  }
  function mouse(point, action, button = "left") {
    send("mouse", {
      row: Math.max(0, Math.min(rows - 1, Math.floor(point.y / ch))),
      col: Math.max(0, Math.min(cols - 1, Math.floor(point.x / cw))),
      button,
      action,
    });
  }
  function point(e) {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }
  let drag, hold;
  canvas.onpointerdown = (e) => {
    if (!active || !e.isPrimary) return;
    canvas.setPointerCapture(e.pointerId);
    const p = point(e);
    drag = { ...p, start: p, select: e.pointerType === "mouse", scroll: false };
    if (drag.select) mouse(p, "press");
    else
      hold = setTimeout(() => {
        if (drag) {
          drag.select = true;
          mouse(p, "press");
        }
      }, 400);
  };
  canvas.onpointermove = (e) => {
    if (!drag || !e.isPrimary) return;
    const p = point(e);
    if (drag.select) mouse(p, "drag");
    else if (Math.abs(p.y - drag.y) > 12) {
      clearTimeout(hold);
      drag.scroll = true;
      mouse(p, p.y < drag.y ? "down" : "up", "wheel");
      drag.y = p.y;
    }
  };
  function release(e) {
    if (!drag || !e.isPrimary) return;
    clearTimeout(hold);
    if (!drag.scroll) {
      if (!drag.select && e.type !== "pointercancel")
        mouse(drag.start, "press");
      if (drag.select || e.type !== "pointercancel") mouse(point(e), "release");
      if (e.type !== "pointercancel") focus();
    }
    drag = null;
  }
  canvas.onpointerup = canvas.onpointercancel = release;
  canvas.onwheel = (e) => {
    e.preventDefault();
    if (active) mouse(point(e), e.deltaY > 0 ? "down" : "up", "wheel");
  };
  function size() {
    return {
      cols: Math.min(300, Math.max(16, Math.floor(screen.clientWidth / cw))),
      rows: Math.min(120, Math.max(4, Math.floor(screen.clientHeight / ch))),
    };
  }
  function resize() {
    if (!screen.clientWidth || !screen.clientHeight) return;
    const dim = size();
    if (!started) {
      started = true;
      retry.hidden = true;
      save.disabled = files.disabled = true;
      message("Connecting to host…");
      send("start", dim);
    } else if (active && (dim.cols !== cols || dim.rows !== rows))
      send("resize", dim);
  }
  const observer = new ResizeObserver(resize);
  observer.observe(screen);
  function paint() {
    frame = 0;
    const dpr = Math.min(devicePixelRatio || 1, 3);
    const w = Math.round(cols * cw * dpr),
      h = Math.round(rows * ch * dpr);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      canvas.style.width = cols * cw + "px";
      canvas.style.height = rows * ch + "px";
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, cols * cw, rows * ch);
    for (let y = 0; y < rows; y++)
      for (let x = 0; x < cols; x++) {
        const [text, id] = grid[y][x] || [" ", 0],
          hl = attrs[id] || {};
        let front = color(hl.foreground, fg),
          back = color(hl.background, bg);
        if (hl.reverse) [front, back] = [back, front];
        const cursor = y === row && x === col;
        if (cursor && !insert) {
          back = "#a7ec99";
          front = "#11252b";
        }
        if (back !== bg) {
          ctx.fillStyle = back;
          ctx.fillRect(x * cw, y * ch, cw, ch);
        }
        if (text && text !== " ") {
          ctx.font =
            (hl.italic ? "italic " : "") +
            (hl.bold ? "bold " : "") +
            "15px monospace";
          ctx.fillStyle = front;
          ctx.fillText(
            text,
            x * cw,
            y * ch + 16,
            grid[y][x + 1]?.[0] === "" ? cw * 2 : cw,
          );
        }
        if (hl.underline || hl.undercurl) {
          ctx.fillStyle = front;
          ctx.fillRect(x * cw, y * ch + 19, cw, 1);
        }
      }
    if (insert) {
      ctx.fillStyle = "#a7ec99";
      ctx.fillRect(col * cw, row * ch, 2, ch);
    }
  }
  function redraw(events) {
    for (const [kind, ...calls] of events)
      for (const a of calls) {
        switch (kind) {
          case "default_colors_set":
            fg = color(a[0], fg);
            bg = color(a[1], bg);
            screen.style.background = bg;
            break;
          case "hl_attr_define":
            attrs[a[0]] = a[1];
            break;
          case "grid_resize":
            if (a[0] !== 1 || a[1] > 300 || a[2] > 120) break;
            cols = a[1];
            rows = a[2];
            grid = Array.from({ length: rows }, () => Array(cols));
            break;
          case "grid_clear":
            for (const line of grid) line.fill(null);
            break;
          case "grid_cursor_goto":
            row = a[1];
            col = a[2];
            break;
          case "grid_line": {
            const [, r, c, cells] = a;
            if (!grid[r]) break;
            let x = c,
              id = 0;
            for (const [text, attr, repeat = 1] of cells) {
              id = attr ?? id;
              for (let i = 0; i < repeat && x < cols; i++)
                grid[r][x++] = [text, id];
            }
            break;
          }
          case "grid_scroll": {
            const [, top, bottom, left, right, dy, dx] = a;
            const old = grid.map((line) => line.slice());
            for (let y = top; y < Math.min(rows, bottom); y++)
              for (let x = left; x < Math.min(cols, right); x++)
                grid[y][x] = old[y + dy]?.[x + dx];
            break;
          }
          case "mode_change":
            mode.textContent = a[0];
            insert = a[0].startsWith("insert");
            ins.setAttribute("aria-pressed", insert);
            break;
          case "set_title":
            title.textContent = a[0] || "Untitled";
            break;
          case "flush":
            if (!frame) frame = requestAnimationFrame(paint);
            break;
        }
      }
  }
  function receive(data) {
    if (data.buffers) {
      modified = data.buffers.modified;
      untitled = data.buffers.unnamed;
      save.title = modified ? "Save file · Unsaved changes" : "Save file";
    }
    if (data.closed) {
      active = false;
      retry.hidden = false;
      picker.hidden = true;
      save.disabled = files.disabled = true;
      mode.textContent = "Offline";
      message(data.closed, true);
      modified = false;
      untitled = true;
      setCtrl(false);
      clearTimeout(hold);
      drag = null;
      input.blur();
    }
    if (data.ready) {
      active = true;
      resize();
      files.disabled = save.disabled = false;
      message("Tap to focus · Swipe to scroll · Hold to select");
    }
    if (data.redraw) redraw(data.redraw);
    if (data.files) list(data.files);
    if (data.error) message(data.error, true);
    if (data.open || data.save) {
      picker.hidden = true;
      message((data.save ? "Saved " : "Opened ") + (data.save || data.open));
    }
  }
  return {
    view,
    receive,
    dispose() {
      disposed = true;
      observer.disconnect();
      clearTimeout(hold);
      cancelAnimationFrame(frame);
    },
  };
}
