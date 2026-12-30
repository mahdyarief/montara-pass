package main

import (
	_ "embed"
	"encoding/json"
	"os"
	"os/exec"
	"strings"
)

//go:embed tray_windows.ps1
var windowsTray string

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
	gui.Env = append(gui.Env, "MONTARA_MENU="+string(config))
	return gui, nil
}
func runTray(command func(string) string) (err error) {
	defer func() { showWindowsError("Montara Pass", err) }()
	menu := trayMenu("windows")
	gui, err := windowsUI(menu)
	if err != nil {
		return err
	}
	return handleTray(gui, menu, command)
}

//go:embed vault_windows.ps1
var windowsVaultScript string

//go:embed vault_windows.xaml
var windowsVaultMarkup string

var windowsVault = strings.Replace(windowsVaultScript, "__VAULT_XAML__", windowsVaultMarkup, 1)

func vaultUI() (*exec.Cmd, error) {
	self, err := os.Executable()
	if err != nil {
		return nil, err
	}
	return windowsShell(windowsVault, self)
}
