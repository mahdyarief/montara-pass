package main

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"context"
	"crypto/ed25519"
	"crypto/sha256"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestNewestRelease(t *testing.T) {
	tags := strings.Fields("v99.0.0 desktop-agent-2026123004 desktop-agent-v3 desktop-agent-v1.04.0 desktop-agent-v2.0.0+other desktop-agent-v0.10.0 desktop-agent-v0.9.9 desktop-agent-v1.0.0-rc.2 desktop-agent-v1.0.0-rc.10")
	for _, tc := range []struct {
		current  string
		previews bool
		want     string
	}{
		{"v0.1.0", false, "desktop-agent-v0.10.0"},
		{"v0.10.0", false, ""},
		{"v0.10.0", true, "desktop-agent-v1.0.0-rc.10"},
		{"v1.0.0", true, ""},
	} {
		if got := newestRelease(tags, tc.current, tc.previews); got != tc.want {
			t.Errorf("from %s got %q, want %q", tc.current, got, tc.want)
		}
	}
}

func updateFixture(t *testing.T, name string, kind byte) []byte {
	t.Helper()
	var buf bytes.Buffer
	gz := gzip.NewWriter(&buf)
	tw := tar.NewWriter(gz)
	h := &tar.Header{Name: name, Typeflag: kind, Size: 3}
	if kind == tar.TypeSymlink {
		h.Size = 0
		h.Linkname = "other"
	}
	if err := tw.WriteHeader(h); err != nil {
		t.Fatal(err)
	}
	if h.Size > 0 {
		if _, err := tw.Write([]byte("new")); err != nil {
			t.Fatal(err)
		}
	}
	if err := tw.WriteHeader(&tar.Header{Name: "Montara-Pass-Setup.sh", Typeflag: tar.TypeReg}); err != nil {
		t.Fatal(err)
	}
	if err := tw.Close(); err != nil {
		t.Fatal(err)
	}
	if err := gz.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

type fixtureTransport string

func (home fixtureTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	var body io.ReadCloser
	if req.URL.String() == releaseAPI {
		body = io.NopCloser(strings.NewReader(`[{"tag_name":"desktop-agent-v999.0.0","prerelease":true},{"tag_name":"desktop-agent-v999.0.1","draft":true}]`))
	} else {
		url, ok := strings.CutPrefix(req.URL.String(), releaseURL+"desktop-agent-v999.0.0/")
		if !ok || filepath.Base(url) != url {
			return nil, fmt.Errorf("unexpected request")
		}
		file, err := os.Open(filepath.Join(string(home), url))
		if err != nil {
			return nil, err
		}
		body = file
	}
	return &http.Response{StatusCode: 200, Body: body}, nil
}
func TestSignedUpdate(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("LOCALAPPDATA", home)
	t.Setenv("PATH", home+":/usr/bin:/bin")
	write := func(path string, b []byte) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(home, path), b, 0700); err != nil {
			t.Fatal(err)
		}
	}
	oldClient := releaseClient
	releaseClient = &http.Client{Transport: fixtureTransport(home)}
	defer func() { releaseClient = oldClient }()
	if _, err := releaseData(context.Background(), 2, releaseAPI); err == nil {
		t.Fatal("size cap ignored")
	}
	path, e := installedPath()
	if e != nil {
		t.Fatal(e)
	}
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		t.Fatal(err)
	}
	if e = os.WriteFile(path, []byte("old"), 0700); e != nil {
		t.Fatal(e)
	}
	old, v, ch := runningAgent, buildVersion, previewChannel
	defer func() { runningAgent, buildVersion, previewChannel = old, v, ch }()
	var err error
	runningAgent, err = os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	buildVersion, previewChannel = "1", "false"
	pub, priv, err := ed25519.GenerateKey(nil)
	if err != nil {
		t.Fatal(err)
	}
	installs := 0
	onInstall := func() { installs++ }
	if msg, err := checkSignedUpdate(pub, onInstall); err != nil || !strings.Contains(msg, "No newer") {
		t.Fatalf("stable: %s %v", msg, err)
	}
	previewChannel = "true"
	name := releaseAsset()
	good := updateFixture(t, "montara-pass", tar.TypeReg)
	expected := "new"
	if runtime.GOOS == "windows" {
		expected = "MZnew"
		good = []byte(expected)
	}
	sign := func(tag string, archive []byte) {
		sums := fmt.Sprintf("%x  %s\n", sha256.Sum256(archive), name)
		write("SHA256SUMS", []byte(sums))
		write("SHA256SUMS.sig", ed25519.Sign(priv, []byte(tag+"\n"+sums)))
		write(name, archive)
	}
	assertRejected := func(reason string) {
		t.Helper()
		if _, err := checkSignedUpdate(pub, onInstall); err == nil {
			t.Fatal("accepted " + reason)
		}
		if b, err := os.ReadFile(path); err != nil || string(b) != "old" {
			t.Fatal("damaged installed agent")
		}
	}
	sign("desktop-agent-1", good)
	assertRejected("replayed signature")
	sign("desktop-agent-v999.0.0", good)
	write("SHA256SUMS.sig", make([]byte, ed25519.SignatureSize))
	assertRejected("forged signature")
	sign("desktop-agent-v999.0.0", good)
	write(name, []byte("bad"))
	assertRejected("corrupt archive")
	sign("desktop-agent-v999.0.0", updateFixture(t, "../montara-pass", tar.TypeReg))
	assertRejected("path traversal")
	sign("desktop-agent-v999.0.0", updateFixture(t, "montara-pass", tar.TypeSymlink))
	assertRejected("symlink")
	sign("desktop-agent-v999.0.0", good)
	if _, err := checkSignedUpdate(pub, onInstall); err != nil {
		t.Fatal(err)
	}
	if b, err := os.ReadFile(path); err != nil || string(b) != expected {
		t.Fatal("missing update")
	}
	if info, err := os.Stat(path); err != nil || (runtime.GOOS != "windows" && info.Mode().Perm() != 0700) || os.SameFile(runningAgent, info) {
		t.Fatal("expected new executable")
	}
	if _, err := checkSignedUpdate(pub, onInstall); err == nil {
		t.Fatal("stale process accepted")
	}
	if installs != 1 {
		t.Fatalf("expected exactly one restart, got %d", installs)
	}
}
