package main

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	authulamodels "github.com/Authula/authula/models"
	"github.com/google/uuid"

	"montara-pass/api/internal/config"
)

// The Authula provider names of OIDC sign-in: one per app, as each finishes
// the redirect on its own origin (both proxy /api) with the same client.
const (
	oidcProvider      = "oidc"
	oidcAdminProvider = "oidc-admin"
)

// oauth2Callback is a provider's callback URL on an app's public origin; it
// must be registered at the identity provider.
func oauth2Callback(origin, provider string) string {
	return origin + authBasePath + "/oauth2/callback/" + provider
}

// oidcRedirectURL is the web app's callback registered at the provider:
// OIDC_REDIRECT_URL when set (behind a proxy that rewrites the host), else
// derived from this API's public URL.
func oidcRedirectURL(cfg config.Config) string {
	if cfg.Auth.OIDC.RedirectURL != "" {
		return cfg.Auth.OIDC.RedirectURL
	}
	return oauth2Callback(cfg.Auth.BaseURL, oidcProvider)
}

// oidcDiscovery is the part of /.well-known/openid-configuration the
// generic Authula provider needs.
type oidcDiscovery struct {
	Issuer                string `json:"issuer"`
	AuthorizationEndpoint string `json:"authorization_endpoint"`
	TokenEndpoint         string `json:"token_endpoint"`
	UserinfoEndpoint      string `json:"userinfo_endpoint"`
}

// discoverOIDC reads the issuer's discovery document. The document must name
// the same issuer it was fetched from (OIDC Discovery §4.3), so a typo or a
// hijacked host cannot hand out someone else's endpoints.
func discoverOIDC(ctx context.Context, client *http.Client, issuer string) (oidcDiscovery, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, issuer+"/.well-known/openid-configuration", nil)
	if err != nil {
		return oidcDiscovery{}, err
	}
	resp, err := client.Do(req)
	if err != nil {
		return oidcDiscovery{}, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return oidcDiscovery{}, fmt.Errorf("discovery answered %d", resp.StatusCode)
	}
	var d oidcDiscovery
	if err := json.NewDecoder(resp.Body).Decode(&d); err != nil {
		return oidcDiscovery{}, fmt.Errorf("decode discovery: %w", err)
	}
	if strings.TrimSuffix(d.Issuer, "/") != issuer {
		return oidcDiscovery{}, fmt.Errorf("discovery names issuer %q, want %q", d.Issuer, issuer)
	}
	if d.AuthorizationEndpoint == "" || d.TokenEndpoint == "" || d.UserinfoEndpoint == "" {
		return oidcDiscovery{}, fmt.Errorf("discovery lacks the authorization, token or userinfo endpoint")
	}
	return d, nil
}

// resolveOIDC fills the OIDC endpoints from the issuer's discovery document.
// A provider that cannot be reached turns OIDC sign-in off instead of
// failing the boot: the API keeps serving, and the sign-in buttons stay
// hidden until a restart finds the provider again.
// ponytail: discovery runs once at boot; retry in the background if the
// provider is often down when the API starts.
func resolveOIDC(cfg *config.Config, logger *slog.Logger) {
	if !cfg.Auth.OIDC.Enabled() {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	d, err := discoverOIDC(ctx, http.DefaultClient, cfg.Auth.OIDC.Issuer)
	if err != nil {
		logger.Error("oidc sign-in disabled: discovery failed", "issuer", cfg.Auth.OIDC.Issuer, "error", err)
		cfg.Auth.OIDC.Issuer = ""
		return
	}
	cfg.Auth.OIDC.AuthURL = d.AuthorizationEndpoint
	cfg.Auth.OIDC.TokenURL = d.TokenEndpoint
	cfg.Auth.OIDC.UserInfoURL = d.UserinfoEndpoint
}

// isOIDCSignIn matches a successful callback of one OIDC provider: the
// request that just signed a user in through it.
func isOIDCSignIn(provider string) func(*authulamodels.RequestContext) bool {
	return func(reqCtx *authulamodels.RequestContext) bool {
		ok, _ := reqCtx.Values[authulamodels.ContextAuthSuccess.String()].(bool)
		return ok && reqCtx.Actor != nil && reqCtx.Actor.Type == authulamodels.ActorUser &&
			strings.HasSuffix(reqCtx.Path, "/oauth2/callback/"+provider)
	}
}

// createdUsers remembers the users Authula created in the last minute, so
// the OIDC gate can tell a first sign-in (the callback just made the user)
// from a returning or linked one: Authula's callback does not say.
// ponytail: in-process; the create and the gate run in the same request, so a
// shared store is only needed if that ever stops being true.
type createdUsers struct {
	mu  sync.Mutex
	ids map[string]time.Time
}

// createdTTL bounds how long a creation is remembered (and the map's size).
const createdTTL = time.Minute

func newCreatedUsers() *createdUsers { return &createdUsers{ids: map[string]time.Time{}} }

// mark is an Authula after-create user hook.
func (c *createdUsers) mark(u *authulamodels.User) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	now := time.Now()
	for id, at := range c.ids {
		if now.Sub(at) > createdTTL {
			delete(c.ids, id)
		}
	}
	c.ids[u.ID] = now
	return nil
}

// take reports whether id was created within createdTTL, and forgets it.
func (c *createdUsers) take(id string) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	at, ok := c.ids[id]
	delete(c.ids, id)
	return ok && time.Since(at) <= createdTTL
}

// oidcGate decides what an OIDC sign-in grants, as tera-router-provider does:
//   - a user the sign-in just created (no account had that email) is kept
//     only with autoProvision and, with requireVerified, a verified email;
//     otherwise it is deleted again and the sign-in refused before any
//     session cookie, TOTP step or token is issued;
//   - with promote (the admin panel's provider only), the user becomes a
//     super user: the identity provider is the gate, its client's allowed
//     groups decide who signs in there. With requireVerified, an unverified
//     email is signed in but not promoted, so the admin panel turns it away.
//
// The web app's provider has no promote: its sign-ins stay plain users.
type oidcGate struct {
	autoProvision   bool
	requireVerified bool
	isNew           func(id string) bool
	user            func(ctx context.Context, id string) (*authulamodels.User, error)
	remove          func(ctx context.Context, id uuid.UUID) error
	promote         func(ctx context.Context, u *authulamodels.User) error
}

func (g oidcGate) hook(reqCtx *authulamodels.RequestContext) error {
	ctx := reqCtx.Request.Context()
	id, err := uuid.Parse(reqCtx.Actor.ID)
	if err != nil {
		refuseOIDCSignIn(reqCtx)
		return err
	}
	u, err := g.user(ctx, reqCtx.Actor.ID)
	if err != nil {
		refuseOIDCSignIn(reqCtx)
		return err
	}
	verified := u != nil && u.EmailVerified

	if g.isNew(reqCtx.Actor.ID) {
		if !g.autoProvision || (g.requireVerified && !verified) {
			if err := g.remove(ctx, id); err != nil {
				refuseOIDCSignIn(reqCtx)
				return err
			}
			refuseOIDCSignIn(reqCtx)
			return nil
		}
	}
	if g.promote == nil || (g.requireVerified && !verified) {
		return nil
	}
	if err := g.promote(ctx, u); err != nil {
		refuseOIDCSignIn(reqCtx)
		return err
	}
	return nil
}

// refuseOIDCSignIn ends the callback without a session: back to the app's
// callback page with error=no-access, or a 403 when there is none. Handled
// stops the remaining hooks, so no cookie, TOTP step or token is issued.
func refuseOIDCSignIn(reqCtx *authulamodels.RequestContext) {
	delete(reqCtx.Values, authulamodels.ContextAuthSuccess.String())
	delete(reqCtx.Values, authulamodels.ContextSessionID.String())
	delete(reqCtx.Values, authulamodels.ContextSessionToken.String())
	if target, err := url.Parse(reqCtx.RedirectURL); err == nil && reqCtx.RedirectURL != "" {
		q := target.Query()
		q.Set("error", "no-access")
		target.RawQuery = q.Encode()
		reqCtx.RedirectURL = target.String()
		reqCtx.ResponseStatus = http.StatusFound
	} else {
		reqCtx.SetJSONResponse(http.StatusForbidden, map[string]any{"message": "this account may not sign in here"})
	}
	reqCtx.Handled = true
}
