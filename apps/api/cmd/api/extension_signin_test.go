package main

import (
	"crypto/sha1"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	totpconstants "github.com/Authula/authula/plugins/totp/constants"
	"github.com/gofiber/fiber/v3"

	"montara-pass/api/internal/config"
)

func TestExtensionRedirects(t *testing.T) {
	allowed := newExtensionRedirects(testExtensionID + ", montara-pass@montarapass.com")
	// Firefox's redirect host is the SHA-1 of the add-on ID, in hex.
	sum := sha1.Sum([]byte("montara-pass@montarapass.com"))
	firefox := "https://" + hex.EncodeToString(sum[:]) + ".extensions.allizom.org/callback"
	for raw, want := range map[string]bool{
		extensionRedirect: true,
		firefox:           true,
		"https://" + strings.Repeat("p", 32) + ".chromiumapp.org/callback": false,
		"https://0123abcd.extensions.allizom.org/":                         false,
		"https://evil.example/callback":                                    false,
	} {
		if got := allowed.allows(raw); got != want {
			t.Errorf("allows(%q) = %v, want %v", raw, got, want)
		}
	}
	if got := len(newExtensionRedirects("").origins()); got != 0 {
		t.Errorf("no EXTENSION_IDS: %d origins, want none", got)
	}
}

func TestIsExtensionRedirect(t *testing.T) {
	for raw, want := range map[string]bool{
		"https://abcdefghijklmnop.chromiumapp.org/callback":    true,
		"https://0123abcd.extensions.allizom.org/":             true,
		"https://chromiumapp.org/":                             false,
		"https://a.b.chromiumapp.org/":                         false,
		"http://abc.chromiumapp.org/":                          false,
		"https://abc.chromiumapp.org:8443/":                    false,
		"https://user@abc.chromiumapp.org/":                    false,
		"https://abc.chromiumapp.org.evil.example/":            false,
		"https://evil.example/?x=https://abc.chromiumapp.org/": false,
		"/auth/callback":                                       false,
	} {
		if got := isExtensionRedirect(raw); got != want {
			t.Errorf("isExtensionRedirect(%q) = %v, want %v", raw, got, want)
		}
	}
}

// testExtensionID is the Chrome extension the integration test allows.
const testExtensionID = "abcdefghijklmnopabcdefghijklmnop"

// extensionRedirect is where the test's extension asks to be sent back.
const extensionRedirect = "https://" + testExtensionID + ".chromiumapp.org/callback"

// extensionFlow drives the extension's launchWebAuthFlow round trip against
// server, as the flow's window does: authorize and callback as navigations
// sharing one cookie jar. With totpCode, the provider's user has TOTP on and
// the code answers the step; without, the tokens come at once.
func extensionFlow(t *testing.T, server *fiber.App, provider string, totpCode func() string) {
	t.Helper()
	do := func(req *http.Request) *http.Response {
		t.Helper()
		resp, err := server.Test(req, fiber.TestConfig{Timeout: 30 * time.Second})
		if err != nil {
			t.Fatal(err)
		}
		return resp
	}
	get := func(path, cookie string) *http.Response {
		req := httptest.NewRequest(http.MethodGet, path, nil)
		if cookie != "" {
			req.Header.Set("Cookie", cookie)
		}
		return do(req)
	}
	authorize := func(redirectTo string) *http.Response {
		return get(authBasePath+"/oauth2/authorize/"+provider+"?mode=redirect&redirect_to="+url.QueryEscape(redirectTo), "")
	}

	// An address that is no extension's is refused as before.
	if resp := authorize("https://evil.example/callback"); resp.StatusCode == http.StatusFound {
		t.Fatalf("authorize to an untrusted redirect: 302 to %q", resp.Header.Get("Location"))
	}
	// An extension missing from EXTENSION_IDS gets told so, and nothing else.
	other := "https://" + strings.Repeat("p", 32) + ".chromiumapp.org/callback"
	resp := authorize(other)
	if resp.Header.Get("Location") != other+"?error=extension+not+allowed" {
		t.Fatalf("authorize from an extension not allowed: %d %q", resp.StatusCode, resp.Header.Get("Location"))
	}
	for _, c := range resp.Cookies() {
		if c.Value != "" {
			t.Fatalf("authorize from an extension not allowed set %s", c.Name)
		}
	}

	// A provider the server lacks fails back to the extension, not to a page of JSON.
	if loc := get(authBasePath+"/oauth2/authorize/nope?mode=redirect&redirect_to="+url.QueryEscape(extensionRedirect), "").Header.Get("Location"); !strings.HasPrefix(loc, extensionRedirect+"?error=") {
		t.Fatalf("failed authorize to the extension: %q", loc)
	}

	// Authorize opens as a page: it redirects to the provider and sets the flow cookies.
	resp = authorize(extensionRedirect)
	authURL, _ := url.Parse(resp.Header.Get("Location"))
	if resp.StatusCode != http.StatusFound || authURL == nil || authURL.Query().Get("state") == "" || resp.Header.Get("Cache-Control") != "no-store" {
		t.Fatalf("authorize as a redirect: %d %q", resp.StatusCode, resp.Header.Get("Location"))
	}
	jar := []string{}
	for _, c := range resp.Cookies() {
		jar = append(jar, c.Name+"="+c.Value)
	}
	if !strings.Contains(strings.Join(jar, ";"), extensionReturnCookie+"=") {
		t.Fatalf("authorize left no %s cookie: %v", extensionReturnCookie, jar)
	}

	resp = get(authBasePath+"/oauth2/callback/"+provider+"?code=c&state="+url.QueryEscape(authURL.Query().Get("state")), strings.Join(jar, "; "))
	body, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	location, _ := url.Parse(resp.Header.Get("Location"))
	if resp.StatusCode != http.StatusFound || location == nil || !strings.HasPrefix(location.String(), extensionRedirect) || resp.Header.Get("Cache-Control") != "no-store" {
		t.Fatalf("callback to the extension: %d %q %s", resp.StatusCode, resp.Header.Get("Location"), body)
	}
	// The extension calls with bearer tokens: no cookie is left for it.
	for _, c := range resp.Cookies() {
		if (c.Name == config.SessionCookieName || c.Name == totpconstants.CookieTOTPPending) && c.Value != "" {
			t.Fatalf("callback to the extension set %s", c.Name)
		}
	}
	fragment, err := url.ParseQuery(location.Fragment)
	if err != nil {
		t.Fatal(err)
	}

	if totpCode == nil {
		if fragment.Get("access_token") == "" || fragment.Get("refresh_token") == "" {
			t.Fatalf("callback fragment without tokens: %q", location.Fragment)
		}
	} else {
		pending := fragment.Get("totp_token")
		if location.Query().Get("totp") != "1" || pending == "" || fragment.Get("access_token") != "" {
			t.Fatalf("callback with totp: %q", location.String())
		}
		// The pending token, sent as the extension sends it, answers the step.
		req := httptest.NewRequest(http.MethodPost, authBasePath+"/totp/verify", strings.NewReader(`{"code":"`+totpCode()+`"}`))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set(totpTokenHeader, pending)
		resp := do(req)
		var out map[string]any
		_ = json.NewDecoder(resp.Body).Decode(&out)
		resp.Body.Close()
		if resp.StatusCode != http.StatusOK || out["access_token"] == nil {
			t.Fatalf("totp verify with the extension's token: %d %v", resp.StatusCode, out)
		}
	}

	// A refusal at the provider comes back to the extension, not to a page of JSON.
	resp = get(authBasePath+"/oauth2/callback/"+provider+"?error=access_denied&state=x", extensionReturnCookie+"="+extensionRedirect)
	resp.Body.Close()
	if loc := resp.Header.Get("Location"); resp.StatusCode != http.StatusFound || !strings.HasPrefix(loc, extensionRedirect+"?error=") {
		t.Fatalf("refused callback to the extension: %d %q", resp.StatusCode, loc)
	}
}
