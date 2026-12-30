package main

import (
	"errors"
	"golang.org/x/sys/windows"
	"os"
	"path/filepath"
)

// Exclusive sharing on a separate file keeps the lock across atomic replacements.
func lockNotes(dir string) (*os.File, error) {
	path := filepath.Join(dir, "notes.lock")
	name, err := windows.UTF16PtrFromString(path)
	if err != nil {
		return nil, err
	}
	h, err := windows.CreateFile(name, windows.GENERIC_WRITE, 0, nil, windows.OPEN_ALWAYS, windows.FILE_FLAG_OPEN_REPARSE_POINT, 0)
	if err != nil {
		return nil, errors.New("Cannot lock notes. Check permissions or retry.")
	}
	return os.NewFile(uintptr(h), path), nil
}

func openNotes(path string) (*os.File, error) {
	name, err := windows.UTF16PtrFromString(path)
	if err != nil {
		return nil, err
	}
	h, err := windows.CreateFile(name, windows.GENERIC_READ, windows.FILE_SHARE_READ|windows.FILE_SHARE_DELETE, nil, windows.OPEN_EXISTING, windows.FILE_FLAG_OPEN_REPARSE_POINT, 0)
	if err != nil {
		return nil, err
	}
	var info windows.ByHandleFileInformation
	if windows.GetFileInformationByHandle(h, &info) != nil || info.FileAttributes&windows.FILE_ATTRIBUTE_REPARSE_POINT != 0 {
		windows.CloseHandle(h)
		return nil, errors.New("Expected a regular notes file")
	}
	return os.NewFile(uintptr(h), path), nil
}
