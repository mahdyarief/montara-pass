package main

import (
	"context"
	"log/slog"
	"net/http/httptest"
	"strings"
	"testing"

	authulamodels "github.com/Authula/authula/models"
	"github.com/gofiber/fiber/v3"

	"montara-pass/api/internal/middlewares"
)

func TestRequireTurnstile(t *testing.T) {
	app := fiber.New(fiber.Config{ErrorHandler: middlewares.ErrorHandler(slog.Default())})
	// No middlewares: the reset route is only reached signed out here.
	app.Use(requireTurnstile("secret", []string{"example.com"}, nil, nil))
	app.Use(func(c fiber.Ctx) error { return c.SendStatus(fiber.StatusNoContent) })

	cases := []struct {
		method, path string
		want         int
	}{
		// No token: refused before any call to Cloudflare.
		{fiber.MethodPost, authBasePath + "/email-password/sign-up", fiber.StatusForbidden},
		// SEC-28: mixed case and repeated trailing slashes cannot bypass Turnstile.
		{fiber.MethodPost, authBasePath + "/Email-Password/Sign-Up//", fiber.StatusForbidden},
		// SEC-29: magic-link sign-in requires Turnstile when ever reached.
		{fiber.MethodPost, authBasePath + "/magic-link/sign-in", fiber.StatusForbidden},
		{fiber.MethodPost, authBasePath + "/Magic-Link/Sign-In//", fiber.StatusForbidden},
		{fiber.MethodPost, authBasePath + "/email-password/sign-in", fiber.StatusNoContent},
		{fiber.MethodGet, authBasePath + "/email-password/sign-up", fiber.StatusNoContent},
	}
	for _, tc := range cases {
		res, err := app.Test(httptest.NewRequest(tc.method, tc.path, nil))
		if err != nil {
			t.Fatal(err)
		}
		if res.StatusCode != tc.want {
			t.Errorf("%s %s = %d, want %d", tc.method, tc.path, res.StatusCode, tc.want)
		}
	}

	off := fiber.New()
	off.Use(requireTurnstile("", nil, nil, nil))
	off.Use(func(c fiber.Ctx) error { return c.SendStatus(fiber.StatusNoContent) })
	res, err := off.Test(httptest.NewRequest(fiber.MethodPost, authBasePath+"/email-password/sign-up", nil))
	if err != nil || res.StatusCode != fiber.StatusNoContent {
		t.Errorf("empty secret: %v %v, want 204", res.StatusCode, err)
	}

	if turnstileValid(context.Background(), "s", "token", "", "sign-up", nil) {
		t.Error("no hostnames must never pass")
	}
}

// SEC-13: password-reset Turnstile bypass applies ONLY when the authenticated
// caller has a verified email and targets their own email address.
func TestRequireTurnstilePasswordResetBypass(t *testing.T) {
	var currentUser *authulamodels.User
	app := fiber.New(fiber.Config{ErrorHandler: middlewares.ErrorHandler(slog.Default())})
	app.Use(requireTurnstileWithCaller("secret", []string{"example.com"}, func(fiber.Ctx) *authulamodels.User {
		return currentUser
	}))
	app.Use(func(c fiber.Ctx) error { return c.SendStatus(fiber.StatusNoContent) })

	resetPath := authBasePath + "/email-password/request-password-reset"
	signUpPath := authBasePath + "/email-password/sign-up"

	cases := []struct {
		name string
		path string
		user *authulamodels.User
		body string
		want int
	}{
		{
			name: "signed out without token refused",
			path: resetPath,
			user: nil,
			body: `{"email":"alice@example.com"}`,
			want: fiber.StatusForbidden,
		},
		{
			name: "unverified caller targeting own email refused",
			path: resetPath,
			user: &authulamodels.User{ID: "u1", Email: "alice@example.com", EmailVerified: false},
			body: `{"email":"alice@example.com"}`,
			want: fiber.StatusForbidden,
		},
		{
			name: "verified caller targeting another user's email refused",
			path: resetPath,
			user: &authulamodels.User{ID: "u1", Email: "alice@example.com", EmailVerified: true},
			body: `{"email":"victim@example.com"}`,
			want: fiber.StatusForbidden,
		},
		{
			name: "verified caller with empty email refused",
			path: resetPath,
			user: &authulamodels.User{ID: "u1", Email: "alice@example.com", EmailVerified: true},
			body: `{"email":""}`,
			want: fiber.StatusForbidden,
		},
		{
			name: "verified caller with malformed body refused",
			path: resetPath,
			user: &authulamodels.User{ID: "u1", Email: "alice@example.com", EmailVerified: true},
			body: `{bad`,
			want: fiber.StatusForbidden,
		},
		{
			name: "verified caller targeting own email with different case and whitespace allowed",
			path: resetPath,
			user: &authulamodels.User{ID: "u1", Email: "alice@example.com", EmailVerified: true},
			body: `{"email":"  Alice@Example.COM  "}`,
			want: fiber.StatusNoContent,
		},
		{
			name: "verified caller cannot bypass sign-up turnstile",
			path: signUpPath,
			user: &authulamodels.User{ID: "u1", Email: "alice@example.com", EmailVerified: true},
			body: `{"email":"alice@example.com"}`,
			want: fiber.StatusForbidden,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			currentUser = tc.user
			req := httptest.NewRequest(fiber.MethodPost, tc.path, strings.NewReader(tc.body))
			req.Header.Set("Content-Type", "application/json")
			res, err := app.Test(req)
			if err != nil {
				t.Fatal(err)
			}
			if res.StatusCode != tc.want {
				t.Errorf("got %d, want %d", res.StatusCode, tc.want)
			}
		})
	}
}
