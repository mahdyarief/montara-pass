package main

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
)

// Never persist the window request. It also carries the two passwords and OTP.
type loginDefaults struct {
	API   string `json:"api"`
	App   string `json:"app"`
	Email string `json:"email"`
}

func (d *headless) rememberLogin(q windowRequest) error {
	if d.path == "" {
		return nil
	}
	path := filepath.Join(filepath.Dir(d.path), "login.json")
	if q.Op == "logout" || q.Op == "forget-device" {
		if err := os.Remove(path); !os.IsNotExist(err) {
			return err
		}
		return nil
	}
	trim := func(s string) string { return strings.TrimRight(strings.TrimSpace(s), "/") }
	prefs := loginDefaults{trim(q.API), trim(q.App), strings.TrimSpace(q.Email)}
	data, err := json.Marshal(prefs)
	if err != nil {
		return err
	}
	return setupWrite(path, bytes.NewReader(data), 0600)
}

func (d *headless) loginDefaults() loginDefaults {
	if d.path != "" {
		var prefs loginDefaults
		data, err := os.ReadFile(filepath.Join(filepath.Dir(d.path), "login.json"))
		if err == nil && len(data) <= 8192 && json.Unmarshal(data, &prefs) == nil && serverURL(prefs.API) && (prefs.App == "" || serverURL(prefs.App)) {
			return prefs
		}
	}
	return loginDefaults{}
}
