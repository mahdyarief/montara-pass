//go:build !windows

package main

import (
	"context"
	_ "embed"
	"encoding/json"
	"os/exec"
	"runtime"
)

//go:embed tray_linux.py
var gtkTray string

//go:embed tray_mac.js
var macTray string

func runTray(ctx context.Context, command func(string) string) error {
	menu := trayMenu(runtime.GOOS)
	config, err := json.Marshal(menu)
	if err != nil {
		return err
	}
	var gui *exec.Cmd
	if runtime.GOOS == "darwin" {
		gui = exec.Command("/usr/bin/osascript", "-l", "JavaScript", "-e", macTray, string(config))
	} else {
		gui = exec.Command("/usr/bin/python3", "-I", "-c", gtkTray, string(config))
	}
	err = handleTray(ctx, gui, menu, command)
	if ctx.Err() != nil {
		return nil
	}
	return err
}

//go:embed vault_linux.py
var gtkVault string

//go:embed vault_macos.js
var macVault string

func vaultUI() (*exec.Cmd, error) {
	if runtime.GOOS == "darwin" {
		return exec.Command("/usr/bin/osascript", "-l", "JavaScript", "-e", macVault), nil
	}
	return exec.Command("/usr/bin/python3", "-I", "-c", gtkVault), nil
}
