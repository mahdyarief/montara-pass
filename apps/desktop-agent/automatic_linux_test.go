package main

import (
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestAutomaticReadOnly(t *testing.T) {
	var reject atomic.Bool
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "GET" || r.URL.Path != "/v1/items" {
			t.Error("unexpected endpoint")
			w.WriteHeader(403)
			return
		}
		if reject.Swap(false) {
			w.WriteHeader(401)
			return
		}
		fmt.Fprint(w, `{"data":[],"metadata":{"total":0}}`)
	}))
	defer server.Close()
	old := vaultClient
	vaultClient = server.Client()
	defer func() { vaultClient = old }()
	s := testLogin(t)
	s.API = server.URL
	calls := 0
	a := &automatic{headless: &headless{hub: newHub()}, pausePath: filepath.Join(t.TempDir(), "paused"), login: func() (*loginSession, error) { calls++; return s, nil }}
	run := func(op string) error { _, e := a.handleControl(controlRequest{Op: op}); return e }
	for _, op := range []string{"unlock", "trash", "passwd", "add", "get", "approve", "forget"} {
		if run(op) == nil {
			t.Fatalf("allowed %s", op)
		}
	}
	if run("status") != nil || calls != 0 {
		t.Fatal("unexpected login")
	}
	var wg sync.WaitGroup
	for range 6 {
		wg.Go(func() {
			if e := run("list"); e != nil {
				t.Error(e)
			}
		})
	}
	wg.Wait()
	if calls != 1 {
		t.Fatal("repeated login")
	}
	a.vault.Expires = time.Now().Add(-time.Second).UnixMilli()
	if run("list") != nil || calls != 2 {
		t.Fatal("idle unlock failed")
	}
	reject.Store(true)
	if run("list") != nil || calls != 3 {
		t.Fatal("session renewal failed")
	}
	if run("lock") != nil || a.current != nil {
		t.Fatal("manual lock failed")
	}
	a.headless = &headless{hub: newHub()}
	if run("list") == nil || calls != 3 {
		t.Fatal("ignored persistent pause")
	}
	if run("resume") != nil || calls != 3 || run("list") != nil || calls != 4 {
		t.Fatal("resume failed")
	}
}
func TestAutomaticCooldown(t *testing.T) {
	calls := 0
	a := &automatic{headless: &headless{hub: newHub()}, pausePath: filepath.Join(t.TempDir(), "paused"), login: func() (*loginSession, error) { calls++; return nil, errors.New("failed") }}
	for range 4 {
		if _, err := a.handleControl(controlRequest{Op: "list"}); err == nil {
			t.Fatal("expected failure")
		}
	}
	if calls != 1 {
		t.Fatal("login loop")
	}
}

func TestAutomaticLockDuringRead(t *testing.T) {
	started := make(chan struct{})
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		close(started)
		select {
		case <-r.Context().Done():
		case <-time.After(4 * time.Second):
		}
	}))
	defer server.Close()
	old := vaultClient
	vaultClient = server.Client()
	defer func() { vaultClient = old }()
	s := testLogin(t)
	s.API = server.URL
	a := &automatic{headless: &headless{hub: newHub()}, pausePath: filepath.Join(t.TempDir(), "paused"), login: func() (*loginSession, error) { return s, nil }}
	done := make(chan error, 1)
	go func() { _, e := a.handleControl(controlRequest{Op: "list"}); done <- e }()
	select {
	case <-started:
	case <-time.After(3 * time.Second):
		t.Fatal("read never started")
	}
	before := time.Now()
	if _, e := a.handleControl(controlRequest{Op: "lock"}); e != nil {
		t.Fatal(e)
	}
	if e := <-done; e == nil || time.Since(before) > 2*time.Second {
		t.Fatal("lock failed to cancel read")
	}
}
