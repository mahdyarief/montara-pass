package main

import (
	"encoding/json"
	"net"
	"os"
	"strings"
	"testing"
	"time"
)

func TestPersistedPair(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	t.Setenv("LOCALAPPDATA", t.TempDir())
	t.Setenv("XDG_CONFIG_HOME", t.TempDir())
	load := func() *hub {
		h, err := openHub()
		if err != nil {
			t.Fatal(err)
		}
		return h
	}
	primary := message{Type: "join", Origin: "chrome-extension://abcdefghijklmnopabcdefghijklmnop/", Ticket: strings.Repeat("a", 64), Scope: `["server","alice","public"]`}
	companion := primary
	companion.Ticket = strings.Repeat("b", 64)
	companion.Guest = true
	companion.Scope = "server"
	connect := func(h *hub, hello message) net.Conn {
		c, s := net.Pipe()
		t.Cleanup(func() { c.Close() })
		go h.handle(s)
		if err := write(c, hello); err != nil {
			t.Fatal(err)
		}
		return c
	}
	h := load()
	b := connect(h, companion)
	id := receive(t, b, "pending").Code
	if h.command(id) == "Approved" {
		t.Fatal("approved guest without identity")
	}
	a := connect(h, primary)
	command(h, receive(t, a, "pending").Code)
	receive(t, a, "ready")
	command(h, id)
	receive(t, b, "ready")
	first := load()
	a.Close()
	b.Close()
	a = connect(first, primary)
	ready := receive(t, a, "ready")
	b = connect(first, companion)
	if receive(t, b, "ready").Code != id {
		t.Fatal("lost approval")
	}
	publish := message{Type: "unlock", Access: "transient-access", Epoch: ready.Epoch, Expires: time.Now().Add(time.Minute).UnixMilli(), Material: json.RawMessage(`{"vaultKey":"sensitive"}`)}
	write(b, publish)
	write(a, publish)
	sent := make(chan message, 1)
	go func() { m, _ := read(a); sent <- m }()
	if receive(t, b, "unlock").Access != publish.Access {
		t.Fatal("missing guest credential")
	}
	if m := <-sent; m.Type != "unlock" || m.Access != "" {
		t.Fatal("unexpected primary response")
	}
	first.Lock()
	if first.owner == nil || first.owner.guest {
		t.Fatal("guest owns session")
	}
	first.Unlock()
	data, err := os.ReadFile(first.path)
	if err != nil {
		t.Fatal(err)
	}
	for _, secret := range []string{"sensitive", publish.Access, primary.Ticket, companion.Ticket} {
		if strings.Contains(string(data), secret) {
			t.Fatal("persisted secret")
		}
	}
	command(first, "revoke "+id)
	receive(t, a, "lock")
	restored := load()
	receive(t, connect(restored, companion), "pending")
	changed := primary
	changed.Scope = `["server","bob","key"]`
	c := connect(restored, changed)
	c.SetReadDeadline(time.Now().Add(time.Second))
	if _, err := read(c); err == nil {
		t.Fatal("cross-account auto-approval")
	}
	changed = primary
	changed.Origin = "chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/"
	receive(t, connect(restored, changed), "pending")
}
