package main

import (
	"context"
	_ "embed"
	"encoding/json"
	"os"
	"os/exec"

	"montara-pass/desktop-agent/internal/version"
)

//go:embed controls_windows.xaml
var windowsControls string

//go:embed controls_windows.ps1
var windowsPrompts string

//go:embed tray_windows.ps1
var windowsTrayScript string

var windowsTray = windowsPrompts + "\n" + windowsTrayScript

// Only the embedded script is executable. Pass menu data separately so that
// neither localized labels nor user input can be parsed as PowerShell code.
func windowsUI(menu []trayAction) (*exec.Cmd, error) {
	config, err := json.Marshal(menu)
	if err != nil {
		return nil, err
	}
	self, err := os.Executable()
	if err != nil {
		return nil, err
	}
	gui, err := windowsShell(windowsTray, self)
	if err != nil {
		return nil, err
	}
	gui.Env = append(gui.Env, "MONTARA_CONTROLS="+windowsControls, "MONTARA_MENU="+string(config))
	return gui, nil
}
func runTray(ctx context.Context, command func(string) string) (err error) {
	defer func() { showWindowsError("Montara Pass", err) }()
	menu := trayMenu("windows")
	gui, err := windowsUI(menu)
	if err != nil {
		return err
	}
	err = handleTray(ctx, gui, menu, command)
	if ctx.Err() != nil {
		return nil
	}
	return err
}

//go:embed vault_windows.ps1
var windowsVaultScript string

var windowsVault = windowsPrompts + "\n" + windowsVaultScript

//go:embed vault_windows.xaml
var windowsVaultMarkup string

func vaultUI() (*exec.Cmd, error) {
	self, err := os.Executable()
	if err != nil {
		return nil, err
	}
	// Keep static markup out of the limited Windows command line.
	gui, err := windowsShell(windowsVault, self)
	if err != nil {
		return nil, err
	}
	gui.Env = append(gui.Env, "MONTARA_CONTROLS="+windowsControls, "MONTARA_LAYOUT="+windowsVaultMarkup, "MONTARA_VERSION="+version.Current)
	return gui, nil
}
