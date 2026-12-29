package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// The endpoint is sealed with the passwords. A client cannot redirect a
// background sign-in by supplying its own server or account.
type sealedLogin struct {
	API, App, Email string
	Account, Master []byte
}

func sealCredentials(args []string) error {
	c := sealedLogin{API: strings.TrimRight(args[0], "/"), Email: strings.TrimSpace(args[1])}
	c.App = c.API
	if len(args) == 3 {
		c.App = strings.TrimRight(args[2], "/")
	}
	if !serverURL(c.API) || !serverURL(c.App) || c.Email == "" {
		return errors.New("expected HTTPS server and email")
	}
	var err error
	c.Account, err = prompt("Account password")
	if err != nil {
		return err
	}
	defer clear(c.Account)
	c.Master, err = prompt("Vault master password")
	if err != nil {
		return err
	}
	defer clear(c.Master)
	raw, err := json.Marshal(c)
	if err != nil {
		return err
	}
	defer clear(raw)
	cmd := exec.Command("/usr/bin/systemd-creds", "encrypt", "--name=montara-pass", "--with-key=host+tpm2", "-", "-")
	cmd.Stdin = bytes.NewReader(raw)
	cmd.Stdout = os.Stdout
	cmd.Stderr = os.Stderr
	return cmd.Run()
}

func loadLogin(path string) (*loginSession, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil, errors.New("systemd credential unavailable")
	}
	defer clear(raw)
	var c sealedLogin
	defer func() { clear(c.Account); clear(c.Master) }()
	if json.Unmarshal(raw, &c) != nil || c.Email == "" || len(c.Account) == 0 || len(c.Master) == 0 {
		return nil, errors.New("invalid systemd credential")
	}
	s := &loginSession{API: c.API, App: c.App}
	err = s.signIn(c.Email, func(label string) ([]byte, error) {
		switch label {
		case "Account password":
			return c.Account, nil
		case "Vault master password":
			return c.Master, nil
		default:
			return nil, errors.New("interactive verification required; use manual sign-in")
		}
	})
	return s, err
}

type automatic struct {
	*headless
	login     func() (*loginSession, error)
	gate      sync.Mutex
	pausePath string
	retry     time.Time
}

func automaticDaemon() error {
	dir := os.Getenv("CREDENTIALS_DIRECTORY")
	state := os.Getenv("STATE_DIRECTORY")
	if !filepath.IsAbs(dir) || !filepath.IsAbs(state) {
		return errors.New("systemd credential and state directories required")
	}
	path := filepath.Join(dir, "montara-pass")
	if _, err := os.Stat(path); err != nil {
		return errors.New("missing encrypted service credential")
	}
	runtimePath, err := socketPath("linux")
	if err != nil {
		return err
	}
	f, err := os.OpenFile(runtimePath+".lock", os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		return err
	}
	defer f.Close()
	if err = lockFile(f); err != nil {
		return err
	}
	// No browser bridge or persisted profile grants in this service.
	a := &automatic{headless: &headless{hub: newHub()}, pausePath: filepath.Join(state, "paused"), login: func() (*loginSession, error) { return loadLogin(path) }}
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	go func() {
		for range ticker.C {
			a.expire()
		}
	}()
	return serveControls(a.handleControl)
}

func (a *automatic) handleControl(q controlRequest) (controlResult, error) {
	var r controlResult
	switch q.Op {
	case "get":
		if !itemID.MatchString(q.Value) {
			return r, errors.New("expected item UUID")
		}
		switch q.Field {
		case "name", "username", "password", "url", "notes":
		default:
			return r, errors.New("unsupported field")
		}
	case "list", "status", "lock", "logout", "resume":
	default:
		return r, errors.New("automatic service is read-only")
	}
	// Serialize automatic logins and prevent simultaneous cold reads from
	// starting multiple sessions. No automatic replay of writes.
	// Lock and logout must still cancel an in-flight read. activate checks
	// the epoch before installing a session if a lock raced with sign-in.
	if q.Op == "get" || q.Op == "list" {
		a.gate.Lock()
		defer a.gate.Unlock()
	}
	status, _ := a.dispatch(controlRequest{Op: "status"})
	if q.Op == "lock" || q.Op == "logout" {
		if err := os.WriteFile(a.pausePath, nil, 0600); err != nil {
			_, _ = a.dispatch(controlRequest{Op: "lock"})
			return r, errors.New("locked, but could not persist pause; stop the service")
		}
		if q.Op == "logout" && status.Output == "unlocked" {
			return a.dispatch(q)
		}
		return a.dispatch(controlRequest{Op: "lock"})
	}
	if q.Op == "resume" {
		if err := os.Remove(a.pausePath); err != nil && !os.IsNotExist(err) {
			return r, err
		}
		return controlResult{Output: "Automatic unlock enabled"}, nil
	}
	if _, e := os.Stat(a.pausePath); !os.IsNotExist(e) {
		if q.Op == "status" {
			return controlResult{Output: "locked (paused)"}, nil
		}
		return r, errors.New("automatic unlock paused; run vault resume")
	}
	if q.Op == "status" {
		return status, nil
	}
	if status.Output == "unlocked" {
		result, err := a.dispatch(q)
		if !errors.Is(err, expired) {
			return result, err
		}
		status, _ = a.dispatch(controlRequest{Op: "status"})
		if _, e := os.Stat(a.pausePath); !os.IsNotExist(e) {
			return r, errors.New("automatic unlock paused")
		}
	}
	if time.Now().Before(a.retry) {
		return r, errors.New("automatic unlock cooling down after failure")
	}
	s, err := a.login()
	if err == nil {
		err = a.activate(s, status.Epoch)
	}
	if err != nil {
		a.retry = time.Now().Add(time.Minute)
		if s != nil && s.Access != "" {
			_ = s.signOut()
		}
		return r, err
	}
	result, err := a.dispatch(q)
	if errors.Is(err, expired) {
		a.retry = time.Now().Add(time.Minute)
	}
	return result, err
}
