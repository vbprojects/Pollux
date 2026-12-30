//go:build !windows

package main

import "errors"

func serveHost([]string) error { return errors.New("unexpected arguments") }
