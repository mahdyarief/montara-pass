package main

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"
)

func TestUpdateStopsMenuAndRelaunches(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	path, err := installedPath()
	if err != nil {
		t.Fatal(err)
	}
	if err = os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(path, []byte("#!/bin/sh\nprintf '%s' \"$1\" > \"$HOME/mode\"\n"), 0700); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		show bool
		want string
	}{{false, "updated-tray"}, {true, "desktop"}} {
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		gui := exec.Command("/bin/sh", "-c", `echo '{"Index":0}'; exec sleep 5`)
		_ = handleTray(ctx, gui, []trayAction{{Command: "update"}}, func(cmd string) string {
			if cmd == "update" {
				cancel()
			}
			return ""
		})
		if ctx.Err() != context.Canceled || gui.ProcessState == nil {
			cancel()
			t.Fatal("tray did not stop on update")
		}
		cancel()
		if err = launchUpdate(tc.show); err != nil {
			t.Fatal(err)
		}
		deadline := time.Now().Add(3 * time.Second)
		for {
			data, _ := os.ReadFile(filepath.Join(home, "mode"))
			if string(data) == tc.want {
				break
			}
			if time.Now().After(deadline) {
				t.Fatalf("expected relaunch in %s mode, got %q", tc.want, data)
			}
			time.Sleep(10 * time.Millisecond)
		}
	}
}
