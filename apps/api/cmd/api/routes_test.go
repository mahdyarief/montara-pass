package main

import (
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gofiber/fiber/v3"

	"montara-pass/api/internal/middlewares"
)

// SEC-12: trailing slashes on password-guessing routes (such as
// POST /v1/passkeys/register/begin/) must count toward IPBlock identically to
// their non-trailing-slash counterparts.
func TestFailedAttemptTrailingSlash(t *testing.T) {
	kv := middlewares.NewIPKV(middlewares.Store{})
	app := fiber.New(fiber.Config{ErrorHandler: middlewares.ErrorHandler(slog.Default())})
	app.Use("/", middlewares.IPBlock(middlewares.IPBlockConfig{
		MaxFailures: 2,
		Window:      time.Minute,
		BlockFor:    time.Minute,
		Failed:      failedAttempt,
		Exempt:      func(string) bool { return false },
	}, kv, slog.Default()))
	app.Post(v1Prefix+"/passkeys/register/begin", func(c fiber.Ctx) error {
		return c.SendStatus(http.StatusForbidden)
	})
	app.Put(v1Prefix+"/keys", func(c fiber.Ctx) error {
		return c.SendStatus(http.StatusForbidden)
	})
	app.Get("/health", func(c fiber.Ctx) error {
		return c.SendStatus(http.StatusOK)
	})

	// Two 403s with trailing slashes on /v1/passkeys/register/begin/ must block the IP.
	for i := range 2 {
		res, err := app.Test(httptest.NewRequest(http.MethodPost, v1Prefix+"/passkeys/register/begin/", nil))
		if err != nil || res.StatusCode != http.StatusForbidden {
			t.Fatalf("attempt %d: status=%v err=%v, want 403", i, res.StatusCode, err)
		}
	}
	res, err := app.Test(httptest.NewRequest(http.MethodGet, "/health", nil))
	if err != nil || res.StatusCode != http.StatusTooManyRequests {
		t.Fatalf("after trailing-slash failures: status=%v err=%v, want 429", res.StatusCode, err)
	}

	// Verify failedAttempt directly on trailing-slash and non-guessing paths.
	check := func(method, path string, status int, want bool) {
		t.Helper()
		var got bool
		probe := fiber.New()
		probe.All("/*", func(c fiber.Ctx) error {
			got = failedAttempt(c, status)
			return c.SendStatus(http.StatusOK)
		})
		if _, err := probe.Test(httptest.NewRequest(method, path, nil)); err != nil {
			t.Fatal(err)
		}
		if got != want {
			t.Errorf("failedAttempt(%s %s, %d) = %v, want %v", method, path, status, got, want)
		}
	}

	check(http.MethodPost, v1Prefix+"/passkeys/register/begin", http.StatusForbidden, true)
	check(http.MethodPost, v1Prefix+"/passkeys/register/begin/", http.StatusForbidden, true)
	check(http.MethodPut, v1Prefix+"/keys/", http.StatusForbidden, true)
	check(http.MethodPost, authBasePath+"/email-password/sign-in/", http.StatusUnauthorized, true)
	check(http.MethodGet, authBasePath+"/magic-link/verify/", http.StatusForbidden, true)
	check(http.MethodGet, v1Prefix+"/items", http.StatusUnauthorized, false)
	check(http.MethodGet, v1Prefix+"/items", http.StatusTooManyRequests, true)
}
