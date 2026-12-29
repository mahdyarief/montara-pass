package main

import (
	"bytes"
	"crypto/rand"
	"crypto/rsa"
	"crypto/x509"
	"encoding/json"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func testLogin(t *testing.T) *loginSession {
	t.Helper()
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	priv, _ := x509.MarshalPKCS8PrivateKey(key)
	pub, _ := x509.MarshalPKIXPublicKey(&key.PublicKey)
	return &loginSession{API: "https://example.test", App: "https://app.test", User: "user", Access: "access", Keys: material{make([]byte, 32), priv, pub}}
}
func TestHeadlessScope(t *testing.T) {
	d := &headless{hub: newHub()}
	s := testLogin(t)
	if e := d.activate(s, 1); e != nil {
		t.Fatal(e)
	}
	c, b := net.Pipe()
	defer b.Close()
	go d.handle(c)
	hello := message{Type: "join", Guest: true, Scope: `["https://example.test","https://app.test"]`, Origin: "chrome-extension://abcdefghijklmnopabcdefghijklmnop/", Ticket: strings.Repeat("1", 64)}
	if e := write(b, hello); e != nil {
		t.Fatal(e)
	}
	id := receive(t, b, "pending").Code
	go d.command(id)
	receive(t, b, "ready")
	m := receive(t, b, "unlock")
	if m.Access != "access" || !bytes.Contains(m.Material, []byte("vaultKey")) {
		t.Fatal("missing guest session")
	}
	if err := write(b, message{Type: "lock", Epoch: m.Epoch}); err != nil {
		t.Fatal(err)
	}
	receive(t, b, "lock")
	status, _ := d.dispatch(controlRequest{Op: "status"})
	if status.Output != "locked" {
		t.Fatal("failed to lock")
	}
	if d.activate(s, m.Epoch) == nil {
		t.Fatal("stale unlock")
	}
	s.User = "other"
	if d.activate(s, status.Epoch) == nil {
		t.Fatal("changed account")
	}
	s.User = "user"
	b.Close()
	if e := d.activate(s, status.Epoch); e != nil {
		t.Fatal(e)
	}
	d.Lock()
	d.vault.Expires = time.Now().Add(-time.Minute).UnixMilli()
	d.Unlock()
	if _, e := d.dispatch(controlRequest{Op: "list"}); e == nil {
		t.Fatal("access after expiry")
	}
}

func TestHeadlessCancel(t *testing.T) {
	started := make(chan struct{})
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		close(started)
		<-r.Context().Done()
	}))
	defer server.Close()
	old := vaultClient
	vaultClient = server.Client()
	defer func() { vaultClient = old }()
	d := &headless{hub: newHub()}
	s := testLogin(t)
	s.API = server.URL
	if err := d.activate(s, 1); err != nil {
		t.Fatal(err)
	}
	done := make(chan error, 1)
	go func() { _, e := d.dispatch(controlRequest{Op: "list"}); done <- e }()
	select {
	case <-started:
	case <-time.After(5 * time.Second):
		t.Fatal("no request")
	}
	d.command("lock")
	if err := <-done; err == nil {
		t.Fatal("returned data after lock")
	}
}

func TestHeadlessBounds(t *testing.T) {
	for _, url := range []string{"http://test", "https://user@server", "https://host/#foo", "https://host?token=x"} {
		if serverURL(url) {
			t.Fatal(url)
		}
	}
	k := keySet{KDF: "argon2id", Salt: make([]byte, 16), Memory: 262144, Threads: 1, Iterations: 20}
	if _, e := k.unlock([]byte("dummy")); e == nil || !strings.Contains(e.Error(), "KDF") {
		t.Fatal("missing work limit")
	}
	data, _ := json.Marshal(controlRequest{Op: "trash", Value: "../bad"})
	var q controlRequest
	json.Unmarshal(data, &q)
	if _, e := (&vaultSession{}).operate(q); e == nil {
		t.Fatal("path injection")
	}
}
