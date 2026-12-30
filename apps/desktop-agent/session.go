package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"sync/atomic"
	"time"
)

type controlRequest struct {
	window                                    *windowRequest
	Op, Value, Username, URL, Password, Field string
	Session                                   *loginSession
	Epoch                                     uint64
}
type controlResult struct {
	Output, Error string
	Epoch         uint64
}

// The extension bridge can forward arbitrary frames. Never accept control
// commands there, even when the peer is an already approved extension.
type headless struct {
	*hub
	restartPending atomic.Bool
	quick          atomic.Bool
	syncState      atomic.Value
	device         *deviceStore
	current        *vaultSession // protected by the hub mutex, cleared on any group lock
}

func (d *headless) activate(s *loginSession, epoch uint64) error {
	if s == nil || s.User == "" || s.Access == "" || !serverURL(s.API) || !serverURL(s.App) {
		return errors.New("invalid session")
	}
	key, err := s.Keys.validate()
	if err != nil {
		return err
	}
	server, _ := json.Marshal([]string{s.API, s.App})
	scope, _ := json.Marshal([]string{string(server), s.User, base64.StdEncoding.EncodeToString(s.Keys.Public)})
	data, _ := json.Marshal(s.Keys)
	d.Lock()
	defer d.Unlock()
	if d.epoch != epoch || d.vault.Expires != 0 {
		return errors.New("session changed; lock before unlocking again")
	}
	if d.scope != "" && d.scope != string(scope) {
		return errors.New("different server or account; review paired profiles before switching")
	}
	d.scope = string(scope)
	ctx, cancel := context.WithCancel(context.Background())
	d.current = &vaultSession{*s, key, ctx}
	d.onLock = func() {
		cancel()
		d.current = nil
		if len(d.peers) == 0 {
			d.scope = d.Scope
		}
	}
	d.vault = message{Type: "unlock", Access: s.Access, Material: data, Epoch: d.epoch, Expires: time.Now().Add(autoLock).UnixMilli()}
	d.broadcast(d.vault)
	return nil
}

func (d *headless) dispatch(q controlRequest) (controlResult, error) {
	var r controlResult
	switch q.Op {
	case "profiles", "lock", "approve", "revoke", "forget":
		cmd := map[string]string{"profiles": "list", "forget": "forget all", "lock": "lock"}[q.Op]
		if cmd == "" {
			if !profileCode.MatchString(q.Value) {
				return r, errors.New("invalid profile code")
			}
			cmd = q.Value
			if q.Op == "revoke" {
				cmd = "revoke " + cmd
			}
		}
		r.Output = d.command(cmd)
		if q.Op == "approve" && r.Output != "Approved" && r.Output != "Already approved" || q.Op == "revoke" && r.Output != "Revoked" || q.Op == "forget" && r.Output != "Profiles removed" {
			return r, errors.New(r.Output)
		}
		return r, nil
	case "unlock":
		r.Output = "Unlocked"
		return r, d.activate(q.Session, q.Epoch)
	}
	d.Lock()
	d.checkExpiry()
	active := d.current
	if q.Op == "status" {
		r.Epoch = d.epoch
		r.Output = "locked"
		if active != nil {
			r.Output = "unlocked"
		} else if d.vault.Expires != 0 {
			r.Output = "browser only"
		}
		d.Unlock()
		return r, nil
	}
	if active == nil {
		d.Unlock()
		return r, errors.New("vault locked; run vault unlock")
	}
	if q.Op == "logout" {
		d.reset()
		d.Unlock()
		r.Output = "Signed out"
		if active.signOut() != nil {
			return r, errors.New("locked locally; server sign-out not confirmed")
		}
		return r, nil
	}
	d.Unlock()
	var result string
	var err error
	if q.window != nil {
		err = active.windowAction(q.window)
	} else {
		result, err = active.operate(q)
	}
	d.Lock()
	defer d.Unlock()
	d.checkExpiry()
	if active != d.current {
		return r, errors.New("session changed during request")
	}
	if errors.Is(err, expired) || active.ctx.Err() != nil {
		d.reset()
		return r, expired
	}
	if err == nil {
		r.Output = result
		d.vault.Expires = time.Now().Add(autoLock).UnixMilli()
		d.broadcast(d.vault)
	}
	return r, err
}
