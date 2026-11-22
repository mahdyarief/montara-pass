package main

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gofiber/fiber/v3"

	"montara-pass/api/internal/config"
)

const testAdminOrigin = "https://admin.example.com"

// The middleware probe plays Authula: it answers the session cookie it was
// handed and issues a fresh one, so a test sees both the swap going in and
// the rename coming out.
func sessionAudienceProbe(t *testing.T, origin, cookie, path string) (seen string, setCookies []string) {
	t.Helper()
	probe := fiber.New()
	probe.Use("/auth", sessionAudience(testAdminOrigin))
	probe.All("/auth/*", func(c fiber.Ctx) error {
		c.Response().Header.Add("Set-Cookie", config.SessionCookieName+"=minted; Path=/; HttpOnly")
		c.Response().Header.Add("Set-Cookie", "other=keep; Path=/")
		return c.SendString(c.Cookies(config.SessionCookieName))
	})

	req := httptest.NewRequest(http.MethodGet, "http://api.test"+path, nil)
	if origin != "" {
		req.Header.Set("Origin", origin)
	}
	if cookie != "" {
		req.Header.Set("Cookie", cookie)
	}
	res, err := probe.Test(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	body, err := io.ReadAll(res.Body)
	if err != nil {
		t.Fatal(err)
	}
	return string(body), res.Header.Values("Set-Cookie")
}

func sessionCookieIssued(setCookies []string) string {
	for _, line := range setCookies {
		if name, _, ok := strings.Cut(line, "="); ok && strings.HasPrefix(name, "authula.") {
			return name
		}
	}
	return ""
}

func TestSessionAudience(t *testing.T) {
	appCookie := config.SessionCookieName + "=app"
	adminCookie := config.AdminSessionCookieName + "=adm"

	t.Run("admin origin reads the admin session", func(t *testing.T) {
		seen, setCookies := sessionAudienceProbe(t, testAdminOrigin, appCookie+"; "+adminCookie, "/auth/me")
		if seen != "adm" {
			t.Errorf("Authula saw session %q, want the admin session %q", seen, "adm")
		}
		if got := sessionCookieIssued(setCookies); got != config.AdminSessionCookieName {
			t.Errorf("issued cookie %q, want %q", got, config.AdminSessionCookieName)
		}
	})

	t.Run("admin origin hides the app session", func(t *testing.T) {
		seen, _ := sessionAudienceProbe(t, testAdminOrigin, appCookie, "/auth/me")
		if seen != "" {
			t.Errorf("Authula saw session %q, want none: the app's cookie is not the panel's", seen)
		}
	})

	t.Run("app origin keeps the app session", func(t *testing.T) {
		seen, setCookies := sessionAudienceProbe(t, "https://app.example.com", appCookie, "/auth/me")
		if seen != "app" {
			t.Errorf("Authula saw session %q, want %q", seen, "app")
		}
		if got := sessionCookieIssued(setCookies); got != config.SessionCookieName {
			t.Errorf("issued cookie %q, want %q", got, config.SessionCookieName)
		}
	})

	t.Run("admin OIDC callback mints the admin cookie", func(t *testing.T) {
		// The provider sent the redirect, so the callback carries no Origin.
		_, setCookies := sessionAudienceProbe(t, "", "", "/auth/oauth2/callback/"+oidcProvider)
		if got := sessionCookieIssued(setCookies); got != config.AdminSessionCookieName {
			t.Errorf("issued cookie %q, want %q", got, config.AdminSessionCookieName)
		}
	})

	t.Run("other cookies pass through untouched", func(t *testing.T) {
		_, setCookies := sessionAudienceProbe(t, testAdminOrigin, adminCookie, "/auth/me")
		found := false
		for _, line := range setCookies {
			if strings.HasPrefix(line, "other=keep") {
				found = true
			}
		}
		if !found {
			t.Errorf("non-session cookie missing from %v", setCookies)
		}
	})
}

func TestSessionCookieFor(t *testing.T) {
	cases := []struct {
		adminBaseURL, origin, want string
	}{
		{testAdminOrigin, testAdminOrigin, config.AdminSessionCookieName},
		{testAdminOrigin + "/", testAdminOrigin, config.AdminSessionCookieName},
		{testAdminOrigin, "https://app.example.com", config.SessionCookieName},
		{testAdminOrigin, "", config.SessionCookieName},
		{"", testAdminOrigin, config.SessionCookieName},
	}
	for _, tc := range cases {
		if got := config.SessionCookieFor(tc.adminBaseURL, tc.origin); got != tc.want {
			t.Errorf("SessionCookieFor(%q, %q) = %q, want %q", tc.adminBaseURL, tc.origin, got, tc.want)
		}
	}
}
