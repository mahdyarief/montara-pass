package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	totpconstants "github.com/Authula/authula/plugins/totp/constants"
	totprepository "github.com/Authula/authula/plugins/totp/repository"
	totpservices "github.com/Authula/authula/plugins/totp/services"
	"github.com/gofiber/fiber/v3"

	"montara-pass/api/internal/app"
	"montara-pass/api/internal/config"
	"montara-pass/api/internal/lib/constant"
)

// fakeOIDC is an OIDC provider whose userinfo answers whatever the test sets.
type fakeOIDC struct {
	srv  *httptest.Server
	info map[string]any
}

func newFakeOIDC(t *testing.T) *fakeOIDC {
	f := &fakeOIDC{}
	f.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/.well-known/openid-configuration":
			_ = json.NewEncoder(w).Encode(map[string]string{
				"issuer":                 f.srv.URL,
				"authorization_endpoint": f.srv.URL + "/authorize",
				"token_endpoint":         f.srv.URL + "/token",
				"userinfo_endpoint":      f.srv.URL + "/userinfo",
			})
		case "/token":
			_, _ = w.Write([]byte(`{"access_token":"at","token_type":"Bearer","expires_in":3600}`))
		case "/userinfo":
			_ = json.NewEncoder(w).Encode(f.info)
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(f.srv.Close)
	return f
}

// redirectSignIn is what one authorize + callback round trip left behind.
type redirectSignIn struct {
	location string
	session  string // the session cookie pair, "" for none
	pending  string // the TOTP pending cookie pair, "" for none
}

// oidcFlow drives the real Authula OIDC flow against a fake provider, with a
// server of its own on base's database:
//   - a first sign-in with a verified email makes the account and a session,
//     which POST /token trades for tokens;
//   - with TOTP on, the callback still redirects, to ?totp=1, with the
//     pending cookie and no session; the cookie alone answers the TOTP step,
//     and the passkey step answers 404 for an account without passkeys;
//   - a sign-in over another user's session cookie makes its own account
//     instead of linking to that user;
//   - the admin panel's provider comes back on its own origin;
//   - the browser extension's identity window gets its result in the
//     redirect's fragment (extensionFlow).
func oidcFlow(t *testing.T, base *app.Application) {
	provider := newFakeOIDC(t)
	// build makes a server on base's database with OIDC configured as tera
	// does by default (auto-provision on, verified email required), changed by mod.
	build := func(mod func(*config.Config)) (*fiber.App, config.Config) {
		t.Helper()
		cfg := base.Config
		cfg.Auth.AdminBaseURL = "http://localhost:3000"
		cfg.App.CORSAllowedOrigins = "http://localhost:3000,http://localhost:3001"
		cfg.Auth.ExtensionIDs = testExtensionID
		cfg.Auth.OIDC = config.ConfigOIDC{
			Issuer: provider.srv.URL, ClientID: "montara", ClientSecret: "secret", Name: "Pocket ID",
			AutoProvision: true, RequireEmailVerified: true,
		}
		if mod != nil {
			mod(&cfg)
		}
		resolveOIDC(&cfg, base.Logger)
		if cfg.Auth.OIDC.AuthURL == "" {
			t.Fatal("oidc discovery did not resolve")
		}
		auth := newAuth(cfg, mirrorUser(&base.Repositories.User), nil, recordSignIn(&base.Repositories.Activity), &base.Repositories.User, base.Logger)
		t.Cleanup(func() { auth.ClosePlugins(); auth.CloseSystems() })
		application := *base
		application.Config = cfg
		application.Auth = auth
		registerPasskeyRoutes(auth, &application)
		server, err := newServer(&application)
		if err != nil {
			t.Fatal(err)
		}
		return server, cfg
	}
	server, cfg := build(nil)
	auth := base.Auth

	send := func(method, path, cookie string, headers ...string) *http.Response {
		t.Helper()
		req := httptest.NewRequest(method, path, nil)
		if cookie != "" {
			req.Header.Set("Cookie", cookie)
		}
		for i := 0; i+1 < len(headers); i += 2 {
			req.Header.Set(headers[i], headers[i+1])
		}
		resp, err := server.Test(req, fiber.TestConfig{Timeout: 30 * time.Second})
		if err != nil {
			t.Fatal(err)
		}
		return resp
	}
	signIn := func(provider, redirectTo, cookie string) redirectSignIn {
		t.Helper()
		resp := send(http.MethodGet, authBasePath+"/oauth2/authorize/"+provider+"?redirect_to="+url.QueryEscape(redirectTo), cookie)
		raw, _ := io.ReadAll(resp.Body)
		resp.Body.Close()
		var authz struct {
			AuthURL string `json:"auth_url"`
		}
		if err := json.Unmarshal(raw, &authz); err != nil || authz.AuthURL == "" {
			t.Fatalf("authorize %s: %d %s", provider, resp.StatusCode, raw)
		}
		u, _ := url.Parse(authz.AuthURL)
		if got := u.Query().Get("redirect_uri"); provider == oidcAdminProvider && got != oauth2Callback(cfg.Auth.AdminBaseURL, oidcAdminProvider) {
			t.Fatalf("admin redirect_uri = %q", got)
		}
		cookies := []string{}
		if cookie != "" {
			cookies = append(cookies, cookie)
		}
		for _, c := range resp.Cookies() {
			cookies = append(cookies, c.Name+"="+c.Value)
		}

		resp = send(http.MethodGet, authBasePath+"/oauth2/callback/"+provider+"?code=c&state="+url.QueryEscape(u.Query().Get("state")), strings.Join(cookies, "; "))
		raw, _ = io.ReadAll(resp.Body)
		resp.Body.Close()
		if resp.StatusCode != http.StatusFound {
			t.Fatalf("callback %s: %d %s, want 302", provider, resp.StatusCode, raw)
		}
		out := redirectSignIn{location: resp.Header.Get("Location")}
		for _, c := range resp.Cookies() {
			if c.Value == "" || c.MaxAge < 0 {
				continue
			}
			switch c.Name {
			case config.SessionCookieName:
				out.session = c.Name + "=" + c.Value
			case totpconstants.CookieTOTPPending:
				out.pending = c.Name + "=" + c.Value
			}
		}
		return out
	}
	jsonOf := func(resp *http.Response) map[string]any {
		t.Helper()
		defer resp.Body.Close()
		var out map[string]any
		_ = json.NewDecoder(resp.Body).Decode(&out)
		return out
	}
	userID := func(email string) string {
		t.Helper()
		var id string
		if err := base.DB.QueryRow(`SELECT id FROM authula.users WHERE email = $1`, email).Scan(&id); err != nil {
			t.Fatalf("user %s: %v", email, err)
		}
		return id
	}

	// The buttons the apps show.
	options := jsonOf(send(http.MethodGet, authBasePath+"/sign-in-options", ""))
	if oidc, _ := options["oidc"].(map[string]any); options["google"] != false || oidc["name"] != "Pocket ID" || options["admin_oidc"] != true {
		t.Fatalf("sign-in options: %v", options)
	}

	// A first sign-in makes the account; its session becomes tokens.
	const email = "oidc-user@example.com"
	provider.info = map[string]any{"sub": "sub-1", "email": email, "email_verified": true, "name": "OIDC User"}
	// Relative: each app's callback lands on its own origin, so the path is all it names.
	const webCallback = "/auth/callback"
	first := signIn(oidcProvider, webCallback, "")
	if first.location != webCallback || first.session == "" || first.pending != "" {
		t.Fatalf("first sign-in: %+v", first)
	}

	// Absolute is how the apps call it: redirect_to names their own origin —
	// trusted via CORS_ALLOWED_ORIGINS — and the callback lands there verbatim.
	const absCallback = "http://localhost:3000/auth/callback"
	if abs := signIn(oidcProvider, absCallback, ""); abs.location != absCallback || abs.session == "" {
		t.Fatalf("absolute redirect_to sign-in: %+v", abs)
	}
	if out := jsonOf(send(http.MethodPost, authBasePath+"/token", first.session)); out["access_token"] == nil {
		t.Fatalf("token for the oidc session: %v", out)
	}

	// The extension signs in through the browser's identity window.
	extensionFlow(t, server, oidcProvider, nil)

	// With TOTP on, the callback stops at the second step and stays a redirect.
	ctx := context.Background()
	totp := totprepository.NewTOTPRepository(auth.DB())
	codes := totpservices.NewTOTPService(6, 30)
	secret, err := codes.GenerateSecret()
	if err != nil {
		t.Fatal(err)
	}
	encrypted, err := auth.CoreServices().TokenService.Encrypt(secret)
	if err != nil {
		t.Fatal(err)
	}
	id := userID(email)
	if _, err := totp.Create(ctx, id, encrypted, "[]"); err != nil {
		t.Fatal(err)
	}
	if err := totp.SetEnabled(ctx, id, true); err != nil {
		t.Fatal(err)
	}
	stopped := signIn(oidcProvider, webCallback, "")
	if stopped.location != webCallback+"?totp=1" || stopped.session != "" || stopped.pending == "" {
		t.Fatalf("sign-in with totp: %+v", stopped)
	}

	// No passkey on the account: the passkey step says so. Without a pending
	// sign-in there is nothing to answer.
	if resp := send(http.MethodPost, authBasePath+passkeySecondFactorPath+"/options", stopped.pending); resp.StatusCode != http.StatusNotFound {
		t.Fatalf("passkey options without passkeys: %d, want 404", resp.StatusCode)
	}
	if resp := send(http.MethodPost, authBasePath+passkeySecondFactorPath+"/options", ""); resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("passkey options without a pending sign-in: %d, want 401", resp.StatusCode)
	}

	// The pending cookie alone answers the TOTP step: a redirect sign-in has no token to send.
	code, err := codes.GenerateCode(secret, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest(http.MethodPost, authBasePath+"/totp/verify", strings.NewReader(`{"code":"`+code+`"}`))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Cookie", stopped.pending)
	resp, err := server.Test(req, fiber.TestConfig{Timeout: 30 * time.Second})
	if err != nil {
		t.Fatal(err)
	}
	if out := jsonOf(resp); resp.StatusCode != http.StatusOK || out["access_token"] == nil {
		t.Fatalf("totp verify with the cookie: %d %v", resp.StatusCode, out)
	}

	extensionFlow(t, server, oidcProvider, func() string {
		code, err := codes.GenerateCode(secret, time.Now())
		if err != nil {
			t.Fatal(err)
		}
		return code
	})

	// Another person signing in over this browser's session gets their own account.
	const other = "oidc-other@example.com"
	provider.info = map[string]any{"sub": "sub-2", "email": other, "email_verified": true, "name": "Other"}
	if got := signIn(oidcProvider, webCallback, first.session); got.session == "" {
		t.Fatalf("sign-in over a session: %+v", got)
	}
	var linkedTo string
	if err := base.DB.QueryRow(`SELECT user_id FROM authula.accounts WHERE provider_id = $1 AND account_id = $2`, oidcProvider, "sub-2").Scan(&linkedTo); err != nil && err != sql.ErrNoRows {
		t.Fatal(err)
	}
	if linkedTo != userID(other) {
		t.Fatalf("sub-2 is linked to %s, want its own account %s", linkedTo, userID(other))
	}

	// A refusal at the provider comes back to the app's callback page, not a page of JSON.
	resp = send(http.MethodGet, authBasePath+"/oauth2/callback/"+oidcProvider+"?error=access_denied&state=x", "")
	refused, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	if loc := resp.Header.Get("Location"); resp.StatusCode != http.StatusFound || !strings.HasPrefix(loc, "/auth/callback?error=") {
		t.Fatalf("refused callback: %d %q %s", resp.StatusCode, loc, refused)
	}

	// The admin panel's provider finishes on the admin origin.
	provider.info = map[string]any{"sub": "sub-2", "email": other, "email_verified": true, "name": "Other"}
	if got := signIn(oidcAdminProvider, "/auth/callback", ""); got.location != "/auth/callback" || got.session == "" {
		t.Fatalf("admin sign-in: %+v", got)
	}

	// Signing in to the admin panel through OIDC made that account a super user;
	// the web app's provider did not touch the first one.
	roleOf := func(email string) string {
		t.Helper()
		var role string
		if err := base.DB.QueryRow(`SELECT role FROM public.users WHERE email = $1`, email).Scan(&role); err != nil {
			t.Fatalf("role of %s: %v", email, err)
		}
		return role
	}
	if roleOf(other) != constant.RoleSuperUser || roleOf(email) != constant.RoleUser {
		t.Fatalf("roles after sign-ins: admin-panel %s, web app %s", roleOf(other), roleOf(email))
	}

	// A new email is refused with auto-provision off, and no account is left behind.
	exists := func(email string) bool {
		t.Helper()
		var n int
		if err := base.DB.QueryRow(`SELECT (SELECT count(*) FROM authula.users WHERE email = $1) + (SELECT count(*) FROM public.users WHERE email = $1)`, email).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n > 0
	}
	server, _ = build(func(c *config.Config) { c.Auth.OIDC.AutoProvision = false })
	const newcomer = "oidc-new@example.com"
	provider.info = map[string]any{"sub": "sub-3", "email": newcomer, "email_verified": true, "name": "New"}
	if got := signIn(oidcProvider, webCallback, ""); got.location != webCallback+"?error=no-access" || got.session != "" || exists(newcomer) {
		t.Fatalf("new email with auto-provision off: %+v exists=%v", got, exists(newcomer))
	}
	// An account that exists still signs in.
	provider.info = map[string]any{"sub": "sub-2", "email": other, "email_verified": true, "name": "Other"}
	if got := signIn(oidcProvider, webCallback, ""); got.session == "" {
		t.Fatalf("existing account with auto-provision off: %+v", got)
	}

	// An unverified email gets no account either.
	server, _ = build(nil)
	provider.info = map[string]any{"sub": "sub-4", "email": newcomer, "email_verified": false, "name": "New"}
	if got := signIn(oidcProvider, webCallback, ""); got.location != webCallback+"?error=no-access" || exists(newcomer) {
		t.Fatalf("unverified new email: %+v exists=%v", got, exists(newcomer))
	}

	// SSO only: the password routes answer as if they did not exist.
	server, _ = build(func(c *config.Config) { c.Auth.OIDC.DisablePasswordLogin = true })
	if out := jsonOf(send(http.MethodGet, authBasePath+"/sign-in-options", "")); out["password"] != false {
		t.Fatalf("sign-in options with SSO only: %v", out)
	}
	req = httptest.NewRequest(http.MethodPost, authBasePath+"/email-password/sign-in", strings.NewReader(`{"email":"a@b.c","password":"x"}`))
	req.Header.Set("Content-Type", "application/json")
	if resp, err = server.Test(req, fiber.TestConfig{Timeout: 30 * time.Second}); err != nil || resp.StatusCode != http.StatusNotFound {
		t.Fatalf("password sign-in with SSO only: %v %v", resp.StatusCode, err)
	}

	// DISABLE_PASSWORD_LOGIN: Google, OIDC and passkeys are the ways in.
	server, _ = build(func(c *config.Config) { c.Auth.DisablePasswordLogin = true })
	provider.info = map[string]any{"sub": "sub-5", "email": "oidc-nopass@example.com", "email_verified": true, "name": "No Password"}
	passwordlessFlow(t, server, base.DB, signIn)
	// The integration run's user, made with a password, signs in through OIDC.
	provider.info = map[string]any{"sub": "sub-6", "email": "user@example.com", "email_verified": true, "name": "User"}
	if got := signIn(oidcProvider, "/auth/callback", ""); got.session == "" {
		t.Fatalf("password holder through oidc: %+v", got)
	} else {
		passwordHolderWithoutPasswordLogin(t, server, got.session)
	}
}
