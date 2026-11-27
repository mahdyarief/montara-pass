package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	authulamodels "github.com/Authula/authula/models"
	"github.com/gofiber/fiber/v3"

	"montara-pass/api/internal/lib/apperr"
	"montara-pass/api/internal/middlewares"
)

func TestAddTokensToResponse(t *testing.T) {
	reqCtx := &authulamodels.RequestContext{
		Values:       map[string]any{"access_token": "a", "refresh_token": "r"},
		ResponseBody: []byte(`{"user":{"id":"u1"}}`),
	}
	if err := addTokensToResponse(reqCtx); err != nil {
		t.Fatal(err)
	}

	var got struct {
		User         map[string]string `json:"user"`
		AccessToken  string            `json:"access_token"`
		RefreshToken string            `json:"refresh_token"`
		ExpiresAt    time.Time         `json:"expires_at"`
		ExpiresIn    int64             `json:"expires_in"`
	}
	if err := json.Unmarshal(reqCtx.ResponseBody, &got); err != nil {
		t.Fatal(err)
	}
	if wait := time.Until(got.ExpiresAt); got.User["id"] != "u1" || got.AccessToken != "a" || got.RefreshToken != "r" ||
		wait < accessTokenTTL-2*time.Second || wait > accessTokenTTL || got.ExpiresIn != 900 {
		t.Errorf("unexpected body: %s", reqCtx.ResponseBody)
	}

	// No token minted, or a redirect with no JSON body: left untouched.
	for _, rc := range []*authulamodels.RequestContext{
		{Values: map[string]any{}, ResponseBody: []byte(`{"a":1}`)},
		{Values: map[string]any{"access_token": "a"}},
	} {
		before := string(rc.ResponseBody)
		if err := addTokensToResponse(rc); err != nil || string(rc.ResponseBody) != before {
			t.Errorf("body changed to %q (err %v)", rc.ResponseBody, err)
		}
	}
}

// SEC-01: unverified email-password sign-in must delete the created session,
// clear auth context keys, return 403, and stop further hooks.
func TestRefuseUnverifiedSignIn(t *testing.T) {
	newReqCtx := func(userID, sessionID string) *authulamodels.RequestContext {
		return &authulamodels.RequestContext{
			Request: httptest.NewRequest(http.MethodPost, authBasePath+"/email-password/sign-in", nil),
			Method:  http.MethodPost,
			Path:    authBasePath + "/email-password/sign-in",
			Actor:   &authulamodels.Actor{ID: userID, Type: authulamodels.ActorUser},
			Values: map[string]any{
				authulamodels.ContextAuthSuccess.String():                  true,
				authulamodels.ContextSessionID.String():                    sessionID,
				authulamodels.ContextSessionToken.String():                 "raw-token",
				authulamodels.ContextAuthIdempotentSkipTokensMint.String(): true,
			},
		}
	}

	t.Run("unverified user is refused and session deleted", func(t *testing.T) {
		var deletedSession string
		h := refuseUnverifiedSignInWith(
			func(context.Context, string) (*authulamodels.User, error) {
				return &authulamodels.User{ID: "u1", EmailVerified: false}, nil
			},
			func(_ context.Context, sid string) error {
				deletedSession = sid
				return nil
			},
		)
		rc := newReqCtx("u1", "s1")
		if err := h(rc); err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if deletedSession != "s1" {
			t.Fatalf("deleted session = %q, want s1", deletedSession)
		}
		if !rc.Handled || rc.ResponseStatus != http.StatusForbidden {
			t.Fatalf("handled=%v status=%d, want true / 403", rc.Handled, rc.ResponseStatus)
		}
		if !strings.Contains(string(rc.ResponseBody), "email address must be verified before signing in") {
			t.Fatalf("unexpected body: %s", rc.ResponseBody)
		}
		for _, k := range []authulamodels.ContextKey{
			authulamodels.ContextAuthSuccess,
			authulamodels.ContextSessionID,
			authulamodels.ContextSessionToken,
			authulamodels.ContextAuthIdempotentSkipTokensMint,
		} {
			if _, ok := rc.Values[k.String()]; ok {
				t.Errorf("context key %s was not cleared", k)
			}
		}
	})

	t.Run("verified user passes through untouched", func(t *testing.T) {
		deleted := false
		h := refuseUnverifiedSignInWith(
			func(context.Context, string) (*authulamodels.User, error) {
				return &authulamodels.User{ID: "u1", EmailVerified: true}, nil
			},
			func(context.Context, string) error {
				deleted = true
				return nil
			},
		)
		rc := newReqCtx("u1", "s1")
		if err := h(rc); err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if deleted || rc.Handled || rc.Values[authulamodels.ContextAuthSuccess.String()] != true {
			t.Fatalf("verified user was modified: deleted=%v handled=%v values=%v", deleted, rc.Handled, rc.Values)
		}
	})

	t.Run("lookup error fails closed", func(t *testing.T) {
		var deletedSession string
		h := refuseUnverifiedSignInWith(
			func(context.Context, string) (*authulamodels.User, error) {
				return nil, errors.New("db down")
			},
			func(_ context.Context, sid string) error {
				deletedSession = sid
				return nil
			},
		)
		rc := newReqCtx("u1", "s1")
		if err := h(rc); err == nil {
			t.Fatal("expected error, got nil")
		}
		if deletedSession != "s1" || !rc.Handled || rc.Values[authulamodels.ContextAuthSuccess.String()] != nil {
			t.Fatalf("did not fail closed: deleted=%q handled=%v values=%v", deletedSession, rc.Handled, rc.Values)
		}
	})
}

// SEC-01: requirePassword must refuse unverified sessions before reaching
// /totp/enable, /totp/disable, or /email-password/request-email-change.
func TestRequireVerifiedEmail(t *testing.T) {
	err := requireVerifiedEmail(context.Background(), func(context.Context, string) (*authulamodels.User, error) {
		return &authulamodels.User{ID: "u1", EmailVerified: false}, nil
	}, "u1")
	if status, _ := apperr.From(err); status != http.StatusForbidden {
		t.Fatalf("unverified user: status=%d err=%v, want 403", status, err)
	}

	err = requireVerifiedEmail(context.Background(), func(context.Context, string) (*authulamodels.User, error) {
		return nil, nil
	}, "u1")
	if status, _ := apperr.From(err); status != http.StatusUnauthorized {
		t.Fatalf("missing user: status=%d err=%v, want 401", status, err)
	}

	err = requireVerifiedEmail(context.Background(), func(context.Context, string) (*authulamodels.User, error) {
		return &authulamodels.User{ID: "u1", EmailVerified: true}, nil
	}, "u1")
	if err != nil {
		t.Fatalf("verified user: unexpected err %v", err)
	}
}

// SEC-01: OAuth2/OIDC linking onto a pre-existing unverified row must scrub
// prior sessions/password/TOTP without disturbing returning verified users or
// newly created OAuth2 accounts.
func TestScrubUnverifiedOAuth2(t *testing.T) {
	newReqCtx := func(userID, sessionID string) *authulamodels.RequestContext {
		return &authulamodels.RequestContext{
			Request:     httptest.NewRequest(http.MethodGet, authBasePath+"/oauth2/callback/oidc", nil),
			Method:      http.MethodGet,
			Path:        authBasePath + "/oauth2/callback/oidc",
			Actor:       &authulamodels.Actor{ID: userID, Type: authulamodels.ActorUser},
			RedirectURL: "/auth/callback",
			Values: map[string]any{
				authulamodels.ContextAuthSuccess.String(): true,
				authulamodels.ContextSessionID.String():   sessionID,
			},
		}
	}

	t.Run("pre-existing unverified account is scrubbed and verified on link", func(t *testing.T) {
		var scrubbedUser, keptSession, verifiedUser string
		h := scrubUnverifiedOAuth2With(
			func(string) bool { return false },
			func(string) bool { return false },
			func(string) bool { return true },
			func(context.Context, string) (bool, error) { return true, nil },
			func(context.Context, string) (*authulamodels.User, error) {
				return &authulamodels.User{ID: "u1", EmailVerified: false}, nil
			},
			func(_ context.Context, uid, keep string) (bool, error) {
				scrubbedUser, keptSession = uid, keep
				return true, nil
			},
			func(_ context.Context, uid string) error {
				verifiedUser = uid
				return nil
			},
			func(context.Context, string) error { return nil },
		)
		rc := newReqCtx("u1", "s-new")
		if err := h(rc); err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if scrubbedUser != "u1" || keptSession != "s-new" || verifiedUser != "u1" || rc.Handled {
			t.Fatalf("got scrubbed=%q kept=%q verified=%q handled=%v", scrubbedUser, keptSession, verifiedUser, rc.Handled)
		}
	})

	// SEC-24: a squatted email/magic_link account created within createdTTL
	// (still present in createdUsers) must still be scrubbed, cleared from
	// createdUsers, and marked verified on OAuth2/OIDC claim.
	t.Run("recently squatted unverified account within createdTTL is scrubbed and cleared", func(t *testing.T) {
		created := newCreatedUsers()
		_ = created.mark(&authulamodels.User{ID: "u-squat"})
		var scrubbedUser, verifiedUser string
		h := scrubUnverifiedOAuth2With(
			created.has,
			created.take,
			func(string) bool { return true },
			func(context.Context, string) (bool, error) { return true, nil },
			func(context.Context, string) (*authulamodels.User, error) {
				return &authulamodels.User{ID: "u-squat", EmailVerified: false}, nil
			},
			func(_ context.Context, uid, _ string) (bool, error) {
				scrubbedUser = uid
				return true, nil
			},
			func(_ context.Context, uid string) error {
				verifiedUser = uid
				return nil
			},
			func(context.Context, string) error { return nil },
		)
		rc := newReqCtx("u-squat", "s-new")
		if err := h(rc); err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if scrubbedUser != "u-squat" || verifiedUser != "u-squat" || rc.Handled {
			t.Fatalf("got scrubbed=%q verified=%q handled=%v", scrubbedUser, verifiedUser, rc.Handled)
		}
		if created.has("u-squat") {
			t.Fatal("createdUsers marker was not cleared after scrubbing squatted account")
		}
	})

	t.Run("legitimate returning verified user is untouched", func(t *testing.T) {
		scrubbed := false
		h := scrubUnverifiedOAuth2With(
			func(string) bool { return false },
			func(string) bool { return false },
			func(string) bool { return false },
			func(context.Context, string) (bool, error) { return false, nil },
			func(context.Context, string) (*authulamodels.User, error) {
				return &authulamodels.User{ID: "u1", EmailVerified: true}, nil
			},
			func(context.Context, string, string) (bool, error) { scrubbed = true; return false, nil },
			func(context.Context, string) error { t.Fatal("must not re-verify"); return nil },
			func(context.Context, string) error { return nil },
		)
		if err := h(newReqCtx("u1", "s-new")); err != nil || scrubbed {
			t.Fatalf("verified user was touched: scrubbed=%v err=%v", scrubbed, err)
		}
	})

	t.Run("newly created unverified OIDC user is untouched so adminGate rejects it", func(t *testing.T) {
		created := newCreatedUsers()
		_ = created.mark(&authulamodels.User{ID: "u-new"})
		scrubbed := false
		h := scrubUnverifiedOAuth2With(
			created.has,
			created.take,
			func(string) bool { return true },
			func(context.Context, string) (bool, error) { return false, nil },
			func(context.Context, string) (*authulamodels.User, error) {
				return &authulamodels.User{ID: "u-new", EmailVerified: false}, nil
			},
			func(context.Context, string, string) (bool, error) { scrubbed = true; return false, nil },
			func(context.Context, string) error { t.Fatal("must not verify new unverified user"); return nil },
			func(context.Context, string) error { return nil },
		)
		if err := h(newReqCtx("u-new", "s-new")); err != nil || scrubbed {
			t.Fatalf("new user was touched: scrubbed=%v err=%v", scrubbed, err)
		}
		if !created.take("u-new") {
			t.Fatal("createdUsers.has consumed the marker needed by adminGate")
		}
	})

	t.Run("scrub error fails closed and deletes new session", func(t *testing.T) {
		var deletedSession string
		h := scrubUnverifiedOAuth2With(
			func(string) bool { return false },
			func(string) bool { return false },
			func(string) bool { return true },
			func(context.Context, string) (bool, error) { return true, nil },
			func(context.Context, string) (*authulamodels.User, error) {
				return &authulamodels.User{ID: "u1", EmailVerified: false}, nil
			},
			func(context.Context, string, string) (bool, error) { return false, errors.New("boom") },
			func(context.Context, string) error { return nil },
			func(_ context.Context, sid string) error { deletedSession = sid; return nil },
		)
		rc := newReqCtx("u1", "s-new")
		if err := h(rc); err == nil {
			t.Fatal("expected error, got nil")
		}
		if deletedSession != "s-new" || !rc.Handled || rc.Values[authulamodels.ContextAuthSuccess.String()] != nil {
			t.Fatalf("did not fail closed: deleted=%q handled=%v values=%v", deletedSession, rc.Handled, rc.Values)
		}
	})
}

// SEC-01: magic-link verification must scrub pre-existing unverified state
// while leaving returning verified users untouched.
func TestScrubUnverifiedMagicLink(t *testing.T) {
	uid := "u1"
	newReqCtx := func(token string) *authulamodels.RequestContext {
		return &authulamodels.RequestContext{
			Request: httptest.NewRequest(http.MethodGet, authBasePath+"/magic-link/verify?token="+token, nil),
			Method:  http.MethodGet,
			Path:    authBasePath + "/magic-link/verify",
		}
	}

	t.Run("unverified user is scrubbed", func(t *testing.T) {
		var scrubbed string
		h := scrubUnverifiedMagicLinkWith(
			func(context.Context, string) (*authulamodels.Verification, error) {
				return &authulamodels.Verification{UserID: &uid, Type: authulamodels.TypeMagicLinkSignInRequest}, nil
			},
			func(context.Context, string) (*authulamodels.User, error) {
				return &authulamodels.User{ID: uid, EmailVerified: false}, nil
			},
			func(_ context.Context, id string) error { scrubbed = id; return nil },
		)
		rc := newReqCtx("tok")
		if err := h(rc); err != nil || scrubbed != uid || rc.Handled {
			t.Fatalf("scrubbed=%q handled=%v err=%v", scrubbed, rc.Handled, err)
		}
	})

	t.Run("verified user is untouched", func(t *testing.T) {
		scrubbed := false
		h := scrubUnverifiedMagicLinkWith(
			func(context.Context, string) (*authulamodels.Verification, error) {
				return &authulamodels.Verification{UserID: &uid, Type: authulamodels.TypeMagicLinkSignInRequest}, nil
			},
			func(context.Context, string) (*authulamodels.User, error) {
				return &authulamodels.User{ID: uid, EmailVerified: true}, nil
			},
			func(context.Context, string) error { scrubbed = true; return nil },
		)
		if err := h(newReqCtx("tok")); err != nil || scrubbed {
			t.Fatalf("verified user was scrubbed: scrubbed=%v err=%v", scrubbed, err)
		}
	})
}

// SEC-04: trust_device must be stripped (case-insensitively) from TOTP
// verification bodies so totp_trusted cookies can never be minted.
func TestStripTOTPTrustDevice(t *testing.T) {
	cases := []struct {
		name  string
		in    string
		check func(t *testing.T, out string)
	}{
		{
			name: "strips lowercase trust_device",
			in:   `{"code":"123456","trust_device":true}`,
			check: func(t *testing.T, out string) {
				var m map[string]any
				if err := json.Unmarshal([]byte(out), &m); err != nil {
					t.Fatal(err)
				}
				if m["code"] != "123456" {
					t.Errorf("code = %v, want 123456", m["code"])
				}
				if _, ok := m["trust_device"]; ok {
					t.Errorf("trust_device still present in %s", out)
				}
			},
		},
		{
			name: "strips mixed-case TRUST_DEVICE",
			in:   `{"code":"654321","TRUST_DEVICE":true,"Trust_Device":true}`,
			check: func(t *testing.T, out string) {
				if strings.Contains(strings.ToLower(out), "trust_device") {
					t.Errorf("trust_device variant still present in %s", out)
				}
			},
		},
		{
			name: "keeps normal payload intact",
			in:   `{"code":"111111"}`,
			check: func(t *testing.T, out string) {
				if out != `{"code":"111111"}` {
					t.Errorf("got %s", out)
				}
			},
		},
		{
			name: "leaves invalid json for Authula validation",
			in:   `{not-json`,
			check: func(t *testing.T, out string) {
				if out != `{not-json` {
					t.Errorf("got %s", out)
				}
			},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodPost, authBasePath+"/totp/verify", strings.NewReader(tc.in))
			rc := &authulamodels.RequestContext{Request: req, Method: http.MethodPost, Path: authBasePath + "/totp/verify"}
			if err := stripTOTPTrustDevice(rc); err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			got, err := io.ReadAll(rc.Request.Body)
			if err != nil {
				t.Fatal(err)
			}
			if rc.Request.ContentLength != int64(len(got)) {
				t.Errorf("ContentLength=%d, want %d", rc.Request.ContentLength, len(got))
			}
			tc.check(t, string(got))
		})
	}
}

// SEC-14: /totp/disable must share the per-account 10/hour totp rate-limit
// bucket with /totp/verify* across distinct client IPs.
func TestTOTPRateLimitIncludesDisable(t *testing.T) {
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
	app.Use(authBasePath, middlewares.RateLimitKey("totp", totpRateLimit, totpRateWindow, keyFn, store))
	app.Post(authBasePath+"/totp/verify", func(c fiber.Ctx) error { return c.SendStatus(fiber.StatusUnauthorized) })
	app.Post(authBasePath+"/totp/disable", func(c fiber.Ctx) error { return c.SendStatus(fiber.StatusForbidden) })

	// 5 attempts on /totp/verify + 5 attempts on /totp/disable from different IPs
	// consume the shared 10/hour bucket for u1; the 11th returns 429.
	for i := range 5 {
		req := httptest.NewRequest(http.MethodPost, authBasePath+"/totp/verify", nil)
		req.Header.Set(totpTokenHeader, "pending-u1")
		req.RemoteAddr = "198.51.100." + string(rune('1'+i)) + ":1234"
		res, err := app.Test(req)
		if err != nil || res.StatusCode != http.StatusUnauthorized {
			t.Fatalf("verify %d: status=%v err=%v, want 401", i, res.StatusCode, err)
		}
	}
	for i := range 5 {
		req := httptest.NewRequest(http.MethodPost, authBasePath+"/totp/disable", nil)
		req.Header.Set("X-Test-User", "u1")
		req.RemoteAddr = "203.0.113." + string(rune('1'+i)) + ":1234"
		res, err := app.Test(req)
		if err != nil || res.StatusCode != http.StatusForbidden {
			t.Fatalf("disable %d: status=%v err=%v, want 403", i, res.StatusCode, err)
		}
	}

	req := httptest.NewRequest(http.MethodPost, authBasePath+"/totp/disable", nil)
	req.Header.Set("X-Test-User", "u1")
	req.RemoteAddr = "192.0.2.99:1234"
	res, err := app.Test(req)
	if err != nil || res.StatusCode != http.StatusTooManyRequests {
		t.Fatalf("11th attempt on /totp/disable: status=%v err=%v, want 429", res.StatusCode, err)
	}

	// Another account is unaffected.
	other := httptest.NewRequest(http.MethodPost, authBasePath+"/totp/disable", nil)
	other.Header.Set("X-Test-User", "u2")
	res, err = app.Test(other)
	if err != nil || res.StatusCode != http.StatusForbidden {
		t.Fatalf("other user /totp/disable: status=%v err=%v, want 403", res.StatusCode, err)
	}
}
