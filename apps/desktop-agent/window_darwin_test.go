package main

import (
	"strings"
	"testing"
)

func TestVaultAppKit(t *testing.T) {
	gui, err := vaultUI()
	if err != nil {
		t.Fatal(err)
	}
	gui.Args[len(gui.Args)-1] = strings.Replace(macVault, "return app.run", "return", 1)
	gui.Stdin = strings.NewReader("{\"ok\":true,\"unlocked\":false}\n")
	out, err := gui.CombinedOutput()
	if err != nil || !strings.Contains(string(out), `"op":"status"`) {
		t.Fatalf("desktop launch: %v %s", err, out)
	}
}
