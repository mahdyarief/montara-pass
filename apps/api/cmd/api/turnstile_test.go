package main

import (
	"context"
	"log/slog"
	"net/http/httptest"
	"testing"

	"github.com/gofiber/fiber/v3"

	"montara-pass/api/internal/middlewares"
)

func TestRequireTurnstile(t *testing.T) {
	app := fiber.New(fiber.Config{ErrorHandler: middlewares.ErrorHandler(slog.Default())})
	// No middlewares: the reset route is only reached signed out here.
	app.Use(requireTurnstile("secret", []string{"example.com"}, nil))
	app.Use(func(c fiber.Ctx) error { return c.SendStatus(fiber.StatusNoContent) })

	cases := []struct {
		method, path string
		want         int
	}{
		// No token: refused before any call to Cloudflare.
		{fiber.MethodPost, authBasePath + "/email-password/sign-up", fiber.StatusForbidden},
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
	off.Use(requireTurnstile("", nil, nil))
	off.Use(func(c fiber.Ctx) error { return c.SendStatus(fiber.StatusNoContent) })
	res, err := off.Test(httptest.NewRequest(fiber.MethodPost, authBasePath+"/email-password/sign-up", nil))
	if err != nil || res.StatusCode != fiber.StatusNoContent {
		t.Errorf("empty secret: %v %v, want 204", res.StatusCode, err)
	}

	if turnstileValid(context.Background(), "s", "token", "", "sign-up", nil) {
		t.Error("no hostnames must never pass")
	}
}
