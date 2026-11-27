package main

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	authulamodels "github.com/Authula/authula/models"
	totpconstants "github.com/Authula/authula/plugins/totp/constants"
	"github.com/gofiber/fiber/v3"

	"montara-pass/api/internal/middlewares"
)

// SEC-22: conflicting X-TOTP-Token and authula.totp_pending cookie (including
// empty cookie + header) must return 400 and never bypass the per-account TOTP
// rate limiter; case/trailing-slash path variants must still count.
func TestTOTPRateLimitConflictAndPathNormalization(t *testing.T) {
	t.Run("totpTokenToCookie rejects conflicting or empty cookie with header", func(t *testing.T) {
		for _, tc := range []struct {
			name        string
			cookie      string
			header      string
			want400     bool
			wantCookies int
			wantVal     string
		}{
			{"header only adds cookie", "", "tok-1", false, 1, "tok-1"},
			{"cookie only untouched", totpconstants.CookieTOTPPending + "=tok-1", "", false, 1, "tok-1"},
			{"matching cookie and header does not duplicate", totpconstants.CookieTOTPPending + "=tok-1", "tok-1", false, 1, "tok-1"},
			{"differing cookie and header rejected 400", totpconstants.CookieTOTPPending + "=real", "bogus", true, 1, "real"},
			{"empty cookie and non-empty header rejected 400", totpconstants.CookieTOTPPending + "=", "tok-1", true, 1, ""},
			{"duplicate differing cookies rejected 400", totpconstants.CookieTOTPPending + "=a; " + totpconstants.CookieTOTPPending + "=b", "", true, 2, "a"},
		} {
			t.Run(tc.name, func(t *testing.T) {
				req := httptest.NewRequest(http.MethodPost, authBasePath+"/totp/verify", nil)
				if tc.cookie != "" {
					req.Header.Set("Cookie", tc.cookie)
				}
				if tc.header != "" {
					req.Header.Set(totpTokenHeader, tc.header)
				}
				rc := &authulamodels.RequestContext{Request: req, Method: http.MethodPost, Path: authBasePath + "/totp/verify"}
				if err := totpTokenToCookie(rc); err != nil {
					t.Fatalf("unexpected error: %v", err)
				}
				if tc.want400 {
					if !rc.Handled || rc.ResponseStatus != http.StatusBadRequest {
						t.Fatalf("handled=%v status=%d, want true / 400", rc.Handled, rc.ResponseStatus)
					}
					return
				}
				if rc.Handled {
					t.Fatalf("unexpectedly handled: status=%d", rc.ResponseStatus)
				}
				got := req.CookiesNamed(totpconstants.CookieTOTPPending)
				if len(got) != tc.wantCookies || got[0].Value != tc.wantVal {
					t.Fatalf("cookies=%v, want %d with %q", got, tc.wantCookies, tc.wantVal)
				}
			})
		}
	})

	t.Run("middleware rejects conflicting cookie+header with 400 and enforces limit on normalized paths", func(t *testing.T) {
		store := middlewares.NewStore(nil)
		keyFn := totpRateLimitKey(
			func(c fiber.Ctx) string { return c.Get("X-Test-User") },
			func(_ context.Context, tok string) string {
				if tok == "pending-u1" {
					return "u1"
				}
				return ""
			},
		)
		app := fiber.New(fiber.Config{ErrorHandler: middlewares.ErrorHandler(nil)})
		app.Use(authBasePath, rejectConflictingTOTPToken(), middlewares.RateLimitKey("totp", 2, totpRateWindow, keyFn, store))
		app.Post(authBasePath+"/totp/verify", func(c fiber.Ctx) error { return c.SendStatus(fiber.StatusUnauthorized) })

		// Conflicting cookie + bogus header must return 400.
		conflictReq := httptest.NewRequest(http.MethodPost, authBasePath+"/totp/verify", nil)
		conflictReq.Header.Set("Cookie", totpconstants.CookieTOTPPending+"=pending-u1")
		conflictReq.Header.Set(totpTokenHeader, "bogus")
		res, err := app.Test(conflictReq)
		if err != nil || res.StatusCode != http.StatusBadRequest {
			t.Fatalf("conflicting token: status=%v err=%v, want 400", res.StatusCode, err)
		}

		// Empty cookie + non-empty header must return 400.
		emptyCookieReq := httptest.NewRequest(http.MethodPost, authBasePath+"/totp/verify", nil)
		emptyCookieReq.Header.Set("Cookie", totpconstants.CookieTOTPPending+"=")
		emptyCookieReq.Header.Set(totpTokenHeader, "pending-u1")
		res, err = app.Test(emptyCookieReq)
		if err != nil || res.StatusCode != http.StatusBadRequest {
			t.Fatalf("empty cookie + header: status=%v err=%v, want 400", res.StatusCode, err)
		}

		// Mixed-case & multi-slash paths still hit the same per-account bucket.
		for _, path := range []string{authBasePath + "/totp/verify", authBasePath + "/TOTP/Verify//"} {
			req := httptest.NewRequest(http.MethodPost, path, nil)
			req.Header.Set("Cookie", totpconstants.CookieTOTPPending+"=pending-u1")
			res, err = app.Test(req)
			if err != nil || res.StatusCode != http.StatusUnauthorized {
				t.Fatalf("path %s: status=%v err=%v, want 401", path, res.StatusCode, err)
			}
		}
		// 3rd attempt (limit=2) returns 429.
		req := httptest.NewRequest(http.MethodPost, authBasePath+"/totp/verify/", nil)
		req.Header.Set("Cookie", totpconstants.CookieTOTPPending+"=pending-u1")
		res, err = app.Test(req)
		if err != nil || res.StatusCode != http.StatusTooManyRequests {
			t.Fatalf("3rd attempt: status=%v err=%v, want 429", res.StatusCode, err)
		}
	})
}
