package main

import (
	"strings"

	"github.com/gofiber/fiber/v3"

	"montara-pass/api/internal/config"
)

// sessionAudience keeps the admin panel's session apart from the app's.
// Both cookies live on this origin, so a browser carries them together and
// only the Origin header — which a page cannot forge — says which client is
// calling. An admin request hands the admin session to Authula as the one
// cookie it reads, hiding the app's, and every session cookie Authula sets
// is renamed back. The admin OIDC callback arrives without Origin (the
// provider sent the redirect), so it is matched by its path instead.
func sessionAudience(adminBaseURL string) fiber.Handler {
	return func(c fiber.Ctx) error {
		audience := config.SessionCookieFor(adminBaseURL, c.Get(fiber.HeaderOrigin)) == config.AdminSessionCookieName ||
			strings.HasSuffix(normalizePath(c.Path()), "/oauth2/callback/"+oidcProvider)
		if audience {
			swapAdminCookieIn(c)
		}
		err := c.Next()
		if audience {
			renameAdminCookieOut(c)
		}
		return err
	}
}

// swapAdminCookieIn hides the app's session cookie and hands Authula the
// admin session's token under the one name it reads, so a sign-out or a
// session read from the admin panel acts on the admin session only.
func swapAdminCookieIn(c fiber.Ctx) {
	token := c.Cookies(config.AdminSessionCookieName)
	c.Request().Header.DelCookie(config.SessionCookieName)
	if token != "" {
		c.Request().Header.SetCookie(config.SessionCookieName, token)
	}
}

// renameAdminCookieOut writes every session cookie Authula issued — a
// sign-in's, a sliding renewal's, a sign-out's clearing — under the admin
// panel's own name, leaving the app's cookie untouched. VisitAllCookie
// hands over each cookie separately; PeekAll would merge them into one
// Set-Cookie line a browser cannot parse back apart.
func renameAdminCookieOut(c fiber.Ctx) {
	var lines []string
	c.Response().Header.VisitAllCookie(func(_, value []byte) {
		lines = append(lines, string(value))
	})
	if len(lines) == 0 {
		return
	}
	c.Response().Header.Del(fiber.HeaderSetCookie)
	for _, s := range lines {
		if strings.HasPrefix(s, config.SessionCookieName+"=") {
			s = config.AdminSessionCookieName + s[len(config.SessionCookieName):]
		}
		c.Response().Header.Add(fiber.HeaderSetCookie, s)
	}
}
