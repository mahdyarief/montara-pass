package main

import (
	"slices"
	"testing"
)

func TestTrayRequest(t *testing.T) {
	for _, tc := range []struct{ action, input, want string }{
		{"approve", "ABCDEF123456 ", "abcdef123456"},
		{"revoke", "abcdef123456", "revoke abcdef123456"},
		{"approve", "quit", ""},
		{"approve", "abcdef123456\nforget all", ""},
		{"revoke", "abcdef12345g", ""},
		{"forget all", "", ""},
		{"forget all", "confirmed", "forget all"},
	} {
		got, err := trayRequest(trayAction{Command: tc.action}, tc.input)
		if got != tc.want || (err != nil) != (tc.want == "") {
			t.Errorf("%s %q yielded %q, %v", tc.action, tc.input, got, err)
		}
	}
}

func TestTrayActions(t *testing.T) {
	for _, platform := range []string{"linux", "darwin"} {
		menu := trayMenu(platform)
		var commands []string
		for _, item := range menu {
			if item.Command == "forget all" && item.Prompt == "" {
				t.Fatal("forget all needs confirmation")
			}
			commands = append(commands, item.Command)
		}
		for _, cmd := range []string{"biometric on", "biometric off"} {
			if slices.Contains(commands, cmd) != (platform == "darwin") {
				t.Errorf("wrong platform for %s on %s", cmd, platform)
			}
		}
		if commands[len(commands)-1] != "quit" {
			t.Error("closing the Linux fallback window must invoke quit")
		}
	}
}
