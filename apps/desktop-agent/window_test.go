package main

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"os"
	"strings"
	"testing"
	"time"
)

func TestAuthenticator(t *testing.T) {
	const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"
	uri, code, left, err := authenticator("otpauth://totp/test?secret="+secret+"&digits=8", 59)
	if err != nil || code != "94287082" || left != 1 || !strings.Contains(uri, secret) {
		t.Fatal("RFC 6238 test vector failed")
	}
	for _, bad := range []string{"bad", "otpauth://hotp/test?secret=" + secret, "otpauth://totp/test?secret=" + secret + "&period=0"} {
		if _, _, _, e := authenticator(bad, 59); e == nil {
			t.Fatal("accepted invalid input")
		}
	}
}
func TestDesktopLock(t *testing.T) {
	d := &headless{hub: newHub()}
	if err := d.activate(testLogin(t), 1); err != nil {
		t.Fatal(err)
	}
	var buf bytes.Buffer
	if err := d.windowLoop(strings.NewReader("{\"op\":\"generate\"}\n{\"op\":\"status\"}\n"), &buf); err != nil {
		t.Fatal(err)
	}
	var reply map[string]any
	if json.NewDecoder(&buf).Decode(&reply) != nil || len(reply["password"].(string)) != 24 {
		t.Fatal("generator failed")
	}
	d.vault.Expires = time.Now().Add(-time.Second).UnixMilli()
	r := d.windowReply(windowRequest{Op: "generate"})
	if r["unlocked"] != false || r["password"] != nil || d.current != nil {
		t.Fatal("lock bypass")
	}
}

func TestDesktopFixture(t *testing.T) {
	api := os.Getenv("TEST_DESKTOP_FIXTURE")
	if !strings.HasPrefix(api, "https://127.0.0.1:") {
		t.Skip("run via smoke_headless.py")
	}
	d := &headless{hub: newHub(), device: testStore(t)}
	d.path = t.TempDir() + "/profiles.json"
	call := func(q windowRequest) map[string]any {
		t.Helper()
		r := d.windowReply(q)
		if r["ok"] != true {
			t.Fatalf("%s failed: %v", q.Op, r["error"])
		}
		return r
	}
	login := windowRequest{Mode: "auto", Op: "unlock", API: api, Email: "demo@example.test", Password: "account", Code: "123456", Master: "test-master"}
	if call(login)["unlocked"] != true {
		t.Fatal("sign-in failed")
	}
	call(windowRequest{Op: "lock"})
	path := d.path
	d = &headless{hub: newHub(), device: d.device}
	d.path = path
	if prefs := call(windowRequest{Op: "status", Defaults: true})["defaults"].(loginDefaults); prefs.API != api || prefs.Email != login.Email {
		t.Fatal("saved login details unavailable")
	}
	if err := d.restoreDevice(true); err != nil {
		t.Fatal("auto restore", err)
	}
	call(windowRequest{Op: "lock"})
	call(windowRequest{Op: "restore"})
	rows := call(windowRequest{Op: "list"})["items"].([]json.RawMessage)
	var q windowRequest
	if len(rows) != 1 || json.Unmarshal(rows[0], &q) != nil || q.Name != "Example" || q.Username != "demo" || !bytes.Contains(rows[0], []byte(`"favorite":true`)) || bytes.Contains(rows[0], []byte("password")) {
		t.Fatal("initial list")
	}
	q.Op = "get"
	item := call(q)["item"].(map[string]any)
	if item["password"] != "old" || item["editable"] != true {
		t.Fatal("open item")
	}
	q.Op = "save"
	q.Password = "changed"
	if d.windowReply(q)["ok"] != false {
		t.Fatal("stale edit accepted")
	}
	q.Revision = item["revision"].(int)
	call(q)
	q.Op = "get"
	if call(q)["item"].(map[string]any)["password"] != "changed" {
		t.Fatal("round trip")
	}
	if call(windowRequest{Op: "logout"})["unlocked"] != false || d.device.mode() != "" {
		t.Fatal("logout")
	}
	if d.loginDefaults() != (loginDefaults{}) {
		t.Fatal("logout retained details")
	}
}

func TestLoginDefaultsAndSearch(t *testing.T) {
	d := &headless{hub: newHub()}
	dir := t.TempDir()
	d.path = dir + "/profiles.json"
	req := windowRequest{Op: "unlock", API: "https://api.example.org/", App: "https://example.org/", Email: " demo@example.org ", Password: "private", Master: "private", Code: "private"}
	if err := d.rememberLogin(req); err != nil {
		t.Fatal(err)
	}
	raw, err := os.ReadFile(dir + "/login.json")
	if err != nil || bytes.Contains(raw, []byte("private")) {
		t.Fatal("unexpected storage")
	}
	if got := d.loginDefaults(); got != (loginDefaults{"https://api.example.org", "https://example.org", "demo@example.org"}) {
		t.Fatal("defaults")
	}
	d.quick.Store(true)
	first := d.windowReply(windowRequest{Op: "status"})
	if first["unlocked"] != false || first["quick"] != true || first["defaults"] != nil || d.windowReply(windowRequest{Op: "status"})["quick"] != false {
		t.Fatal("quick search must only focus once")
	}
	if err := d.rememberLogin(windowRequest{Op: "forget-device"}); err != nil || d.loginDefaults() != (loginDefaults{}) {
		t.Fatal("forget")
	}
}

func TestLocalThumbnail(t *testing.T) {
	raw, err := os.ReadFile("montara.png")
	if err != nil {
		t.Fatal(err)
	}
	if thumbnail("data:image/png;base64,"+base64.StdEncoding.EncodeToString(raw)) == "" {
		t.Fatal("missing PNG")
	}
	for _, bad := range []string{"https://example.org/icon.png", "data:image/png;base64,AAA", "data:image/png;base64," + strings.Repeat("a", 150000)} {
		if thumbnail(bad) != "" {
			t.Fatal("unsafe icon")
		}
	}
}
