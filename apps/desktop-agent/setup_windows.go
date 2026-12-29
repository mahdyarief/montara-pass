package main

import (
	"errors"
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

func init() {
	platformCommand = func(args []string) error {
		if len(args) == 1 && args[0] == "uninstall" {
			return uninstall()
		}
		return errors.New("unknown Windows command")
	}
}

var trayProcAttr *syscall.SysProcAttr

func prepareSetup() (string, error) {
	if conn, err := connectAgent(); err == nil {
		conn.Close()
		return "", errors.New("quit the running Montara Pass agent from the notification area first")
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
