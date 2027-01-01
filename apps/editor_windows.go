package main

import (
	"errors"
	"io"
	"time"

	"github.com/Microsoft/go-winio"
	"golang.org/x/sys/windows"
)

func editorAddress(home string) (string, error) {
	return `\\.\pipe\pollux-nvim-` + revision([]byte(home))[:24], nil
}

// A pipe name alone does not authenticate the process listening on it.
func dialEditor(addr string) (io.ReadWriteCloser, error) {
	timeout := 250 * time.Millisecond
	conn, err := winio.DialPipe(addr, &timeout)
	if err != nil {
		return nil, err
	}
	if fd, ok := conn.(interface{ Fd() uintptr }); ok {
		var pid uint32
		if windows.GetNamedPipeServerProcessId(windows.Handle(fd.Fd()), &pid) == nil && sameUser(pid) {
			return conn, nil
		}
	}
	conn.Close()
	return nil, errors.New("cannot verify editor pipe owner")
}

func sameUser(pid uint32) bool {
	proc, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION, false, pid)
	if err != nil {
		return false
	}
	defer windows.CloseHandle(proc)
	var token windows.Token
	if windows.OpenProcessToken(proc, windows.TOKEN_QUERY, &token) != nil {
		return false
	}
	defer token.Close()
	user, err := token.GetTokenUser()
	if err != nil {
		return false
	}
	current, err := windows.GetCurrentProcessToken().GetTokenUser()
	return err == nil && current.User.Sid.Equals(user.User.Sid)
}
