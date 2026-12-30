package funnel

import (
	"fmt"
	"os"
	"strings"
	"sync"
	"time"
)

type auditLog struct {
	mu   sync.Mutex
	file *os.File
	path string
	size int64
}

func openAudit(path string) (*auditLog, error) {
	f, err := os.OpenFile(path, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0600)
	if err != nil {
		return nil, err
	}
	info, err := f.Stat()
	if err != nil {
		f.Close()
		return nil, err
	}
	return &auditLog{file: f, path: path, size: info.Size()}, nil
}

func (a *auditLog) close() { a.mu.Lock(); defer a.mu.Unlock(); a.file.Close() }

// Only fixed events and parsed IP addresses. No requests, cookies or user data.
func (a *auditLog) record(event, ip string) {
	a.mu.Lock()
	defer a.mu.Unlock()
	line := fmt.Sprintf("%s %s %s\n", time.Now().UTC().Format(time.RFC3339), ip, event)
	if strings.HasPrefix(event, "ALERT") || event == "access granted" || event == "SSH tunnel requested" {
		fmt.Fprint(os.Stderr, line)
	}
	if a.file == nil {
		return
	}
	if a.size >= 1<<20 {
		a.file.Close()
		a.file = nil
		if os.Rename(a.path, a.path+".1") == nil {
			if fresh, err := openAudit(a.path); err == nil {
				a.file = fresh.file
				a.size = 0
			}
		}
		if a.file == nil {
			fmt.Fprintln(os.Stderr, "ALERT: Funnel log rotation failed")
			return
		}
	}
	n, err := a.file.WriteString(line)
	a.size += int64(n)
	if err != nil {
		fmt.Fprintln(os.Stderr, "ALERT: Funnel audit write failed")
		a.file.Close()
		a.file = nil
	}
}
