//go:build !windows

package main

import (
	"bytes"
	"encoding/binary"
	"errors"
	"fmt"
	"html"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"time"
)

const setupPrompt = "Install Montara Pass for this user and start it at login.\nSign in without a browser. Optional browser integration replaces custom extension IDs."

const setupGTK = `
import sys, gi
gi.require_version("Gtk", "3.0")
from gi.repository import Gtk
prompt = sys.argv[1] == "prompt"
dialog = Gtk.MessageDialog(title="Montara Pass Setup", text=sys.argv[2],
    message_type=Gtk.MessageType.QUESTION if prompt else Gtk.MessageType.ERROR)
if prompt:
    dialog.add_button("Cancel", Gtk.ResponseType.CANCEL)
    dialog.add_button("Install", Gtk.ResponseType.OK)
    dialog.set_default_response(Gtk.ResponseType.OK)
else:
    dialog.add_button("Close", Gtk.ResponseType.CLOSE)
dialog.show_all()
if dialog.run() == Gtk.ResponseType.OK:
    print("Install")
`

const setupMac = `
on run argv
    activate
    if item 1 of argv is "prompt" then
        try
            return button returned of (display dialog (item 2 of argv) with title "Montara Pass Setup" buttons {"Cancel", "Install"} default button "Install" cancel button "Cancel")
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
	if err := setupAgent([]string{previewID()}); err != nil {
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

var trayProcAttr = &syscall.SysProcAttr{Setsid: true}

func prepareSetup() (string, error) {
	socket, err := socketPath(runtime.GOOS)
	if err != nil {
		return "", err
	}
	if conn, err := net.DialTimeout("unix", socket, time.Second); err == nil {
		conn.Close()
		return "", errors.New("quit the running Montara Pass agent before reinstalling")
	}
	binary, _, err := setupPaths()
	return binary, err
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

func registerApplication(binary string) error {
	home, err := os.UserHomeDir()
	if err != nil {
		return err
	}
	if runtime.GOOS == "darwin" {
		dir := filepath.Join(home, "Applications", "Montara Pass.app", "Contents")
		plist := `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict>
 <key>CFBundleIdentifier</key><string>com.montara.pass.desktop</string>
 <key>CFBundleExecutable</key><string>launch</string>
 <key>CFBundleIconFile</key><string>Montara.icns</string>
 <key>CFBundleName</key><string>Montara Pass</string>
 <key>CFBundlePackageType</key><string>APPL</string></dict></plist>`
		if err := setupWrite(filepath.Join(dir, "Info.plist"), strings.NewReader(plist), 0600); err != nil {
			return err
		}
		var icon bytes.Buffer
		icon.WriteString("icns")
		binarySize := uint32(len(brandIcon))
		icon.Write(binaryHeader(binarySize + 16))
		icon.WriteString("ic07")
		icon.Write(binaryHeader(binarySize + 8))
		icon.Write(brandIcon)
		if err := setupWrite(filepath.Join(dir, "Resources", "Montara.icns"), &icon, 0600); err != nil {
			return err
		}
		return setupWrite(filepath.Join(dir, "MacOS", "launch"), strings.NewReader("#!/bin/sh\nexec \"$HOME/.local/bin/montara-pass\" desktop\n"), 0700)
	}
	data := os.Getenv("XDG_DATA_HOME")
	if !filepath.IsAbs(data) {
		data = filepath.Join(home, ".local", "share")
	}
	icon := filepath.Join(data, "icons", "hicolor", "128x128", "apps", name+".png")
	if err := setupWrite(icon, bytes.NewReader(brandIcon), 0600); err != nil {
		return err
	}
	entry := strings.TrimSuffix(startupEntry("linux", binary), " tray\nTerminal=false\n") + " desktop\nTerminal=false\nIcon=com.montara.pass\nCategories=Utility;Security;\n"
	return setupWrite(filepath.Join(data, "applications", name+".desktop"), strings.NewReader(entry), 0600)
}

func binaryHeader(n uint32) []byte { return binary.BigEndian.AppendUint32(nil, n) }
