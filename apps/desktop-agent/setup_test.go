//go:build !windows

package main

import (
	"encoding/xml"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestSetupRejectsIDsBeforeWriting(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("XDG_CONFIG_HOME", "")
	for _, ids := range [][]string{nil, {"abcdefghijklmnopabcdefghijklmnop", "untrusted"}} {
		if err := setupAgent(ids); err == nil {
			t.Fatal("accepted invalid IDs")
		}
	}
	if files, err := os.ReadDir(home); err != nil || len(files) != 0 {
		t.Fatalf("unexpected setup side effects %v %v", files, err)
	}
}

func TestStartupEntry(t *testing.T) {
	const binary = "/home/A & B/$test\"50%/montara-pass"
	var plist struct {
		Args []string `xml:"dict>array>string"`
	}
	err := xml.Unmarshal([]byte(startupEntry("darwin", binary)), &plist)
	if err != nil || len(plist.Args) != 2 || plist.Args[0] != binary || plist.Args[1] != "tray" {
		t.Fatalf("invalid launch arguments %q %v", plist.Args, err)
	}
	if !strings.Contains(startupEntry("linux", binary), `Exec="/home/A & B/\\$test\\"50%%/montara-pass" tray`) {
		t.Fatal("invalid desktop Exec escaping")
	}
}

func TestAutostart(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("XDG_CONFIG_HOME", filepath.Join(home, "config"))
	path := filepath.Join(home, "config", "autostart", name+".desktop")
	if runtime.GOOS == "darwin" {
		path = filepath.Join(home, "Library", "LaunchAgents", name+".plist")
	}
	for _, enabled := range []bool{true, true, false, false} {
		if err := autostart(enabled); err != nil {
			t.Fatal(err)
		}
		data, err := os.ReadFile(path)
		if enabled {
			if err != nil || !strings.Contains(string(data), "/.local/bin/montara-pass") {
				t.Fatalf("invalid startup entry %s %v", data, err)
			}
		} else if !os.IsNotExist(err) {
			t.Fatalf("did not remove startup entry %v", err)
		}
	}
}
