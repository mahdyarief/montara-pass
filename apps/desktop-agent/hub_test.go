package main

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"net"
	"testing"
	"time"
)

func join(t *testing.T, h *hub, scope string) (net.Conn, string) {
	t.Helper()
	c, s := net.Pipe()
	t.Cleanup(func() { c.Close() })
	go h.handle(s)
	if err := write(c, message{Type: "join", Scope: scope}); err != nil {
		t.Fatal(err)
	}
	return c, receive(t, c, "pending").Code
}

func receive(t *testing.T, c net.Conn, kind string) message {
	t.Helper()
	c.SetReadDeadline(time.Now().Add(2 * time.Second))
	m, err := read(c)
	if err != nil || m.Type != kind {
		t.Fatalf("expected %s got %s %v", kind, m.Type, err)
	}
	return m
}

func command(h *hub, cmd string) { go h.command(cmd) }

func TestApprovalAndLock(t *testing.T) {
	h := newHub()
	a, id := join(t, h, "account")
	b, second := join(t, h, "account")
	_, other := join(t, h, "other")
	command(h, id)
	ready := receive(t, a, "ready")
	if h.command(other) != "Different server or account" {
		t.Fatal("cross-account join")
	}
	m := message{Type: "unlock", Epoch: ready.Epoch, Material: json.RawMessage(`{"test":true}`), Expires: time.Now().Add(time.Minute).UnixMilli()}
	write(a, m)
	receive(t, a, "unlock")
	// No unlock before explicit approval, even on the same account.
	command(h, second)
	receive(t, b, "ready")
	if receive(t, b, "unlock").Expires != m.Expires {
		t.Fatal("deadline changed")
	}
	write(b, message{Type: "lock"})
	done := make(chan struct{})
	go func() { read(a); done <- struct{}{} }()
	locked := receive(t, b, "lock")
	<-done
	if locked.Epoch == ready.Epoch {
		t.Fatal("epoch not advanced")
	}
	write(b, m)
	write(b, message{Type: "lock"})
	go func() { read(a); done <- struct{}{} }()
	receive(t, b, "lock")
	<-done
	b.Close()
	receive(t, a, "lock")
}

func TestRevokeAndExpiry(t *testing.T) {
	h := newHub()
	a, id := join(t, h, "account")
	command(h, id)
	receive(t, a, "ready")
	h.Lock()
	h.vault = message{Expires: 1}
	h.Unlock()
	go h.expire()
	receive(t, a, "lock")
	h.command("revoke " + id)
	if _, err := read(a); err == nil {
		t.Fatal("revoked connection live")
	}
}

func TestFrameLimit(t *testing.T) {
	var data bytes.Buffer
	binary.Write(&data, binary.NativeEndian, uint32(65537))
	if _, err := read(&data); err == nil || err.Error() != "invalid message length" {
		t.Fatal(err)
	}
}
