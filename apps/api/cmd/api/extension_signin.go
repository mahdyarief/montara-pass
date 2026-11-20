package main

import (
	"crypto/sha1"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	authulamodels "github.com/Authula/authula/models"
	jwtplugintypes "github.com/Authula/authula/plugins/jwt/types"
	totpconstants "github.com/Authula/authula/plugins/totp/constants"

	"montara-pass/api/internal/config"
)

// The browser extension signs in with Google or OIDC through the browser's
// identity API (launchWebAuthFlow). That API opens the flow in a window of its
// own and ends it when the window reaches the extension's redirect URL, which
// the browser intercepts and never loads. So the whole round trip, authorize
// included, runs as navigations in that window: Authula's flow cookies are
// set and read in the same cookie jar. The callback hands the result to the
// extension in the redirect URL's fragment, which reaches no server.
//
// Only the extensions in EXTENSION_IDS get the result. Any extension may
// open a launchWebAuthFlow window, with no prompt when the provider is
// already signed in to, so trusting every redirect would hand account tokens
// to an extension that asked for nothing but the identity permission.

// defaultExtensionIDs are the published extensions' Firefox add-on IDs
// (apps/extension wxt.config.ts, gecko.id). The Chrome Web Store's ID is
// added with EXTENSION_IDS, which replaces this list; empty keeps it.
const defaultExtensionIDs = "montara-pass@montarapass.com,montara-pass-ce@montarapass.com"

// chromeExtensionID is a Chrome or Edge extension's ID.
var chromeExtensionID = regexp.MustCompile(`^[a-p]{32}$`)

// extensionRedirects are the identity redirect hosts of the allowed
// extensions (identity.getRedirectURL). Empty: no extension signs in this way.
type extensionRedirects map[string]bool

// newExtensionRedirects reads EXTENSION_IDS: a Chrome or Edge ID comes back
// to <id>.chromiumapp.org, a Firefox add-on ID to the SHA-1 of the ID, in
// hex, under extensions.allizom.org (Firefox's ext-identity).
func newExtensionRedirects(ids string) extensionRedirects {
	hosts := extensionRedirects{}
	for _, id := range splitCSV(ids) {
		if chromeExtensionID.MatchString(id) {
			hosts[id+".chromiumapp.org"] = true
			continue
		}
		sum := sha1.Sum([]byte(id))
		hosts[hex.EncodeToString(sum[:])+".extensions.allizom.org"] = true
	}
	return hosts
}

// origins are the allowed redirects as Authula's trusted origins.
func (e extensionRedirects) origins() []string {
	out := make([]string, 0, len(e))
	for host := range e {
		out = append(out, "https://"+host)
	}
	return out
}

// allows reports whether raw is the identity redirect of an allowed extension.
func (e extensionRedirects) allows(raw string) bool {
	u, ok := extensionRedirectURL(raw)
	return ok && e[u.Hostname()]
}

// extensionRedirectURL parses raw when it has the shape of any browser
// extension's identity redirect: enough to send an error back to, never tokens.
func extensionRedirectURL(raw string) (*url.URL, bool) {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.User != nil || u.Port() != "" {
		return nil, false
	}
	for _, suffix := range []string{".chromiumapp.org", ".extensions.allizom.org"} {
		if label, ok := strings.CutSuffix(u.Hostname(), suffix); ok && label != "" && !strings.Contains(label, ".") {
			return u, true
		}
	}
	return nil, false
}

func isExtensionRedirect(raw string) bool {
	_, ok := extensionRedirectURL(raw)
	return ok
}

// extensionReturnCookie keeps an extension's redirect URL from the authorize
// step to the callback, for a callback that fails: Authula's own redirect
// cookie is signed, and a failure does not say where it was going.
const extensionReturnCookie = "montara_ext_return"

const extensionReturnPath = authBasePath + "/oauth2"

func setExtensionReturn(reqCtx *authulamodels.RequestContext, cfg config.Config, value string) {
	maxAge := int((10 * time.Minute).Seconds())
	if value == "" {
		maxAge = -1
	}
	http.SetCookie(reqCtx.ResponseWriter, &http.Cookie{
		Name:     extensionReturnCookie,
		Value:    value,
		Path:     extensionReturnPath,
		MaxAge:   maxAge,
		Secure:   cfg.App.Env != config.EnvDevelopment,
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
	})
}

func isAuthorize(reqCtx *authulamodels.RequestContext) bool {
	return reqCtx.Method == http.MethodGet && strings.HasPrefix(reqCtx.Path, authBasePath+"/oauth2/authorize/")
}

// isAuthorizeRedirect matches an authorize an extension's identity window
// opened: a failure there goes back to the extension, not to a page of JSON.
// The web app's authorize is a fetch and keeps its JSON errors.
func isAuthorizeRedirect(reqCtx *authulamodels.RequestContext) bool {
	if !isAuthorize(reqCtx) || reqCtx.Request == nil {
		return false
	}
	q := reqCtx.Request.URL.Query()
	return q.Get("mode") == "redirect" && isExtensionRedirect(q.Get("redirect_to"))
}

// extensionReturn is the extension redirect URL the flow began with, or "".
// An authorize that fails says it in the query: nothing was set yet.
func extensionReturn(reqCtx *authulamodels.RequestContext) string {
	if reqCtx.Request == nil {
		return ""
	}
	if isAuthorizeRedirect(reqCtx) {
		return reqCtx.Request.URL.Query().Get("redirect_to")
	}
	c, err := reqCtx.Request.Cookie(extensionReturnCookie)
	if err != nil || !isExtensionRedirect(c.Value) {
		return ""
	}
	return c.Value
}

// authorizeAsRedirect answers GET /oauth2/authorize/{provider}?mode=redirect
// with a redirect to the provider instead of its URL in JSON, so a browser
// window can begin the sign-in by opening it. The flow cookies Authula set
// stay on the redirect.
func (e extensionRedirects) authorizeAsRedirect(cfg config.Config) func(*authulamodels.RequestContext) error {
	return func(reqCtx *authulamodels.RequestContext) error {
		redirectTo := reqCtx.Request.URL.Query().Get("redirect_to")
		if e.allows(redirectTo) {
			setExtensionReturn(reqCtx, cfg, redirectTo)
		} else if extensionReturn(reqCtx) != "" {
			setExtensionReturn(reqCtx, cfg, "")
		}

		if reqCtx.Request.URL.Query().Get("mode") != "redirect" || reqCtx.ResponseStatus != http.StatusOK {
			return nil
		}
		var body struct {
			AuthURL string `json:"auth_url"`
		}
		if err := json.Unmarshal(reqCtx.ResponseBody, &body); err != nil || body.AuthURL == "" {
			return nil
		}
		reqCtx.RedirectURL = body.AuthURL
		reqCtx.ResponseStatus = http.StatusFound
		// The redirect drops the handler's headers; the writer's stay.
		reqCtx.ResponseWriter.Header().Set("Cache-Control", "no-store")
		return nil
	}
}

// finishSignIn hands a redirect sign-in that ends at an allowed extension
// to it: the token pair, or the TOTP step's pending token, in the redirect
// URL's fragment. The extension calls the API with bearer tokens only, so the
// session and pending cookies are not left in the flow's window.
func (e extensionRedirects) finishSignIn(cfg config.Config) func(*authulamodels.RequestContext) error {
	return func(reqCtx *authulamodels.RequestContext) error {
		if !e.allows(reqCtx.RedirectURL) {
			return nil
		}

		header := reqCtx.ResponseWriter.Header()
		fragment := url.Values{}
		kept := []string{}
		for _, line := range header.Values("Set-Cookie") {
			c, err := http.ParseSetCookie(line)
			if err == nil && (c.Name == config.SessionCookieName || c.Name == totpconstants.CookieTOTPPending) {
				if c.Name == totpconstants.CookieTOTPPending && c.Value != "" {
					fragment.Set("totp_token", c.Value)
				}
				continue
			}
			kept = append(kept, line)
		}
		header["Set-Cookie"] = kept
		// The Location carries the tokens.
		header.Set("Cache-Control", "no-store")
		setExtensionReturn(reqCtx, cfg, "")

		if access, _ := reqCtx.Values[jwtplugintypes.JWTTokenTypeAccess.String()].(string); access != "" {
			refresh, _ := reqCtx.Values[jwtplugintypes.JWTTokenTypeRefresh.String()].(string)
			fragment = url.Values{"access_token": {access}, "refresh_token": {refresh}}
		}

		target, err := url.Parse(reqCtx.RedirectURL)
		if err != nil {
			return err
		}
		target.Fragment = ""
		reqCtx.RedirectURL = target.String()
		if len(fragment) > 0 {
			reqCtx.RedirectURL += "#" + fragment.Encode()
		}
		return nil
	}
}

// extensionNotAllowed is the error an extension missing from EXTENSION_IDS
// gets back; the apps put it the way a person reads it.
const extensionNotAllowed = "extension not allowed"

// failedSignIn sends a failed authorize or callback that an extension's
// window opened back to that extension with ?error=, and any other to the
// web app's callback page (redirectFailedCallback). Only an error goes to an
// extension that is not allowed: that it is not.
func (e extensionRedirects) failedSignIn(reqCtx *authulamodels.RequestContext) error {
	ext := extensionReturn(reqCtx)
	if ext == "" || reqCtx.ResponseStatus < http.StatusBadRequest {
		return redirectFailedCallback(reqCtx)
	}
	http.SetCookie(reqCtx.ResponseWriter, &http.Cookie{Name: extensionReturnCookie, Path: extensionReturnPath, MaxAge: -1})
	target, _ := extensionRedirectURL(ext)
	target.RawQuery, target.Fragment = "", ""
	if !e.allows(ext) {
		reqCtx.SetJSONResponse(http.StatusForbidden, map[string]any{"message": extensionNotAllowed})
	}
	return redirectFailure(reqCtx, target.String())
}
