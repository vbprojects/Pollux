package main

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"strings"

	"github.com/skip2/go-qrcode"
)

// Pairing transfers public connection details only. No URLs, commands or secrets.
func pair(host, user, pin string) error {
	digest, err := base64.RawStdEncoding.DecodeString(strings.TrimPrefix(pin, "SHA256:"))
	if !strings.HasPrefix(pin, "SHA256:") || err != nil || len(digest) != 32 || host == "" || user == "" {
		return errors.New("invalid desktop identity")
	}
	payload, err := json.Marshal(map[string]string{"host": host, "user": user, "pin": pin})
	if err != nil {
		return err
	}
	code, err := qrcode.New("pollux:v1:"+string(payload), qrcode.Medium)
	if err != nil {
		return err
	}
	png, err := code.PNG(640)
	if err != nil {
		return err
	}
	file, err := os.CreateTemp("", "pollux-pair-*.png")
	if err != nil {
		return err
	}
	_, err = file.Write(png)
	closeErr := file.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	fmt.Println(file.Name())
	return nil
}
