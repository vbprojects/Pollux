package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/neovim/go-client/nvim"
)

const editorBanner = "POLLUX-NVIM/1\n"

// Bound each newline-delimited frame without reading past the start of the next.
func readFrame(r *bufio.Reader) ([]byte, error) {
	var data []byte
	for {
		part, err := r.ReadSlice('\n')
		if len(data)+len(part) > 512<<10+1 {
			return nil, errors.New("message too large")
		}
		data = append(data, part...)
		if err == io.EOF && len(data) > 0 {
			return data, nil
		}
		if err != bufio.ErrBufferFull {
			return data, err
		}
	}
}

type editorEvent struct {
	Editor, Text, Button, Action string
	Cols, Rows, Row, Col         int
}

func editorConnection(home string) (io.ReadWriteCloser, error) {
	addr, err := editorAddress(home)
	if err != nil {
		return nil, errors.New("Cannot create a private Neovim endpoint.")
	}
	if c, err := dialEditor(addr); err == nil {
		return c, nil
	}
	m := mux("pollux-nvim")
	program := "nvim"
	if runtime.GOOS != "windows" {
		local := filepath.Join(home, ".local/share/pollux/nvim-0.11.5/bin/nvim")
		if _, err := os.Stat(local); err == nil {
			program = local
		}
	}
	executable, err := exec.LookPath(program)
	if err != nil {
		return nil, errors.New("Install Neovim 0.10 or newer on the host with Pollux setup.")
	}
	// A just-quit editor may still have a session while its pane exits.
	for attempt := 0; attempt < 2; attempt++ {
		if err := m.ensure(home, executable, "--headless", "--listen", addr,
			"--clean", "-n", "-i", "NONE", "--cmd", "set nomodeline noexrc",
			"-c", "set mouse=a number cursorline noshowmode laststatus=0 title titlestring=%t%m shortmess+=I hidden"); err != nil {
			return nil, errors.New("Cannot start the editor session. Check " + m.program + " on the host.")
		}
		for i := 0; i < 40; i++ {
			if c, err := dialEditor(addr); err == nil {
				return c, nil
			}
			time.Sleep(75 * time.Millisecond)
		}
	}
	return nil, errors.New("Neovim did not respond. Check the pollux-nvim session on the host.")
}

func serveEditor(in *bufio.Reader, out io.Writer) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	var mu sync.Mutex
	enc := json.NewEncoder(out)
	emit := func(kind string, value any) {
		mu.Lock()
		defer mu.Unlock()
		if enc.Encode(map[string]any{kind: value}) != nil {
			cancel()
		}
	}
	first, err := readFrame(in)
	var start editorEvent
	if err != nil || json.Unmarshal(first, &start) != nil || start.Editor != "start" {
		return
	}
	home, err := os.UserHomeDir()
	if err != nil {
		emit("closed", "Host home directory unavailable.")
		return
	}
	conn, err := editorConnection(home)
	if err != nil {
		emit("closed", err.Error())
		return
	}
	defer conn.Close()
	v, err := nvim.New(conn, conn, conn, func(string, ...interface{}) {})
	if err != nil {
		emit("closed", "Cannot connect to Neovim.")
		return
	}
	defer v.Close()
	stop := context.AfterFunc(ctx, func() { conn.Close() })
	defer stop()
	go func() { v.Serve(); cancel() }()
	if err = v.RegisterHandler("redraw", func(events ...[]any) { emit("redraw", events) }); err != nil {
		emit("closed", err.Error())
		return
	}
	if err = v.AttachUI(clampCols(start.Cols), clampRows(start.Rows), map[string]any{"rgb": true, "ext_linegrid": true}); err != nil {
		emit("closed", "Neovim could not attach its external UI. Check the installed version.")
		return
	}
	// Track all modified buffers, including those hidden by :edit or :bnext.
	if err = v.RegisterHandler("pollux_buffers", func(modified, unnamed bool) {
		emit("buffers", map[string]bool{"modified": modified, "unnamed": unnamed})
	}); err != nil {
		emit("closed", err.Error())
		return
	}
	err = v.ExecLua(`
      local group = vim.api.nvim_create_augroup("PolluxBuffers", {clear=true})
      local function report()
        local dirty = #vim.fn.getbufinfo({bufmodified=1}) > 0
        for _,ui in ipairs(vim.api.nvim_list_uis()) do
          pcall(vim.rpcnotify, ui.chan, "pollux_buffers", dirty, vim.api.nvim_buf_get_name(0) == "")
        end
      end
      vim.api.nvim_create_autocmd({"BufModifiedSet","BufEnter","BufFilePost","BufDelete","BufWritePost"},
        {group=group,callback=function() vim.schedule(report) end})
      report()`, nil)
	if err != nil {
		emit("closed", "Neovim initialization failed. Install version 0.10 or newer.")
		return
	}
	emit("ready", true)
	// Closing the SSH channel also cancels a blocked editor command.
	events := make(chan editorEvent, 128)
	go func() {
		defer cancel()
		for {
			data, err := readFrame(in)
			var e editorEvent
			if err != nil || json.Unmarshal(data, &e) != nil || e.Editor == "close" {
				return
			}
			select {
			case events <- e:
			case <-ctx.Done():
				return
			}
		}
	}()
	for {
		select {
		case <-ctx.Done():
			return
		case e := <-events:
			if err := applyEditor(v, e, emit); err != nil {
				emit("error", err.Error())
			}
		}
	}
}

func clampCols(n int) int { return min(300, max(16, n)) }
func clampRows(n int) int { return min(120, max(4, n)) }

func applyEditor(v *nvim.Nvim, e editorEvent, emit func(string, any)) error {
	switch e.Editor {
	case "resize":
		return v.TryResizeUI(clampCols(e.Cols), clampRows(e.Rows))
	case "input":
		if len(e.Text) > 4096 {
			return errors.New("Key sequence too long")
		}
		deadline := time.Now().Add(2 * time.Second)
		for rest := e.Text; rest != ""; {
			n, err := v.Input(rest)
			if err != nil {
				return err
			}
			if n > len(rest) || time.Now().After(deadline) {
				return errors.New("Neovim input stalled. Check your last edit.")
			}
			if n <= 0 {
				time.Sleep(5 * time.Millisecond)
				continue
			}
			rest = rest[n:]
		}
		return nil
	case "paste":
		ok, err := v.Paste(e.Text, true, -1)
		if err == nil && !ok {
			return errors.New("Neovim rejected the paste")
		}
		return err
	case "mouse":
		if e.Row < 0 || e.Row >= 120 || e.Col < 0 || e.Col >= 300 {
			return errors.New("Invalid grid position")
		}
		return v.InputMouse(e.Button, e.Action, "", 0, e.Row, e.Col)
	case "list", "open", "save":
		if len(e.Text) > 4096 || strings.ContainsAny(e.Text, "\r\n\x00") {
			return errors.New("Invalid path")
		}
		if e.Editor == "list" {
			return listFiles(e.Text, emit)
		}
		// Pass filenames as RPC arguments, never as Ex command fragments.
		var file string
		err := v.ExecLua(`
    local op,path=...
    local cmd=op=="open" and "edit" or (path=="" and "write" or "saveas")
    vim.api.nvim_cmd({cmd=cmd,args=path=="" and {} or {path},magic={file=false,bar=false}}, {})
    return vim.api.nvim_buf_get_name(0)`, &file, e.Editor, e.Text)
		if err == nil {
			emit(e.Editor, file)
		}
		return err
	default:
		return errors.New("Unknown editor operation")
	}
}

type fileEntry struct {
	Name, Path string
	Dir        bool
}

func listFiles(path string, emit func(string, any)) error {
	if path == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			return err
		}
		path = home
	}
	if !filepath.IsAbs(path) {
		return errors.New("Enter an absolute folder path")
	}
	path = filepath.Clean(path)
	dir, err := os.Open(path)
	if err != nil {
		return err
	}
	defer dir.Close()
	files, err := dir.ReadDir(501)
	if err != nil && err != io.EOF {
		return err
	}
	items := []fileEntry{}
	for _, f := range files[:min(len(files), 500)] {
		if f.IsDir() || f.Type().IsRegular() {
			items = append(items, fileEntry{f.Name(), filepath.Join(path, f.Name()), f.IsDir()})
		}
	}
	sort.Slice(items, func(i, j int) bool {
		if items[i].Dir != items[j].Dir {
			return items[i].Dir
		}
		return items[i].Name < items[j].Name
	})
	emit("files", map[string]any{"path": path, "parent": filepath.Dir(path), "items": items, "more": len(files) > 500})
	return nil
}
