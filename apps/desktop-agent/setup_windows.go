package main

import (
	"errors"
	"fmt"
	"strings"
	"syscall"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

// A GUI subsystem executable has no console to display setup or tray failures.
func showWindowsError(caption string, err error) {
	if err == nil {
		return
	}
	title, _ := windows.UTF16PtrFromString(caption)
	message, _ := windows.UTF16PtrFromString(err.Error())
	windows.MessageBox(0, message, title, windows.MB_ICONERROR)
}

func setup() (err error) {
	defer func() { showWindowsError("Montara Pass Setup", err) }()
	gui, err := windowsUI(nil)
	if err != nil {
		return err
	}
	out, err := gui.Output()
	if err != nil {
		return fmt.Errorf("cannot open setup in Windows PowerShell: %w", err)
	}
	if strings.TrimRight(string(out), "\r\n") == "" {
		return nil // Cancelled.
	}
	return setupAgent(strings.Fields(string(out)))
}

var trayProcAttr *syscall.SysProcAttr

func prepareSetup() (string, error) {
	if conn, err := connectAgent(); err == nil {
		conn.Close()
		return "", errors.New("quit the running Montara Pass agent before reinstalling")
	}
	return installedPath()
}

func autostart(enabled bool) error {
	const run = `Software\Microsoft\Windows\CurrentVersion\Run`
	const value = "Montara Pass"
	if !enabled {
		key, err := registry.OpenKey(registry.CURRENT_USER, run, registry.SET_VALUE)
		if err == nil {
			defer key.Close()
			err = key.DeleteValue(value)
		}
		if errors.Is(err, registry.ErrNotExist) {
			return nil
		}
		return err
	}
	binary, err := installedPath()
	if err != nil {
		return err
	}
	key, _, err := registry.CreateKey(registry.CURRENT_USER, run, registry.SET_VALUE)
	if err != nil {
		return err
	}
	defer key.Close()
	return key.SetStringValue(value, `"`+binary+`" tray`)
}
