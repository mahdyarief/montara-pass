package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net"
	"os"
	"strings"
	"time"

	"golang.org/x/sys/unix"
)

type controlRequest struct {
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
	current *vaultSession // protected by the hub mutex, cleared on any group lock
}

func controlPath() (string, error) {
	path, err := socketPath("linux")
	return path + ".ctl", err
}
func sameUser(c *net.UnixConn) bool {
	rc, err := c.SyscallConn()
	if err != nil {
		return false
	}
	ok := false
	err = rc.Control(func(fd uintptr) {
		u, e := unix.GetsockoptUcred(int(fd), unix.SOL_SOCKET, unix.SO_PEERCRED)
		ok = e == nil && int(u.Uid) == os.Getuid()
	})
	return err == nil && ok
}

func daemon(h *hub) error {
	path, err := controlPath()
	if err != nil {
		return err
	}
	// runAgent already holds the per-user instance lock.
	if info, e := os.Lstat(path); e == nil && info.Mode()&os.ModeSocket != 0 {
		if err = os.Remove(path); err != nil {
			return err
		}
	}
	l, err := net.ListenUnix("unix", &net.UnixAddr{Name: path, Net: "unix"})
	if err != nil {
		return err
	}
	defer l.Close()
	d := &headless{hub: h}
	slots := make(chan struct{}, 16)
	for {
		c, e := l.AcceptUnix()
		if e != nil {
			return e
		}
		select {
		case slots <- struct{}{}:
			go func() {
				defer func() { <-slots }()
				defer c.Close()
				if !sameUser(c) {
					return
				}
				c.SetDeadline(time.Now().Add(90 * time.Second))
				var q controlRequest
				if json.NewDecoder(io.LimitReader(c, 128<<10)).Decode(&q) != nil {
					return
				}
				result, e := d.dispatch(q)
				if e != nil {
					result = controlResult{Error: e.Error()}
				}
				_ = json.NewEncoder(c).Encode(result)
			}()
		default:
			c.Close()
		}
	}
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
	result, err := active.operate(q)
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

func callDaemon(q controlRequest) (controlResult, error) {
	var r controlResult
	path, e := controlPath()
	if e != nil {
		return r, e
	}
	c, e := net.DialTimeout("unix", path, time.Second)
	if e != nil {
		return r, errors.New("agent unavailable; start montara-pass daemon or the user service")
	}
	defer c.Close()
	if !sameUser(c.(*net.UnixConn)) {
		return r, errors.New("agent owner mismatch")
	}
	c.SetDeadline(time.Now().Add(90 * time.Second))
	if e = json.NewEncoder(c).Encode(q); e != nil {
		return r, e
	}
	if e = json.NewDecoder(io.LimitReader(c, 32<<20)).Decode(&r); e != nil {
		return r, errors.New("agent disconnected")
	}
	if r.Error != "" {
		return r, errors.New(strings.TrimSpace(r.Error))
	}
	return r, nil
}
