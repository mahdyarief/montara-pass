package main

import (
	"errors"
	"fmt"
	"html"
	"io"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"time"
)

const setupPrompt = "Install Montara Pass for this user and start it at login.\nEnter trusted Chromium extension IDs separated by spaces.\nThis replaces the previous list."

const setupGTK = `
import sys, gi
gi.require_version("Gtk", "3.0")
from gi.repository import Gtk
prompt = sys.argv[1] == "prompt"
dialog = Gtk.MessageDialog(title="Montara Pass Setup", text=sys.argv[2],
    message_type=Gtk.MessageType.QUESTION if prompt else Gtk.MessageType.ERROR)
if prompt:
    entry = Gtk.Entry(activates_default=True)
    dialog.get_content_area().pack_start(entry, False, False, 12)
    dialog.add_button("Cancel", Gtk.ResponseType.CANCEL)
    dialog.add_button("Install", Gtk.ResponseType.OK)
    dialog.set_default_response(Gtk.ResponseType.OK)
else:
    dialog.add_button("Close", Gtk.ResponseType.CLOSE)
dialog.show_all()
if dialog.run() == Gtk.ResponseType.OK:
    print(entry.get_text())
`

const setupMac = `
on run argv
    activate
    if item 1 of argv is "prompt" then
        try
            return text returned of (display dialog (item 2 of argv) with title "Montara Pass Setup" default answer "" buttons {"Cancel", "Install"} default button "Install" cancel button "Cancel")
        on error number -128
            return ""
        end try
    end if
    display dialog (item 2 of argv) with title "Montara Pass Setup" buttons {"Close"} default button "Close" with icon stop
end run`

func setupDialog(mode, message string) (string, error) {
	cmd := exec.Command("/usr/bin/python3", "-I", "-c", setupGTK, mode, message)
	if runtime.GOOS == "darwin" {
		cmd = exec.Command("/usr/bin/osascript", "-e", setupMac, mode, message)
	}
	cmd.Stderr = os.Stderr
	data, err := cmd.Output()
	return strings.TrimSpace(string(data)), err
}

func setup() error {
	input, err := setupDialog("prompt", setupPrompt)
	if err != nil || input == "" {
		return err
	}
	if err := setupAgent(strings.Fields(input)); err != nil {
		_, _ = setupDialog("error", err.Error())
		return err
	}
	return nil
}

func setupPaths() (binary, startup string, err error) {
	home, err := os.UserHomeDir()
	if err != nil || !filepath.IsAbs(home) || strings.ContainsAny(home, "\r\n") {
		return "", "", errors.New("need an absolute home directory")
	}
	binary = filepath.Join(home, ".local", "bin", "montara-pass")
	if runtime.GOOS == "darwin" {
		return binary, filepath.Join(home, "Library", "LaunchAgents", name+".plist"), nil
	}
	config, err := os.UserConfigDir()
	return binary, filepath.Join(config, "autostart", name+".desktop"), err
}

func setupAgent(ids []string) error {
	if len(ids) == 0 {
		return errors.New("enter a trusted extension ID")
	}
	for _, id := range ids {
		if !origin.MatchString("chrome-extension://" + id + "/") {
			return errors.New("each extension ID must contain exactly 32 letters from a to p")
		}
	}
	socket, err := socketPath(runtime.GOOS)
	if err != nil {
		return err
	}
	if conn, err := net.DialTimeout("unix", socket, time.Second); err == nil {
		conn.Close()
		return errors.New("quit the running Montara Pass agent before reinstalling")
	}
	binary, _, err := setupPaths()
	if err != nil {
		return err
	}
	self, err := os.Executable()
	if err != nil {
		return err
	}
	src, err := os.Open(self)
	if err != nil {
		return err
	}
	defer src.Close()
	if err := setupWrite(binary, src, 0700); err != nil {
		return err
	}
	if out, err := exec.Command(binary, append([]string{"install"}, ids...)...).CombinedOutput(); err != nil {
		return fmt.Errorf("browser setup failed (%w) %s", err, out)
	}
	if err := autostart(true); err != nil {
		return err
	}
	cmd := exec.Command(binary, "tray")
	cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
	if err := cmd.Start(); err != nil {
		return err
	}
	// Catch startup failures before closing the setup UI.
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	select {
	case err := <-done:
		if err != nil {
			return fmt.Errorf("installed but could not start tray (%w)", err)
		}
	case <-time.After(time.Second):
	}
	return nil
}

// Replace by rename so an existing executable may still be running.
func setupWrite(path string, src io.Reader, mode os.FileMode) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	f, err := os.CreateTemp(dir, ".montara-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	_, err = io.Copy(f, src)
	if closeErr := f.Close(); err != nil {
		return err
	} else if closeErr != nil {
		return closeErr
	}
	if err := os.Chmod(f.Name(), mode); err != nil {
		return err
	}
	return os.Rename(f.Name(), path)
}

func startupEntry(platform, binary string) string {
	if platform == "darwin" {
		return fmt.Sprintf(`<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>Label</key><string>%s</string>
<key>ProgramArguments</key><array><string>%s</string><string>tray</string></array>
<key>RunAtLoad</key><true/>
</dict></plist>
`, name, html.EscapeString(binary))
	}
	// Desktop entries unescape values once before parsing quoted Exec arguments.
	escape := strings.NewReplacer("\\", "\\\\\\\\", "\"", "\\\\\"", "$", "\\\\$", "\x60", "\\\\\x60", "%", "%%")
	return "[Desktop Entry]\nType=Application\nName=Montara Pass\nExec=\"" + escape.Replace(binary) + "\" tray\nTerminal=false\n"
}

func autostart(enabled bool) error {
	binary, path, err := setupPaths()
	if err != nil {
		return err
	}
	if !enabled {
		err = os.Remove(path)
		if os.IsNotExist(err) {
			return nil
		}
		return err
	}
	return setupWrite(path, strings.NewReader(startupEntry(runtime.GOOS, binary)), 0600)
}
