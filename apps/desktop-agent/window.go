package main

import (
	"bufio"
	"crypto/rand"
	"encoding/json"
	"errors"
	"io"
	"strings"
	"time"
)

// Private child pipes only. Neither native messaging nor the CLI socket
// accepts these requests. Never serialize a complete decrypted item.
type windowRequest struct {
	Defaults                                             bool
	Mode                                                 string
	Op, API, App, Email, Master, Code                    string
	ID, Type, Name, Username, URL, Password, Notes, TOTP string
	Revision                                             int
	response                                             map[string]any
}

func (d *headless) windowReply(q windowRequest) map[string]any {
	q.response = map[string]any{}
	if q.Op == "list" {
		d.syncState.Store("Refreshing…")
	}
	err := d.windowCommand(&q)
	if q.Op == "list" {
		if err != nil {
			d.syncState.Store("Refresh failed")
		} else {
			d.syncState.Store("Last refresh " + time.Now().Format("15:04:05"))
		}
	}
	status, _ := d.dispatch(controlRequest{Op: "status"})
	unlocked := status.Output == "unlocked"
	if err != nil {
		return map[string]any{"ok": false, "unlocked": unlocked, "error": err.Error(), "device": d.device.mode()}
	}
	if !unlocked {
		q.response = map[string]any{}
	}
	if q.Op == "unlock" || q.Op == "logout" || q.Op == "forget-device" {
		if d.rememberLogin(q) != nil {
			q.response["warning"] = "Could not update saved sign-in details."
		}
	}
	if q.Op == "status" {
		q.response["quick"] = d.quick.Swap(false)
		if !unlocked && q.Defaults {
			q.response["defaults"] = d.loginDefaults()
		}
	}
	q.response["device"] = d.device.mode()
	if q.Op == "status" && d.restartPending.Load() {
		q.response["restart"] = true
	}
	q.response["ok"] = true
	q.response["unlocked"] = unlocked
	q.response["error"] = ""
	return q.response
}
func (d *headless) windowCommand(q *windowRequest) error {
	switch q.Op {
	case "status":
		return nil
	case "restore":
		return d.restoreDevice(false)
	case "forget-device":
		return d.device.forget()
	case "lock", "logout":
		if q.Op == "logout" {
			if err := d.device.forget(); err != nil {
				_, _ = d.dispatch(controlRequest{Op: "logout"})
				return err
			}
		}
		_, err := d.dispatch(controlRequest{Op: q.Op})
		return err
	case "unlock":
		status, _ := d.dispatch(controlRequest{Op: "status"})
		if status.Output != "locked" {
			return errors.New("lock the shared session in the tray first")
		}
		if q.Mode != "" {
			if d.device == nil || !validMode(q.Mode) {
				return errors.New("unsupported device unlock mode")
			}
			if q.Mode == "verify" {
				if e := d.device.verify(); e != nil {
					return e
				}
			}
		}
		s := &loginSession{API: strings.TrimRight(strings.TrimSpace(q.API), "/"), App: strings.TrimRight(strings.TrimSpace(q.App), "/")}
		if s.App == "" {
			s.App = s.API
		}
		err := s.signIn(strings.TrimSpace(q.Email), func(prompt string) ([]byte, error) {
			switch prompt {
			case "Account password":
				return []byte(q.Password), nil
			case "Vault master password":
				return []byte(q.Master), nil
			case "TOTP or backup code":
				if code := strings.TrimSpace(q.Code); code != "" {
					return []byte(code), nil
				}
				return nil, errors.New("enter a two-step verification code")
			}
			return nil, errors.New("unsupported sign-in challenge")
		})
		if err == nil {
			if q.Mode != "" {
				err = d.device.enroll(q.Mode, s)
			} else {
				err = d.device.forget()
			}
		}
		if err == nil {
			err = d.activate(s, status.Epoch)
			if err != nil && q.Mode != "" {
				_ = d.device.forget()
			}
		}
		if err != nil && s.Access != "" {
			_ = s.signOut()
		}
		return err
	default:
		_, err := d.dispatch(controlRequest{window: q})
		return err
	}
}

func (s *vaultSession) windowAction(q *windowRequest) error {
	switch q.Op {
	case "generate":
		// 24 independent choices from a 64-character printable alphabet.
		const alphabet = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_"
		var b [24]byte
		rand.Read(b[:])
		for i := range b {
			b[i] = alphabet[b[i]&63]
		}
		q.response["password"] = string(b[:])
		return nil
	case "list":
		raw, err := s.listRows("", true)
		if err != nil {
			return err
		}
		rows := []json.RawMessage{}
		for line := range strings.Lines(raw) {
			rows = append(rows, json.RawMessage(line))
		}
		q.response["items"] = rows
		return nil
	case "save":
		if q.ID == "" {
			fields := secret{}
			if err := q.apply(fields); err != nil {
				return err
			}
			_, err := s.addItem(q.Type, fields)
			return err
		}
	case "get", "trash", "otp":
	default:
		return errors.New("unknown desktop action")
	}
	if !itemID.MatchString(q.ID) {
		return errors.New("invalid item ID")
	}
	var res struct{ Data vaultItem }
	path := "items/" + q.ID
	if err := s.request(s.ctx, "GET", path, nil, &res, ""); err != nil {
		return err
	}
	i := res.Data
	if i.ID != q.ID || i.Deleted != nil {
		return errors.New("item unavailable")
	}
	f, key, err := i.open(s.key)
	if err != nil {
		return errors.New("cannot open item")
	}
	defer clear(key)
	owner := i.Role == "owner"
	editable := (owner || i.Role == "editor") && (i.Type == "login" || i.Type == "secure_note" || i.Type == "authenticator")
	switch q.Op {
	case "get":
		notes := f.field("notes")
		if i.Type == "contact" || i.Type == "card" {
			var details map[string]string
			if json.Unmarshal(f[i.Type], &details) == nil {
				for label, value := range details {
					notes += "\n" + label + ": " + value
				}
			}
		}
		q.response["item"] = map[string]any{"name": f.field("name"), "type": i.Type, "revision": i.Revision, "id": i.ID, "owner": owner, "editable": editable, "notes": notes, "username": f.field("username"), "password": f.field("password"), "url": f.field("url"), "totp": f.field("totp")}
		return nil
	case "otp":
		_, code, left, e := authenticator(f.field("totp"), time.Now().Unix())
		if e != nil {
			return e
		}
		q.response["code"] = code
		q.response["seconds"] = left
		return nil
	}
	if i.Revision != q.Revision {
		return errors.New("item changed; refresh before editing")
	}
	if q.Op == "trash" {
		if !owner {
			return errors.New("only the owner can trash this item")
		}
		return s.request(s.ctx, "DELETE", path, nil, nil, "")
	}
	if !editable || q.Type != i.Type {
		return errors.New("item is read-only")
	}
	if err = q.apply(f); err != nil {
		return err
	}
	data, err := sealItem(i.ID, i.Type, f, key)
	if err != nil {
		return err
	}
	return s.request(s.ctx, "PUT", path, map[string]any{"type": i.Type, "encrypted_data": data, "cipher_version": 3, "revision": i.Revision}, nil, "")
}
func (q *windowRequest) apply(f secret) error {
	if strings.TrimSpace(q.Name) == "" {
		return errors.New("enter a name")
	}
	set := func(k, v string) { f[k], _ = json.Marshal(v) }
	set("name", strings.TrimSpace(q.Name))
	set("notes", q.Notes)
	switch q.Type {
	case "login":
		set("username", q.Username)
		set("password", q.Password)
		set("url", q.URL)
	case "secure_note":
	case "authenticator":
		uri, _, _, err := authenticator(q.TOTP, time.Now().Unix())
		if err != nil {
			return err
		}
		set("totp", uri)
	default:
		return errors.New("unsupported type")
	}
	return nil
}
func (d *headless) windowLoop(r io.Reader, w io.Writer) error {
	scanner := bufio.NewScanner(r)
	scanner.Buffer(nil, 2<<20)
	enc := json.NewEncoder(w)
	for scanner.Scan() {
		var q windowRequest
		if json.Unmarshal(scanner.Bytes(), &q) != nil {
			return errors.New("invalid desktop request")
		}
		if err := enc.Encode(d.windowReply(q)); err != nil {
			return err
		}
	}
	return scanner.Err()
}
