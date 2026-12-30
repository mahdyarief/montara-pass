package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"
)

var vaultClient = &http.Client{Timeout: 20 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
var expired = errors.New("session expired; unlock again")
var itemID = regexp.MustCompile("^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$")

type loginSession struct {
	refresh                string
	binding                [32]byte
	API, App, User, Access string
	Keys                   material
}

func serverURL(value string) bool {
	u, e := url.Parse(value)
	return e == nil && u.Scheme == "https" && u.Hostname() != "" && u.User == nil && u.RawQuery == "" && u.Fragment == "" && !strings.ContainsAny(value, "?#") && !strings.HasSuffix(value, "/")
}

func (s *loginSession) request(ctx context.Context, method, path string, body, out any, otp string) error {
	var data []byte
	if body != nil {
		var err error
		data, err = json.Marshal(body)
		if err != nil {
			return err
		}
		defer clear(data)
	}
	req, err := http.NewRequestWithContext(ctx, method, s.API+"/v1/"+path, bytes.NewReader(data))
	if err != nil {
		return errors.New("invalid API address")
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if method != "GET" {
		req.Header.Set("Idempotency-Key", newID())
	}
	if s.Access != "" {
		req.Header.Set("Authorization", "Bearer "+s.Access)
	}
	if otp != "" {
		req.Header.Set("X-TOTP-Token", otp)
	}
	res, err := vaultClient.Do(req)
	if err != nil {
		return errors.New("cannot reach vault API over HTTPS")
	}
	defer res.Body.Close()
	if res.StatusCode == 401 && s.Access != "" {
		return expired
	}
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return fmt.Errorf("vault API returned HTTP %d", res.StatusCode)
	}
	if out != nil && json.NewDecoder(io.LimitReader(res.Body, 32<<20)).Decode(out) != nil {
		return errors.New("invalid vault response")
	}
	return nil
}

func (s *loginSession) signIn(email string, readSecret func(string) ([]byte, error)) error {
	if !serverURL(s.API) || !serverURL(s.App) {
		return errors.New("use an HTTPS API and app URL")
	}
	pass, err := readSecret("Account password")
	if err != nil {
		return err
	}
	ctx := context.Background()
	var auth struct {
		Access  string `json:"access_token"`
		Refresh string `json:"refresh_token"`
		OTP     string `json:"totp_token"`
	}
	err = s.request(ctx, "POST", "auth/email-password/sign-in", map[string]string{"email": email, "password": string(pass)}, &auth, "")
	clear(pass)
	if err != nil {
		return err
	}
	if auth.OTP != "" {
		code, e := readSecret("TOTP or backup code")
		if e != nil {
			return e
		}
		action := "verify"
		if !regexp.MustCompile("^[0-9]{6}$").Match(code) {
			action = "verify-backup-code"
		}
		err = s.request(ctx, "POST", "auth/totp/"+action, map[string]string{"code": strings.ToLower(string(code))}, &auth, auth.OTP)
		clear(code)
		if err != nil {
			return err
		}
	}
	if auth.Access == "" {
		return errors.New("sign-in incomplete")
	}
	s.Access = auth.Access
	s.refresh = auth.Refresh
	var res struct{ Data keySet }
	if err = s.request(ctx, "GET", "keys", nil, &res, ""); err != nil {
		return err
	}
	if res.Data.User == "" {
		return errors.New("set up the vault in the web app first")
	}
	master, err := readSecret("Vault master password")
	if err != nil {
		return err
	}
	defer clear(master)
	s.User = res.Data.User
	s.binding = sha256.Sum256(res.Data.Vault)
	s.Keys, err = res.Data.unlock(master)
	return err
}

func (s *loginSession) signOut() error {
	return s.request(context.Background(), "POST", "auth/sign-out", struct{}{}, nil, "")
}

type vaultSession struct {
	loginSession
	key *rsa.PrivateKey
	ctx context.Context
}

func (s *vaultSession) list(filter string) (string, error) {
	return s.listRows(filter, false)
}
func (s *vaultSession) listRows(filter string, desktop bool) (string, error) {
	iconBudget := 2 << 20
	var result strings.Builder
	for offset := 0; ; {
		var page struct {
			Data     []vaultItem
			Metadata struct{ Total int }
		}
		if err := s.request(s.ctx, "GET", fmt.Sprintf("items?limit=100&offset=%d", offset), nil, &page, ""); err != nil {
			return "", err
		}
		for _, i := range page.Data {
			if i.Deleted != nil {
				continue
			}
			data, _, err := i.open(s.key)
			if err != nil {
				return "", errors.New("cannot decrypt item in list")
			}
			name := data.field("name")
			if strings.Contains(strings.ToLower(name), strings.ToLower(filter)) {
				row := map[string]any{"id": i.ID, "type": i.Type, "name": name}
				if desktop {
					row["favorite"] = i.Favorite
					if i.Type == "login" {
						row["username"] = data.field("username")
					}
					if iconBudget > 0 {
						if icon := thumbnail(data.field("icon")); icon != "" {
							row["icon"] = icon
							iconBudget -= len(icon)
						}
					}
				}
				line, _ := json.Marshal(row)
				result.Write(line)
				result.WriteByte('\n')
				if result.Len() > 8<<20 {
					return "", errors.New("too many results; narrow your search")
				}
			}
		}
		offset += len(page.Data)
		if len(page.Data) < 100 || offset >= page.Metadata.Total {
			return result.String(), nil
		}
	}
}

func (s *vaultSession) operate(q controlRequest) (string, error) {
	if q.Op == "list" {
		return s.list(q.Value)
	}
	if q.Op == "add" {
		raw, _ := json.Marshal(map[string]string{"name": q.Value, "username": q.Username, "url": q.URL, "password": q.Password})
		var fields secret
		if err := json.Unmarshal(raw, &fields); err != nil {
			return "", err
		}
		return s.addItem("login", fields)
	}
	if !itemID.MatchString(q.Value) {
		return "", errors.New("expected item UUID")
	}
	path := "items/" + q.Value
	var response struct{ Data vaultItem }
	if err := s.request(s.ctx, "GET", path, nil, &response, ""); err != nil {
		return "", err
	}
	i := response.Data
	if i.ID != q.Value || i.Deleted != nil {
		return "", errors.New("item unavailable")
	}
	fields, key, err := i.open(s.key)
	if err != nil {
		return "", errors.New("cannot decrypt item")
	}
	switch q.Op {
	case "get":
		if q.Field == "password" || q.Field == "username" || q.Field == "url" || q.Field == "notes" || q.Field == "name" {
			if _, ok := fields[q.Field]; !ok {
				return "", errors.New("field missing")
			}
			return fields.field(q.Field), nil
		}
	case "passwd":
		if i.Type != "login" || i.Role == "viewer" || q.Password == "" {
			return "", errors.New("expected editable login")
		}
		fields["password"], _ = json.Marshal(q.Password)
		data, e := sealItem(i.ID, i.Type, fields, key)
		if e != nil {
			return "", e
		}
		return "Updated", s.request(s.ctx, "PUT", path, map[string]any{"type": "login", "encrypted_data": data, "cipher_version": 3, "revision": i.Revision}, nil, "")
	case "trash":
		if i.Role != "owner" {
			return "", errors.New("only the owner can trash this item")
		}
		return "Moved to trash", s.request(s.ctx, "DELETE", path, nil, nil, "")
	}
	return "", errors.New("invalid vault command or field")
}

func (s *vaultSession) addItem(kind string, fields secret) (string, error) {
	id := newID()
	key := make([]byte, 32)
	rand.Read(key)
	wrapped, err := rsa.EncryptOAEP(sha256.New(), rand.Reader, &s.key.PublicKey, key, nil)
	if err != nil {
		return "", err
	}
	data, err := sealItem(id, kind, fields, key)
	if err != nil {
		return "", err
	}
	err = s.request(s.ctx, "POST", "items", map[string]any{"id": id, "type": kind, "cipher_version": 3, "encrypted_item_key": wrapped, "encrypted_data": data}, nil, "")
	return id, err
}
