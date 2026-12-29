package main

import (
	_ "embed"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"syscall"

	"golang.org/x/sys/windows"
)

//go:embed tray_windows.ps1
var windowsTray string

// Only the embedded script is executable. Pass menu data separately so that
// neither localized labels nor user input can be parsed as PowerShell code.
func windowsUI(menu []trayAction) (*exec.Cmd, error) {
	system, err := windows.GetSystemDirectory()
	if err != nil {
		return nil, err
	}
	config, err := json.Marshal(menu)
	if err != nil {
		return nil, err
	}
	shell := filepath.Join(system, "WindowsPowerShell", "v1.0", "powershell.exe")
	gui := exec.Command(shell, "-NoProfile", "-NonInteractive", "-STA", "-Command", windowsTray)
	gui.Dir = system
	gui.SysProcAttr = &syscall.SysProcAttr{CreationFlags: windows.CREATE_NO_WINDOW}
	gui.Env = append(os.Environ(), "MONTARA_MENU="+string(config), "MONTARA_PID="+strconv.Itoa(os.Getpid()))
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
