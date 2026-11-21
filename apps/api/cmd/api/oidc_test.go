package main

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	authulamodels "github.com/Authula/authula/models"
	"github.com/google/uuid"

	"montara-pass/api/internal/config"
)

// Discovery takes the endpoints from the issuer's document and refuses a
// document that names another issuer, or lacks an endpoint.
func TestDiscoverOIDC(t *testing.T) {
	var doc string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/.well-known/openid-configuration" {
			http.NotFound(w, r)
			return
		}
		_, _ = w.Write([]byte(doc))
	}))
	defer srv.Close()

	issuer := srv.URL
	doc = `{"issuer":"` + issuer + `/","authorization_endpoint":"` + issuer + `/authorize","token_endpoint":"` + issuer + `/token","userinfo_endpoint":"` + issuer + `/userinfo"}`
	d, err := discoverOIDC(context.Background(), srv.Client(), issuer)
	if err != nil {
		t.Fatal(err)
	}
	if d.AuthorizationEndpoint != issuer+"/authorize" || d.TokenEndpoint != issuer+"/token" || d.UserinfoEndpoint != issuer+"/userinfo" {
		t.Fatalf("endpoints = %+v", d)
	}

	doc = `{"issuer":"https://evil.example.com","authorization_endpoint":"a","token_endpoint":"t","userinfo_endpoint":"u"}`
	if _, err := discoverOIDC(context.Background(), srv.Client(), issuer); err == nil {
		t.Fatal("a document naming another issuer was accepted")
	}

	doc = `{"issuer":"` + issuer + `","authorization_endpoint":"a","token_endpoint":"t"}`
	if _, err := discoverOIDC(context.Background(), srv.Client(), issuer); err == nil {
		t.Fatal("a document without a userinfo endpoint was accepted")
	}
}

// A redirect sign-in that stops at the TOTP step stays a redirect: to the
// app's callback with totp=1, its query kept. Anything else is left alone.
func TestRedirectToTOTPStep(t *testing.T) {
	stopped := func(redirect string) *authulamodels.RequestContext {
		return &authulamodels.RequestContext{
			RedirectURL:    redirect,
			ResponseStatus: http.StatusOK,
			ResponseBody:   []byte(`{"totp_redirect":true}`),
		}
	}

	reqCtx := stopped("https://pass.example.com/auth/callback?next=%2Fvault")
	if err := redirectToTOTPStep(reqCtx); err != nil {
		t.Fatal(err)
	}
	if reqCtx.ResponseStatus != http.StatusFound || reqCtx.RedirectURL != "https://pass.example.com/auth/callback?next=%2Fvault&totp=1" {
		t.Fatalf("got %d %s", reqCtx.ResponseStatus, reqCtx.RedirectURL)
	}

	// Signed in without a second step: the redirect stays as it was.
	done := &authulamodels.RequestContext{RedirectURL: "https://pass.example.com/auth/callback", ResponseStatus: http.StatusFound}
	if err := redirectToTOTPStep(done); err != nil || done.RedirectURL != "https://pass.example.com/auth/callback" {
		t.Fatalf("a finished sign-in was changed: %s", done.RedirectURL)
	}

	// No redirect target (a JSON client): the JSON answer stays.
	plain := stopped("")
	if err := redirectToTOTPStep(plain); err != nil || plain.ResponseStatus != http.StatusOK || plain.RedirectURL != "" {
		t.Fatalf("a JSON sign-in was turned into a redirect: %d %q", plain.ResponseStatus, plain.RedirectURL)
	}
}

// A failed callback goes back to the app's callback page with the reason;
// one that redirects already is left alone.
func TestRedirectFailedCallback(t *testing.T) {
	failed := &authulamodels.RequestContext{ResponseStatus: http.StatusConflict, ResponseBody: []byte(`{"message":"account conflict"}`)}
	if err := redirectFailedCallback(failed); err != nil {
		t.Fatal(err)
	}
	if loc := failed.ResponseHeaders.Get("Location"); failed.ResponseStatus != http.StatusFound || loc != "/auth/callback?error=account+conflict" {
		t.Fatalf("got %d %s", failed.ResponseStatus, loc)
	}

	broken := &authulamodels.RequestContext{ResponseStatus: http.StatusInternalServerError}
	if _ = redirectFailedCallback(broken); broken.ResponseHeaders.Get("Location") != "/auth/callback?error=sign-in+failed" {
		t.Fatalf("no message: %s", broken.ResponseHeaders.Get("Location"))
	}

	ok := &authulamodels.RequestContext{ResponseStatus: http.StatusFound}
	if _ = redirectFailedCallback(ok); ok.ResponseHeaders != nil {
		t.Fatalf("a redirect was changed: %v", ok.ResponseHeaders)
	}
}

func TestIsRedirectCallback(t *testing.T) {
	for path, want := range map[string]bool{
		authBasePath + "/oauth2/callback/google":     true,
		authBasePath + "/oauth2/callback/oidc-admin": true,
		authBasePath + "/oauth2/authorize/google":    false,
		authBasePath + "/email-password/sign-in":     false,
	} {
		if got := isRedirectCallback(&authulamodels.RequestContext{Method: http.MethodGet, Path: path}); got != want {
			t.Errorf("%s: got %v, want %v", path, got, want)
		}
	}
}

func TestAbsoluteHTTPURL(t *testing.T) {
	for s, want := range map[string]bool{
		"https://id.example.com":                true,
		"http://localhost:1411":                 true,
		"https://kc.example.com/realms/montara": true,
		"id.example.com":                        false,
		"ftp://id.example.com":                  false,
		"":                                      false,
	} {
		if got := absoluteHTTPURL(s); got != want {
			t.Errorf("%q: got %v, want %v", s, got, want)
		}
	}
}

func gateCtx(id uuid.UUID) *authulamodels.RequestContext {
	return &authulamodels.RequestContext{
		Request:     httptest.NewRequest(http.MethodGet, authBasePath+"/oauth2/callback/"+oidcAdminProvider, nil),
		Path:        authBasePath + "/oauth2/callback/" + oidcAdminProvider,
		Actor:       &authulamodels.Actor{ID: id.String(), Type: authulamodels.ActorUser},
		Values:      map[string]any{authulamodels.ContextAuthSuccess.String(): true},
		RedirectURL: "/auth/callback",
	}
}

// The gate: a new user is kept only with auto-provision (and a verified
// email when that is required), else deleted and refused before any cookie;
// with promote, a kept or returning user with a verified email (or any, when
// verification is not required) becomes a super user.
func TestOIDCGate(t *testing.T) {
	for _, tc := range []struct {
		name                                   string
		isNew, verified, auto, requireVer, adm bool
		promoted, removed, refused             bool
	}{
		{name: "admin returning verified", verified: true, auto: true, requireVer: true, adm: true, promoted: true},
		{name: "admin returning unverified", verified: false, auto: true, requireVer: true, adm: true},
		{name: "admin returning unverified, not required", verified: false, requireVer: false, adm: true, promoted: true},
		{name: "admin new verified", isNew: true, verified: true, auto: true, requireVer: true, adm: true, promoted: true},
		{name: "admin new unverified", isNew: true, auto: true, requireVer: true, adm: true, removed: true, refused: true},
		{name: "admin new, auto-provision off", isNew: true, verified: true, requireVer: true, adm: true, removed: true, refused: true},
		{name: "web new verified", isNew: true, verified: true, auto: true, requireVer: true},
		{name: "web new, auto-provision off", isNew: true, verified: true, requireVer: true, removed: true, refused: true},
		{name: "web returning", verified: true, auto: true, requireVer: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			id := uuid.New()
			var promoted, removed bool
			g := oidcGate{
				autoProvision:   tc.auto,
				requireVerified: tc.requireVer,
				isNew:           func(string) bool { return tc.isNew },
				user: func(context.Context, string) (*authulamodels.User, error) {
					return &authulamodels.User{ID: id.String(), EmailVerified: tc.verified}, nil
				},
				remove: func(_ context.Context, got uuid.UUID) error { removed = got == id; return nil },
			}
			if tc.adm {
				g.promote = func(context.Context, *authulamodels.User) error { promoted = true; return nil }
			}
			reqCtx := gateCtx(id)
			if err := g.hook(reqCtx); err != nil {
				t.Fatal(err)
			}
			refused := reqCtx.Handled
			if promoted != tc.promoted || removed != tc.removed || refused != tc.refused {
				t.Fatalf("promoted=%v removed=%v refused=%v, want %v %v %v", promoted, removed, refused, tc.promoted, tc.removed, tc.refused)
			}
			if refused {
				if reqCtx.RedirectURL != "/auth/callback?error=no-access" || reqCtx.Values[authulamodels.ContextAuthSuccess.String()] != nil {
					t.Fatalf("refusal left %q %v", reqCtx.RedirectURL, reqCtx.Values)
				}
			}
		})
	}
}

// Any failure inside the OIDC gate must fail closed: refuse the sign-in so
// Authula does not log the error and issue tokens anyway.
func TestOIDCGateFailsClosedOnError(t *testing.T) {
	boom := errors.New("db hiccup")
	id := uuid.New()

	cases := []struct {
		name   string
		reqCtx *authulamodels.RequestContext
		gate   oidcGate
	}{
		{
			name: "invalid actor id",
			reqCtx: func() *authulamodels.RequestContext {
				rc := gateCtx(id)
				rc.Actor.ID = "not-a-uuid"
				return rc
			}(),
			gate: oidcGate{},
		},
		{
			name:   "user lookup error",
			reqCtx: gateCtx(id),
			gate: oidcGate{
				user: func(context.Context, string) (*authulamodels.User, error) { return nil, boom },
			},
		},
		{
			name:   "remove error on rejected new user",
			reqCtx: gateCtx(id),
			gate: oidcGate{
				isNew: func(string) bool { return true },
				user: func(context.Context, string) (*authulamodels.User, error) {
					return &authulamodels.User{ID: id.String(), EmailVerified: true}, nil
				},
				remove: func(context.Context, uuid.UUID) error { return boom },
			},
		},
		{
			name:   "promote error on admin sign-in",
			reqCtx: gateCtx(id),
			gate: oidcGate{
				isNew: func(string) bool { return false },
				user: func(context.Context, string) (*authulamodels.User, error) {
					return &authulamodels.User{ID: id.String(), EmailVerified: true}, nil
				},
				promote: func(context.Context, *authulamodels.User) error { return boom },
			},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if err := tc.gate.hook(tc.reqCtx); err == nil {
				t.Fatal("expected error, got nil")
			}
			if !tc.reqCtx.Handled {
				t.Fatal("gate did not mark request handled on error")
			}
			if tc.reqCtx.RedirectURL != "/auth/callback?error=no-access" {
				t.Fatalf("RedirectURL = %q, want no-access redirect", tc.reqCtx.RedirectURL)
			}
			if tc.reqCtx.Values[authulamodels.ContextAuthSuccess.String()] != nil {
				t.Fatal("auth success flag was not cleared")
			}
		})
	}
}

// Only a successful callback of the named provider matches its gate.
func TestIsOIDCSignIn(t *testing.T) {
	ok := gateCtx(uuid.New())
	if !isOIDCSignIn(oidcAdminProvider)(ok) || isOIDCSignIn(oidcProvider)(ok) {
		t.Fatal("the admin callback matched the wrong provider")
	}
	failed := gateCtx(uuid.New())
	failed.Values = map[string]any{}
	if isOIDCSignIn(oidcAdminProvider)(failed) {
		t.Fatal("a callback without a sign-in matched")
	}
}

func TestPasswordLogin(t *testing.T) {
	var cfg config.Config
	if !cfg.PasswordLogin() {
		t.Fatal("password sign-in off by default")
	}
	cfg.Auth.OIDC.DisablePasswordLogin = true
	if !cfg.PasswordLogin() {
		t.Fatal("password sign-in turned off without OIDC configured")
	}
	cfg.Auth.OIDC.Issuer = "https://id.example.com"
	if cfg.PasswordLogin() {
		t.Fatal("password sign-in still on with OIDC and the switch")
	}
}

func TestHTTPSOrLocal(t *testing.T) {
	for s, want := range map[string]bool{
		"https://admin.example.com":                         true,
		"http://localhost:3000":                             true,
		"http://127.0.0.1:8080/api/v1/auth/oauth2/callback": true,
		"http://admin.example.com":                          false,
		"admin.example.com":                                 false,
	} {
		if got := httpsOrLocal(s); got != want {
			t.Errorf("%q: got %v, want %v", s, got, want)
		}
	}
}
