package main

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"net"
	"strings"
	"sync"
	"time"
)

type message struct {
	Type     string          `json:"type"`
	Scope    string          `json:"scope,omitempty"`
	Code     string          `json:"code,omitempty"`
	Epoch    uint64          `json:"epoch,omitempty"`
	Material json.RawMessage `json:"material,omitempty"`
	Expires  int64           `json:"expiresAt,omitempty"`
}

type peer struct {
	net.Conn
	scope    string
	approved bool
}
type hub struct {
	sync.Mutex
	peers map[string]*peer
	epoch uint64
	vault message
	scope string
}

func newHub() *hub { return &hub{peers: make(map[string]*peer), epoch: 1} }

func (h *hub) handle(c net.Conn) {
	defer c.Close()
	c.SetReadDeadline(time.Now().Add(10 * time.Second))
	hello, err := read(c)
	if err != nil || hello.Type != "join" || hello.Scope == "" || len(hello.Scope) > 4096 {
		return
	}
	var b [6]byte
	if _, err := rand.Read(b[:]); err != nil {
		return
	}
	id := hex.EncodeToString(b[:])
	p := &peer{c, hello.Scope, false}
	h.Lock()
	if len(h.peers) >= 32 || h.peers[id] != nil {
		h.Unlock()
		return
	}
	c.SetReadDeadline(time.Now().Add(2 * time.Minute))
	h.peers[id] = p
	err = write(c, message{Type: "pending", Code: id})
	h.Unlock()
	defer func() {
		h.Lock()
		defer h.Unlock()
		delete(h.peers, id)
		if p.approved {
			h.reset()
		}
		if len(h.peers) == 0 {
			h.scope = ""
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
				h.reset()
			case "unlock":
				now := time.Now().UnixMilli()
				if m.Epoch == h.epoch && len(m.Material) > 0 && m.Expires > now && m.Expires <= now+900000 {
					h.vault = message{Type: "unlock", Epoch: h.epoch, Material: m.Material, Expires: m.Expires}
					h.broadcast(h.vault)
				}
			}
		}
		h.Unlock()
	}
}

func (h *hub) broadcast(m message) {
	for _, p := range h.peers {
		if p.approved && write(p, m) != nil {
			p.Close()
		}
	}
}

func (h *hub) reset() {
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

func (h *hub) command(cmd string) string {
	h.Lock()
	defer h.Unlock()
	h.checkExpiry()
	switch cmd {
	case "list":
		var ids []string
		for id, p := range h.peers {
			if p.approved {
				ids = append(ids, id)
			}
		}
		return "Approved: " + strings.Join(ids, ", ")
	case "lock":
		h.reset()
		return "Locked"
	}
	id, revoke := strings.CutPrefix(cmd, "revoke ")
	p := h.peers[id]
	if p == nil {
		return "Unknown or expired code"
	}
	if revoke {
		p.approved = false
		p.Close()
		h.reset()
		return "Revoked"
	}
	if p.approved {
		return "Already approved"
	}
	if h.scope != "" && p.scope != h.scope {
		return "Different server or account"
	}
	h.scope = p.scope
	p.approved = true
	p.SetReadDeadline(time.Time{})
	if write(p, message{Type: "ready", Code: id, Epoch: h.epoch}) != nil {
		p.Close()
		return "Disconnected"
	}
	if h.vault.Expires != 0 && write(p, h.vault) != nil {
		p.Close()
		return "Disconnected"
	}
	return "Approved"
}
