//go:build !windows

package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"testing"
)

func TestMacSocket(t *testing.T) {
	// Keep test paths short even when macOS TMPDIR is deeply nested.
	home, err := os.MkdirTemp("/tmp", "mp-")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(home)
	t.Setenv("HOME", home)
	t.Setenv("XDG_RUNTIME_DIR", "")
	path, err := socketPath("darwin")
	dir := filepath.Join(home, ".montara-pass")
	if err != nil || path != filepath.Join(dir, name+".sock") {
		t.Fatalf("socket %q: %v", path, err)
	}
	if err := os.Chmod(dir, 0755); err != nil {
		t.Fatal(err)
	}
	if _, err := socketPath("darwin"); err == nil {
		t.Fatal("accepted shared directory")
	}
	if err := os.Remove(dir); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(home, dir); err != nil {
		t.Fatal(err)
	}
	if _, err := socketPath("darwin"); err == nil {
		t.Fatal("accepted symlink")
	}
}

func TestNativeManifests(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("XDG_CONFIG_HOME", "")
	config := filepath.Join(home, ".config")
	chrome := "google-chrome"
	if runtime.GOOS == "darwin" {
		config = filepath.Join(home, "Library", "Application Support")
		chrome = "Google/Chrome"
	}
	const id = "abcdefghijklmnopabcdefghijklmnop"
	if err := install([]string{id}); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(filepath.Join(config, chrome, "NativeMessagingHosts", name+".json"))
	if err != nil {
		t.Fatal(err)
	}
	var host struct {
		Path    string
		Origins []string `json:"allowed_origins"`
	}
	if err := json.Unmarshal(data, &host); err != nil {
		t.Fatal(err)
	}
	if !filepath.IsAbs(host.Path) || len(host.Origins) != 1 || host.Origins[0] != "chrome-extension://"+id+"/" {
		t.Fatal("invalid host manifest")
	}
}
