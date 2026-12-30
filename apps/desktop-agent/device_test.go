package main

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func testStore(t *testing.T) *deviceStore {
	var key []byte
	return &deviceStore{
		path:       filepath.Join(t.TempDir(), "device.json"),
		protect:    func(b []byte) ([]byte, error) { key = bytes.Clone(b); return []byte("handle"), nil },
		recoverKey: func([]byte) ([]byte, error) { return bytes.Clone(key), nil },
		remove:     func([]byte) error { clear(key); return nil },
		verify:     func() error { return errVerify },
	}
}
func TestSavedDevice(t *testing.T) {
	store := testStore(t)
	d := &headless{hub: newHub(), device: store}
	s := testLogin(t)
	s.refresh = "secret-refresh-token"
	if err := store.enroll("verify", s); err != nil {
		t.Fatal(err)
	}
	raw, err := os.ReadFile(store.path)
	if err != nil || bytes.Contains(raw, []byte(s.refresh)) || bytes.Contains(raw, []byte(s.API)) {
		t.Fatal("invalid persisted state")
	}
	checks := 0
	store.verify = func() error { checks++; return errVerify }
	if d.restoreDevice(true) == nil || checks != 0 {
		t.Fatal("verification on startup")
	}
	if d.restoreDevice(false) != errVerify || checks != 1 || d.current != nil {
		t.Fatal("cancelled verification")
	}
	if d.windowReply(windowRequest{Op: "unlock", Mode: "verify"})["ok"] != false || checks != 2 {
		t.Fatal("enrollment verification")
	}
	e, _ := store.read()
	e.Mode = "auto"
	raw, _ = json.Marshal(e)
	if os.WriteFile(store.path, raw, 0600) != nil {
		t.Fatal("write")
	}
	key, _ := store.recoverKey(e.Handle)
	if _, err = unseal(key, e.Data, "montara:device:v1:auto"); err == nil {
		t.Fatal("unauthenticated mode")
	}
	if d.restoreDevice(true) == nil || d.current != nil {
		t.Fatal("mode downgrade")
	}
	if d.windowReply(windowRequest{Op: "forget-device"})["ok"] != true || store.mode() != "" {
		t.Fatal("forget")
	}
}
