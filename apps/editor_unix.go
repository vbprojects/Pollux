//go:build !windows

package main

import (
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"syscall"
	"time"
)

// Keep within macOS's short sockaddr_un path limit even with a long home.
func editorAddress(home string) (string, error) {
	dir := fmt.Sprintf("/tmp/pollux-%d-%.16s", os.Getuid(), revision([]byte(home)))
	if err := os.Mkdir(dir, 0700); err != nil && !os.IsExist(err) {
		return "", err
	}
	st, err := os.Lstat(dir)
	if err != nil || !st.IsDir() || st.Mode().Perm()&0077 != 0 || st.Sys().(*syscall.Stat_t).Uid != uint32(os.Getuid()) {
		return "", errors.New("unsafe editor directory")
	}
	return dir + "/nvim.sock", nil
}
func dialEditor(addr string) (io.ReadWriteCloser, error) {
	return net.DialTimeout("unix", addr, 250*time.Millisecond)
}
