package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
)

// Only desktop windows use this store. An OS-protected random key wraps
// the rotating token and vault key. No account or master password is saved.
type deviceStore struct {
	path       string
	protect    func([]byte) ([]byte, error)
	recoverKey func([]byte) ([]byte, error)
	remove     func([]byte) error
	verify     func() error
}

var nativeDevice func(string) *deviceStore
var errDevice = errors.New("saved sign-in unavailable; sign in with your passwords")
var errVerify = errors.New("device verification cancelled or unavailable; use your passwords")

type envelope struct {
	Mode         string
	Handle, Data []byte
}
type savedSession struct {
	API, App, User, Refresh string
	Vault                   []byte
	Binding                 [32]byte
}

func validMode(mode string) bool       { return mode == "auto" || mode == "verify" }
func devicePath(profile string) string { return filepath.Join(filepath.Dir(profile), "device.json") }

func (store *deviceStore) read() (envelope, error) {
	var e envelope
	if store == nil {
		return e, os.ErrNotExist
	}
	raw, err := os.ReadFile(store.path)
	if err != nil {
		return e, err
	}
	if json.Unmarshal(raw, &e) != nil || !validMode(e.Mode) || len(e.Handle) == 0 || len(e.Data) == 0 {
		return e, errDevice
	}
	return e, nil
}
func (store *deviceStore) mode() string {
	e, err := store.read()
	if err != nil {
		return ""
	}
	return e.Mode
}
func (store *deviceStore) forget() error {
	e, err := store.read()
	if os.IsNotExist(err) {
		return nil
	}
	if err == nil && store.remove(e.Handle) != nil {
		return errors.New("could not remove saved device key; retry Forget device")
	}
	if err = os.Remove(store.path); err != nil && !os.IsNotExist(err) {
		return errors.New("could not clear saved sign-in")
	}
	return nil
}
func (store *deviceStore) write(e envelope, key []byte, data savedSession) error {
	a, err := gcm(key)
	if err != nil {
		return errDevice
	}
	raw, err := json.Marshal(data)
	if err != nil {
		return errDevice
	}
	defer clear(raw)
	nonce := make([]byte, a.NonceSize())
	rand.Read(nonce)
	e.Data = a.Seal(nonce, nonce, raw, []byte("montara:device:v1:"+e.Mode))
	b, err := json.Marshal(e)
	if err != nil {
		return errDevice
	}
	return setupWrite(store.path, bytes.NewReader(b), 0600)
}
func (store *deviceStore) enroll(mode string, s *loginSession) error {
	if !validMode(mode) || s.refresh == "" {
		return errors.New("server session cannot be remembered; choose manual sign-in")
	}
	key := make([]byte, 32)
	rand.Read(key)
	defer clear(key)
	handle, err := store.protect(key)
	if err != nil {
		return errDevice
	}
	if err = store.forget(); err == nil {
		err = store.write(envelope{Mode: mode, Handle: handle}, key, savedSession{s.API, s.App, s.User, s.refresh, s.Keys.Vault, s.binding})
	}
	if err != nil {
		_ = store.remove(handle)
	}
	return err
}
func (d *headless) restoreDevice(startup bool) error {
	status, _ := d.dispatch(controlRequest{Op: "status"})
	if status.Output != "locked" {
		return errors.New("lock the shared session first")
	}
	store := d.device
	e, err := store.read()
	if err != nil || startup && e.Mode != "auto" {
		return errDevice
	}
	if e.Mode == "verify" {
		if err = store.verify(); err != nil {
			return err
		}
	}
	key, err := store.recoverKey(e.Handle)
	if err != nil {
		return errDevice
	}
	defer clear(key)
	raw, err := unseal(key, e.Data, "montara:device:v1:"+e.Mode)
	if err != nil {
		return errDevice
	}
	defer clear(raw)
	var saved savedSession
	if json.Unmarshal(raw, &saved) != nil || !serverURL(saved.API) || !serverURL(saved.App) || saved.Refresh == "" || saved.User == "" || len(saved.Vault) != 32 {
		return errDevice
	}
	s := &loginSession{API: saved.API, App: saved.App, User: saved.User}
	var tokens struct {
		Access  string `json:"access_token"`
		Refresh string `json:"refresh_token"`
	}
	ctx := context.Background()
	if s.request(ctx, "POST", "auth/token/refresh", map[string]string{"refresh_token": saved.Refresh}, &tokens, "") != nil || tokens.Access == "" || tokens.Refresh == "" {
		return errDevice
	}
	s.Access = tokens.Access
	saved.Refresh = tokens.Refresh
	var res struct{ Data keySet }
	if s.request(ctx, "GET", "keys", nil, &res, "") != nil || res.Data.User != saved.User || sha256.Sum256(res.Data.Vault) != saved.Binding {
		_ = s.signOut()
		return errDevice
	}
	s.Keys, err = res.Data.openWithVault(saved.Vault)
	if err == nil {
		err = store.write(e, key, saved)
	}
	if err == nil {
		err = d.activate(s, status.Epoch)
	}
	if err != nil {
		_ = s.signOut()
		return errDevice
	}
	return nil
}
