//go:build !windows

package main

import (
	"context"
	_ "embed"
	"encoding/base64"
	"encoding/json"
	"os"
	"os/exec"
	"runtime"

	"montara-pass/desktop-agent/internal/version"
)

//go:embed montara.png
var brandIcon []byte

func branded(cmd *exec.Cmd) *exec.Cmd {
	cmd.Env = append(os.Environ(), "MONTARA_VERSION="+version.Current, "MONTARA_ICON="+base64.StdEncoding.EncodeToString(brandIcon))
	return cmd
}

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
	err = handleTray(ctx, branded(gui), menu, command)
	if ctx.Err() != nil {
		return nil
	}
	return err
}

//go:embed controls_linux.py
var gtkControls string

//go:embed vault_linux.py
var gtkLayout string

var gtkVault = gtkControls + "\n" + gtkLayout

//go:embed controls_macos.js
var macControls string

//go:embed vault_macos.js
var macLayout string

var macVault = macControls + "\n" + macLayout

func vaultUI() (*exec.Cmd, error) {
	if runtime.GOOS == "darwin" {
		return branded(exec.Command("/usr/bin/osascript", "-l", "JavaScript", "-e", macVault)), nil
	}
	return branded(exec.Command("/usr/bin/python3", "-I", "-c", gtkVault)), nil
}
