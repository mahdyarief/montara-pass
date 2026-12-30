package main

import (
	"crypto/rand"
	"os"
	"strings"
	"testing"
)

func TestVaultAppKit(t *testing.T) {
	gui, err := vaultUI()
	if err != nil {
		t.Fatal(err)
	}
	gui.Args[len(gui.Args)-1] = strings.Replace(macVault, "return app.run", `
    edit({type: "login", name: "Demo", editable: true})
    edit({type: "authenticator", name: "OTP", editable: true})
    edit(null)
    return`, 1)
	gui.Stdin = strings.NewReader("{\"ok\":true,\"unlocked\":false}\n")
	out, err := gui.CombinedOutput()
	if err != nil || !strings.Contains(string(out), `"op":"status"`) {
		t.Fatalf("desktop launch: %v %s", err, out)
	}
}

func TestLoginKeychain(t *testing.T) {
	if os.Getenv("RUNNER_ENVIRONMENT") != "github-hosted" {
		t.Skip("disposable macOS runner only")
	}
	k, e := openKeychain()
	if e != nil {
		t.Fatal(e)
	}
	key := make([]byte, 32)
	rand.Read(key)
	id, e := k.protect(key)
	if e != nil {
		t.Fatal(e)
	}
	defer k.lookup(id, true)
	b, e := k.lookup(id, false)
	if e != nil || string(b) != string(key) {
		t.Fatal("read key", e)
	}
	if _, e = k.lookup(id, true); e != nil {
		t.Fatal("delete key", e)
	}
	if _, e = k.lookup(id, false); e == nil {
		t.Fatal("key still present")
	}
}
