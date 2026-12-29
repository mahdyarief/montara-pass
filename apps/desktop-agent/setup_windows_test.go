package main

import (
	"os"
	"strings"
	"testing"
)

func TestSetupRejectsIDsBeforeWriting(t *testing.T) {
	home := t.TempDir()
	t.Setenv("LOCALAPPDATA", home)
	for _, ids := range [][]string{nil, {"abcdefghijklmnopabcdefghijklmnop", "untrusted"}} {
		if err := setupAgent(ids); err == nil {
			t.Fatal("accepted invalid IDs")
		}
	}
	if files, err := os.ReadDir(home); err != nil || len(files) != 0 {
		t.Fatalf("unexpected setup side effects %v %v", files, err)
	}
}

// Exercise the embedded WinForms script and redirected JSON pipes without
// showing dialogs, starting the agent, or changing the user's registry.
func TestWindowsTray(t *testing.T) {
	menu := []trayAction{{Label: "Lock…", Command: "lock"}, {Label: "Quit", Command: "quit"}}
	gui, err := windowsUI(menu)
	if err != nil {
		t.Fatal(err)
	}
	script := windowsTray
	for from, to := range map[string]string{
		"$icon.Visible = $true":                     "$icon.Visible = $false",
		"[System.Windows.Forms.Application]::Run()": "$menu.Items[0].PerformClick(); $menu.Items[1].PerformClick()",
		"[void][System.Windows.Forms.MessageBox]::Show((ConvertFrom-Json -InputObject $reply), $title)": "if ((ConvertFrom-Json -InputObject $reply) -ne 'locked') { throw 'invalid reply' }",
	} {
		if strings.Count(script, from) != 1 {
			t.Fatalf("unexpected script, cannot substitute %q", from)
		}
		script = strings.Replace(script, from, to, 1)
	}
	gui.Args[len(gui.Args)-1] = script
	var commands []string
	if err := handleTray(gui, menu, func(command string) string {
		commands = append(commands, command)
		return "locked"
	}); err != nil {
		t.Fatal(err)
	}
	if strings.Join(commands, ",") != "lock,quit" {
		t.Fatalf("unexpected tray commands: %q", commands)
	}
}
