package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"

	"github.com/gofiber/fiber/v3"

	"montara-pass/api/internal/lib/apperr"
	"montara-pass/api/internal/middlewares"
)

// turnstileHeader carries the Cloudflare Turnstile token from the web app.
// A header, not a body field, so the body Authula reads stays its own.
const turnstileHeader = "X-Turnstile-Token"

const turnstileVerifyURL = "https://challenges.cloudflare.com/turnstile/v0/siteverify"

// turnstileActions are the signed-out routes that make an account or send an
// email, each with the action its widget is rendered with. Sign-in is left
// out: the extension signs in too, and Turnstile cannot run in its popup.
var turnstileActions = map[string]string{
	authBasePath + "/email-password/sign-up":                "sign-up",
	authBasePath + "/email-password/request-password-reset": "password-reset",
}

var turnstileClient = &http.Client{Timeout: 10 * time.Second}

// requireTurnstile answers 403 on a turnstileActions route unless its token
// passes Cloudflare's siteverify for that action on one of hostnames. A
// signed-in caller asking for a reset (Settings' Profile tab) is let through.
// An empty secret turns the check off.
func requireTurnstile(secret string, hostnames []string, m *middlewares.Middlewares) fiber.Handler {
	return func(c fiber.Ctx) error {
		action, ok := turnstileActions[c.Path()]
		if secret == "" || c.Method() != fiber.MethodPost || !ok {
			return c.Next()
		}
		if action == "password-reset" && m.UserID(c) != "" {
			return c.Next()
		}
		if !turnstileValid(c.Context(), secret, c.Get(turnstileHeader), c.IP(), action, hostnames) {
			return apperr.New(apperr.KindForbidden, "the human check failed, try it again")
		}
		return c.Next()
	}
}

// turnstileValid reports whether siteverify accepts token for action on one
// of hostnames. Any network or upstream error is a no.
func turnstileValid(ctx context.Context, secret, token, remoteIP, action string, hostnames []string) bool {
	if token == "" || len(token) > 2048 || len(hostnames) == 0 {
		return false
	}
	form := url.Values{"secret": {secret}, "response": {token}, "remoteip": {remoteIP}}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, turnstileVerifyURL, strings.NewReader(form.Encode()))
	if err != nil {
		return false
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	res, err := turnstileClient.Do(req)
	if err != nil {
		return false
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return false
	}
	var out struct {
		Success  bool   `json:"success"`
		Action   string `json:"action"`
		Hostname string `json:"hostname"`
	}
	if json.NewDecoder(res.Body).Decode(&out) != nil {
		return false
	}
	return out.Success && out.Action == action && slices.Contains(hostnames, out.Hostname)
}
