package main

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"net"
	"sync"
	"time"
)

const autoLock = 15 * time.Minute // AUTO_LOCK_MINUTES in shared/constants/vault.ts

type message struct {
	Ticket    string          `json:"ticket,omitempty"`
	Origin    string          `json:"origin,omitempty"`
	Guest     bool            `json:"guest,omitempty"`
	Biometric bool            `json:"biometric,omitempty"`
	Access    string          `json:"access,omitempty"`
	Type      string          `json:"type"`
	Scope     string          `json:"scope,omitempty"`
	Code      string          `json:"code,omitempty"`
	Epoch     uint64          `json:"epoch,omitempty"`
	Material  json.RawMessage `json:"material,omitempty"`
	Expires   int64           `json:"expiresAt,omitempty"`
}

type peer struct {
	net.Conn
	scope    string
	approved bool
	digest   string
	guest    bool
}
type hub struct {
	sync.Mutex
	trust
	path   string
	owner  *peer
	peers  map[string]*peer
	epoch  uint64
	vault  message
	onLock func()
	launch chan struct{}
	scope  string
}

func newHub() *hub {
	return &hub{trust: trust{Grants: map[string]grant{}}, peers: make(map[string]*peer), epoch: 1}
}

func (h *hub) handle(c net.Conn) {
	defer c.Close()
	c.SetReadDeadline(time.Now().Add(10 * time.Second))
	hello, err := read(c)
	if err == nil && hello.Type == "desktop" && hello.Origin == "" {
		h.Lock()
		launch := h.launch
		h.Unlock()
		if launch != nil {
			select {
			case launch <- struct{}{}:
			default:
			}
			_ = write(c, message{Type: "ok"})
		}
		return
	}
	if err != nil || hello.Type != "join" || hello.Scope == "" || len(hello.Scope) > 4096 {
		return
	}
	var b [6]byte
	if _, err := rand.Read(b[:]); err != nil {
		return
	}
	id := hex.EncodeToString(b[:])
	p := &peer{Conn: c, scope: hello.Scope, digest: proof(hello), guest: hello.Guest}
	if p.guest && p.digest == "" {
		return
	}
	h.Lock()
	known := h.lookup(p.digest)
	if known != "" {
		if h.Grants[known].Guest != p.guest || !matches(h.scope, p) {
			h.Unlock()
			return
		}
		id = known
	}
	if len(h.peers) >= 32 || h.peers[id] != nil || (known == "" && h.Grants[id].Digest != "") {
		h.Unlock()
		return
	}
	c.SetReadDeadline(time.Now().Add(2 * time.Minute))
	h.peers[id] = p
	if known != "" {
		h.checkExpiry()
		h.approve(id, p)
	} else {
		err = write(c, message{Type: "pending", Code: id})
	}
	h.Unlock()
	defer func() {
		h.Lock()
		defer h.Unlock()
		delete(h.peers, id)
		if p.approved && !p.guest {
			h.reset()
		}
		if len(h.peers) == 0 && h.onLock == nil {
			h.scope = h.Scope
		}
	}()
	for err == nil {
		var m message
		m, err = read(c)
		if err != nil {
			return
		}
		h.Lock()
		if p.approved {
			h.checkExpiry()
			switch m.Type {
			case "lock":
				// Ignore late echoes from clients that already saw a remote
				// lock. The original terminal protocol did not send epochs.
				if m.Epoch == h.epoch || (p.digest == "" && m.Epoch == 0) {
					h.reset()
				}
			case "forget":
				h.revoke(id)
			case "refresh":
				if p.guest && h.owner != nil && h.vault.Expires > 0 {
					write(h.owner, message{Type: "refresh", Epoch: h.epoch})
				}
			case "touch":
				if p.guest && h.vault.Expires != 0 && m.Epoch == h.epoch {
					h.vault.Expires = time.Now().Add(autoLock).UnixMilli()
					h.broadcast(h.vault)
				}
			case "unlock":
				if p.guest {
					break
				}
				now := time.Now().UnixMilli()
				if m.Epoch == h.epoch && len(m.Material) > 0 && m.Expires > now && m.Expires <= now+autoLock.Milliseconds() {
					if h.onLock != nil {
						h.onLock()
						h.onLock = nil
					}
					h.owner = p
					h.vault = message{Type: "unlock", Access: m.Access, Epoch: h.epoch, Material: m.Material, Expires: m.Expires}
					h.broadcast(h.vault)
				}
			}
		}
		h.Unlock()
	}
}

func (h *hub) broadcast(m message) {
	for _, p := range h.peers {
		if p.approved && deliver(p, m) != nil {
			p.Close()
		}
	}
}

func (h *hub) reset() {
	if h.onLock != nil {
		h.onLock()
		h.onLock = nil
	}
	h.owner = nil
	h.vault = message{}
	h.epoch++
	h.broadcast(message{Type: "lock", Epoch: h.epoch})
}

func (h *hub) checkExpiry() {
	if h.vault.Expires != 0 && h.vault.Expires <= time.Now().UnixMilli() {
		h.reset()
	}
}

func (h *hub) expire() { h.Lock(); defer h.Unlock(); h.checkExpiry() }

func deliver(p *peer, m message) error {
	if !p.guest {
		m.Access = ""
	}
	return write(p, m)
}
