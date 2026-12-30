package main

import (
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// Only the pairing proof's digest survives in the agent. Scope pins the
// server, subject and public key, never any credential or private material.
type grant struct {
	Digest string
	Guest  bool
}
type trust struct {
	Scope     string
	Grants    map[string]grant
	Biometric bool
}

func openHub() (*hub, error) {
	dir, err := agentConfig()
	if err != nil {
		return nil, err
	}

	if err = os.MkdirAll(dir, 0700); err != nil {
		return nil, err
	}
	info, err := os.Lstat(dir)
	if err != nil || !info.IsDir() || !privateConfig(info) {
		return nil, errors.New("need a private agent configuration directory")
	}
	h := newHub()
	h.path = filepath.Join(dir, "profiles.json")
	data, err := os.ReadFile(h.path)
	if os.IsNotExist(err) {
		return h, nil
	}
	if err != nil {
		return nil, err
	}
	if json.Unmarshal(data, &h.trust) != nil || h.Grants == nil {
		return nil, errors.New("invalid agent configuration")
	}
	h.scope = h.Scope
	return h, nil
}

func (h *hub) save(t trust) error {
	if h.path != "" {
		data, err := json.Marshal(t)
		if err != nil {
			return err
		}
		f, err := os.CreateTemp(filepath.Dir(h.path), ".profiles-*")
		if err != nil {
			return err
		}
		defer os.Remove(f.Name())
		_, err = f.Write(data)
		if closeErr := f.Close(); err != nil {
			return err
		} else if closeErr != nil {
			return closeErr
		}
		if err = os.Rename(f.Name(), h.path); err != nil {
			return err
		}
	}
	h.trust = t
	return nil
}

func proof(hello message) string {
	if len(hello.Ticket) != 64 || !origin.MatchString(hello.Origin) {
		return ""
	}
	if _, err := hex.DecodeString(hello.Ticket); err != nil {
		return ""
	}
	sum := sha256.Sum256([]byte(hello.Origin + "\x00" + hello.Ticket))
	return hex.EncodeToString(sum[:])
}

func (h *hub) lookup(digest string) string {
	if digest == "" {
		return ""
	}
	for id, g := range h.Grants {
		if subtle.ConstantTimeCompare([]byte(g.Digest), []byte(digest)) == 1 {
			return id
		}
	}
	return ""
}

func matches(scope string, p *peer) bool {
	if !p.guest {
		return scope == "" || scope == p.scope
	}
	var fields []string
	return json.Unmarshal([]byte(scope), &fields) == nil && len(fields) == 3 && fields[0] == p.scope
}

func (h *hub) approve(id string, p *peer) string {
	if !matches(h.scope, p) {
		return "Approve a signed-in profile first, using the same server and account"
	}
	if other := h.lookup(p.digest); other != "" && other != id {
		return "Pairing already in use"
	}
	if p.digest != "" && h.lookup(p.digest) == "" {
		if len(h.Grants) >= 32 {
			return "Revoke an old profile first"
		}
		grant := grant{p.digest, p.guest}
		h.Grants[id] = grant
		prev := h.Scope
		if p.guest && h.onLock != nil {
			h.Scope = h.scope // A headless sign-in can anchor the first paired browser.
		} else if !p.guest {
			h.Scope = p.scope
		}
		if h.Scope == "" || h.save(h.trust) != nil {
			delete(h.Grants, id)
			h.Scope = prev
			return "Could not save pairing"
		}
	}
	if !p.guest {
		h.scope = p.scope
	}
	p.approved = true
	p.SetReadDeadline(time.Time{})
	if write(p, message{Type: "ready", Code: id, Epoch: h.epoch, Scope: h.scope}) != nil {
		p.Close()
		return "Disconnected"
	}
	if h.vault.Expires != 0 && deliver(p, h.vault) != nil {
		p.Close()
		return "Disconnected"
	}
	return "Approved"
}

func (h *hub) revoke(id string) string {
	g, ok := h.Grants[id]
	p := h.peers[id]
	if !ok && p == nil {
		return "Unknown or expired code"
	}
	if ok {
		delete(h.Grants, id)
		if len(h.Grants) == 0 {
			h.Scope = ""
		}
		if h.save(h.trust) != nil {
			h.Grants[id] = g
			h.Scope = h.scope
			return "Could not remove pairing"
		}
	}
	if p != nil {
		p.approved = false
		p.Close()
	}
	if len(h.peers) == 0 {
		h.scope = h.Scope
	}
	h.reset()
	return "Revoked"
}

func (h *hub) command(cmd string) string {
	h.Lock()
	defer h.Unlock()
	h.checkExpiry()
	switch cmd {
	case "list":
		ids := []string{}
		for id := range h.Grants {
			ids = append(ids, id)
		}
		for id, p := range h.peers {
			if p.approved && p.digest == "" {
				ids = append(ids, id)
			}
		}
		return "Approved: " + strings.Join(ids, ", ")
	case "lock":
		h.reset()
		return "Locked"
	case "forget all":
		if h.save(trust{Grants: map[string]grant{}}) != nil {
			return "Could not clear profiles"
		}
		for _, p := range h.peers {
			p.approved = false
			p.Close()
		}
		h.scope = ""
		h.reset()
		return "Profiles removed"
	case "unlock":
		for _, p := range h.peers {
			if p.approved && !p.guest {
				if write(p, message{Type: "prompt", Biometric: h.Biometric}) == nil {
					return "Check the signed-in browser"
				}
			}
		}
		return "Connect a signed-in browser first"
	case "biometric on", "biometric off":
		t := h.trust
		t.Biometric = cmd == "biometric on"
		if h.save(t) != nil {
			return "Could not save preference"
		}
		if t.Biometric {
			return "Use a vault passkey with Touch ID when unlocking from the tray"
		}
		return "Use the normal unlock screen"
	}
	if id, ok := strings.CutPrefix(cmd, "revoke "); ok {
		return h.revoke(id)
	}
	p := h.peers[cmd]
	if p == nil {
		return "Unknown or expired code"
	}
	if p.approved {
		return "Already approved"
	}
	if !p.guest && !matches(h.scope, p) {
		return "Different server or account"
	}
	return h.approve(cmd, p)
}
