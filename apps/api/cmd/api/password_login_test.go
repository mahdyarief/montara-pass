package main

import (
	"database/sql"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gofiber/fiber/v3"
)

// passwordlessFlow checks a server with DISABLE_PASSWORD_LOGIN: the
// password and magic-link routes are gone, and an account made through OIDC,
// which has no password, confirms an account change by a recent sign-in
// instead (handlers.ReverifyAccount).
func passwordlessFlow(t *testing.T, server *fiber.App, db *sql.DB, signIn func(provider, redirectTo, cookie string) redirectSignIn) {
	t.Helper()
	call := func(method, path, cookie, bearer, body string) (int, map[string]any) {
		t.Helper()
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		if body != "" {
			req.Header.Set("Content-Type", "application/json")
		}
		if cookie != "" {
			req.Header.Set("Cookie", cookie)
		}
		if bearer != "" {
			req.Header.Set("Authorization", "Bearer "+bearer)
		}
		resp, err := server.Test(req, fiber.TestConfig{Timeout: 30 * time.Second})
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		var out map[string]any
		_ = json.NewDecoder(resp.Body).Decode(&out)
		return resp.StatusCode, out
	}

	if _, out := call(http.MethodGet, authBasePath+"/sign-in-options", "", "", ""); out["password"] != false {
		t.Fatalf("sign-in options without password login: %v", out)
	}
	for _, path := range []string{"/email-password/sign-in", "/email-password/sign-up", "/email-password/request-password-reset", "/magic-link/sign-in"} {
		if status, _ := call(http.MethodPost, authBasePath+path, "", "", `{"email":"a@b.c","password":"password1"}`); status != http.StatusNotFound {
			t.Fatalf("%s without password login: %d, want 404", path, status)
		}
	}

	// The account this sign-in just made has no password.
	got := signIn(oidcProvider, "/auth/callback", "")
	if got.session == "" {
		t.Fatalf("oidc sign-in without password login: %+v", got)
	}
	_, tokens := call(http.MethodPost, authBasePath+"/token", got.session, "", "")
	access, _ := tokens["access_token"].(string)
	_, me := call(http.MethodGet, authBasePath+"/me", "", access, "")
	session, _ := me["session"].(map[string]any)
	if access == "" || me["has_password"] != false || session["id"] == nil {
		t.Fatalf("me of an account without a password: %v", me)
	}

	// Signed in just now, it turns TOTP on with no password to give.
	if status, out := call(http.MethodPost, authBasePath+"/totp/enable", "", access, `{}`); status != http.StatusOK || out["totp_uri"] == nil {
		t.Fatalf("totp enable on a fresh sign-in: %d %v", status, out)
	}

	// Signed in longer ago, it is asked to sign in again.
	if _, err := db.Exec(`UPDATE authula.sessions SET created_at = created_at - interval '11 minutes' WHERE id = $1`, session["id"]); err != nil {
		t.Fatal(err)
	}
	if status, out := call(http.MethodPost, authBasePath+"/totp/enable", "", access, `{}`); status != http.StatusForbidden || !strings.Contains(out["message"].(string), "sign in again") {
		t.Fatalf("totp enable on an old sign-in: %d %v", status, out)
	}
	if status, out := call(http.MethodPost, "/api/v1/passkeys/register/begin", "", access, `{}`); status != http.StatusForbidden || !strings.Contains(out["message"].(string), "sign in again") {
		t.Fatalf("passkey register on an old sign-in: %d %v", status, out)
	}
	if status, out := call(http.MethodPost, authBasePath+"/totp/enable", "", access, `{"password":"anything"}`); status != http.StatusForbidden || !strings.Contains(out["message"].(string), "sign in again") {
		t.Fatalf("totp enable on an old sign-in with a password typed: %d %v", status, out)
	}
}

// passwordHolderWithoutPasswordLogin checks that an account made with a
// password, signed in with OIDC while password login is off, confirms by a
// recent sign-in too: nobody could reset a password it forgot.
func passwordHolderWithoutPasswordLogin(t *testing.T, server *fiber.App, session string) {
	t.Helper()
	send := func(method, path, cookie, bearer, body string) (int, map[string]any) {
		t.Helper()
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		if body != "" {
			req.Header.Set("Content-Type", "application/json")
		}
		if cookie != "" {
			req.Header.Set("Cookie", cookie)
		}
		if bearer != "" {
			req.Header.Set("Authorization", "Bearer "+bearer)
		}
		resp, err := server.Test(req, fiber.TestConfig{Timeout: 30 * time.Second})
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		var out map[string]any
		_ = json.NewDecoder(resp.Body).Decode(&out)
		return resp.StatusCode, out
	}
	_, tokens := send(http.MethodPost, authBasePath+"/token", session, "", "")
	access, _ := tokens["access_token"].(string)
	if _, me := send(http.MethodGet, authBasePath+"/me", "", access, ""); access == "" || me["has_password"] != false {
		t.Fatalf("me of a password holder without password login: %v", me)
	}
	if status, out := send(http.MethodPost, authBasePath+"/totp/enable", "", access, `{}`); status != http.StatusOK || out["totp_uri"] == nil {
		t.Fatalf("totp enable for a password holder on a fresh sign-in: %d %v", status, out)
	}
}
