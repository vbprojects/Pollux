//go:build ignore

// Stand-in for the Tailscale CLI on disposable Windows runners. No network changes.
package main

import (
	"fmt"
	"os"
	"strings"
	"time"
)

func main() {
	switch strings.Join(os.Args[1:], " ") {
	case "status --json --peers=false":
		fmt.Println(`{"BackendState":"Running","Self":{"DNSName":"Desktop.example.ts.net."}}`)
	case "serve status --json":
		if os.Getenv("POLLUX_TEST_BUSY") != "" {
			fmt.Println(`{"TCP":{"443":{"HTTPS":true}}}`)
		} else {
			fmt.Println("{}")
		}
	default:
		if len(os.Args) != 4 || os.Args[1] != "funnel" || os.Args[2] != "--https=443" || !strings.HasPrefix(os.Args[3], "http://127.0.0.1:") {
			os.Exit(1)
		}
		fmt.Println("Test proxy:", os.Args[3])
		time.Sleep(time.Minute)
	}
}
