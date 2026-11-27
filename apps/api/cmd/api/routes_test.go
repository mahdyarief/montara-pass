package main

import (
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gofiber/fiber/v3"
	"github.com/google/uuid"

	"montara-pass/api/internal/lib"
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
	if err != nil || res.StatusCode != http.StatusForbidden {
		t.Fatalf("after trailing-slash failures: status=%v err=%v, want 403", res.StatusCode, err)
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
	// SEC-28: mixed case and repeated trailing slashes must still match.
	check(http.MethodPost, v1Prefix+"/Passkeys/register/begin//", http.StatusForbidden, true)
	check(http.MethodPut, v1Prefix+"/keys/", http.StatusForbidden, true)
	check(http.MethodPut, v1Prefix+"/Keys//", http.StatusForbidden, true)
	check(http.MethodPost, authBasePath+"/email-password/sign-in/", http.StatusUnauthorized, true)
	check(http.MethodPost, authBasePath+"/Email-Password/Sign-In//", http.StatusUnauthorized, true)
	check(http.MethodGet, authBasePath+"/magic-link/verify/", http.StatusForbidden, true)
	check(http.MethodGet, v1Prefix+"/items", http.StatusUnauthorized, false)
	// Unauthenticated 429 on /v1/items or auth guessing still counts, while
	// authenticated 429 on /v1/items does not.
	check(http.MethodGet, v1Prefix+"/items", http.StatusTooManyRequests, true)
	check(http.MethodPost, authBasePath+"/email-password/sign-in", http.StatusTooManyRequests, true)

	checkAuthed := func(method, path string, status int, want bool) {
		t.Helper()
		var got bool
		probe := fiber.New()
		probe.All("/*", func(c fiber.Ctx) error {
			lib.ContextSetUID(c, uuid.New())
			got = failedAttempt(c, status)
			return c.SendStatus(http.StatusOK)
		})
		if _, err := probe.Test(httptest.NewRequest(method, path, nil)); err != nil {
			t.Fatal(err)
		}
		if got != want {
			t.Errorf("authed failedAttempt(%s %s, %d) = %v, want %v", method, path, status, got, want)
		}
	}
	checkAuthed(http.MethodGet, v1Prefix+"/items", http.StatusTooManyRequests, false)
	checkAuthed(http.MethodGet, v1Prefix+"/items/", http.StatusTooManyRequests, false)
	checkAuthed(http.MethodGet, v1Prefix+"/keys", http.StatusTooManyRequests, false)
	checkAuthed(http.MethodPut, v1Prefix+"/keys", http.StatusTooManyRequests, true)
	checkAuthed(http.MethodPut, v1Prefix+"/Keys//", http.StatusTooManyRequests, true)
	checkAuthed(http.MethodGet, v1Prefix+"/keys/public", http.StatusTooManyRequests, true)
	checkAuthed(http.MethodGet, v1Prefix+"/Keys/public//", http.StatusTooManyRequests, true)
	checkAuthed(http.MethodPost, v1Prefix+"/passkeys/register/begin", http.StatusTooManyRequests, true)
	checkAuthed(http.MethodPost, v1Prefix+"/Passkeys/register/begin///", http.StatusTooManyRequests, true)

	if !isAuthSessionPath(authBasePath + "/Me//") {
		t.Error("isAuthSessionPath must normalize case and repeated trailing slashes")
	}
}

func TestAuthSessionRateLimitExemptFromGuessBucket(t *testing.T) {
	store := middlewares.NewStore(nil)
	guessLimit, sessionLimit := authLimiters(false, nil, store)

	app := fiber.New(fiber.Config{ErrorHandler: middlewares.ErrorHandler(slog.Default())})
	app.Use(authBasePath, guessLimit, sessionLimit)
	app.Get(authBasePath+"/me", func(c fiber.Ctx) error { return c.SendStatus(http.StatusOK) })
	app.Post(authBasePath+"/token/refresh", func(c fiber.Ctx) error { return c.SendStatus(http.StatusOK) })
	app.Post(authBasePath+"/email-password/sign-in", func(c fiber.Ctx) error { return c.SendStatus(http.StatusOK) })

	// 40 /me + 40 /token/refresh requests from one office NAT IP exceed the
	// 30/min auth-guess bucket without hitting 429.
	for i := range 40 {
		for _, tc := range []struct{ method, path string }{
			{http.MethodGet, authBasePath + "/me"},
			{http.MethodPost, authBasePath + "/token/refresh"},
		} {
			req := httptest.NewRequest(tc.method, tc.path, nil)
			req.RemoteAddr = "198.51.100.20:1234"
			res, err := app.Test(req)
			if err != nil {
				t.Fatal(err)
			}
			res.Body.Close()
			if res.StatusCode != http.StatusOK {
				t.Fatalf("%s %s attempt %d: status=%d, want 200", tc.method, tc.path, i, res.StatusCode)
			}
		}
	}

	// Password sign-in on the same IP is still capped at authRateLimit (30/min).
	for i := range authRateLimit {
		req := httptest.NewRequest(http.MethodPost, authBasePath+"/email-password/sign-in", nil)
		req.RemoteAddr = "198.51.100.20:1234"
		res, err := app.Test(req)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		if res.StatusCode != http.StatusOK {
			t.Fatalf("sign-in %d: status=%d, want 200", i, res.StatusCode)
		}
	}
	req := httptest.NewRequest(http.MethodPost, authBasePath+"/email-password/sign-in", nil)
	req.RemoteAddr = "198.51.100.20:1234"
	res, err := app.Test(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != http.StatusTooManyRequests {
		t.Fatalf("sign-in past authRateLimit: status=%d, want 429", res.StatusCode)
	}
}

func TestAPIRateLimitPerUserAndNoIPBlock(t *testing.T) {
	store := middlewares.NewStore(nil)
	kv := middlewares.NewIPKV(store)
	ipLimit, userLimit := apiLimiters(false, nil, store)

	userA := uuid.New()
	userB := uuid.New()

	app := fiber.New(fiber.Config{ErrorHandler: middlewares.ErrorHandler(slog.Default())})
	app.Use("/", middlewares.IPBlock(middlewares.IPBlockConfig{
		MaxFailures: ipBlockMaxFailures,
		Window:      ipBlockWindow,
		BlockFor:    ipBlockFor,
		Failed:      failedAttempt,
		Exempt:      func(string) bool { return false },
	}, kv, slog.Default()))
	app.Get("/health", func(c fiber.Ctx) error { return c.SendStatus(http.StatusOK) })

	authed := func(c fiber.Ctx) error {
		switch c.Get("X-User") {
		case "a":
			lib.ContextSetUID(c, userA)
		case "b":
			lib.ContextSetUID(c, userB)
		}
		return c.Next()
	}
	v1 := app.Group(v1Prefix, ipLimit)
	v1.Get("/items", authed, userLimit, func(c fiber.Ctx) error { return c.SendStatus(http.StatusOK) })

	// User A exhausts apiRateLimit and receives > ipBlockMaxFailures 429s from the
	// shared office IP.
	for i := range apiRateLimit {
		req := httptest.NewRequest(http.MethodGet, v1Prefix+"/items", nil)
		req.RemoteAddr = "198.51.100.30:1234"
		req.Header.Set("X-User", "a")
		res, err := app.Test(req)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		if res.StatusCode != http.StatusOK {
			t.Fatalf("user A req %d: status=%d, want 200", i, res.StatusCode)
		}
	}
	for i := range ipBlockMaxFailures + 5 {
		req := httptest.NewRequest(http.MethodGet, v1Prefix+"/items", nil)
		req.RemoteAddr = "198.51.100.30:1234"
		req.Header.Set("X-User", "a")
		res, err := app.Test(req)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		if res.StatusCode != http.StatusTooManyRequests {
			t.Fatalf("user A excess %d: status=%d, want 429", i, res.StatusCode)
		}
	}

	// User B on the same office IP is unaffected by User A's per-user limit and
	// the IP is NOT banned.
	reqB := httptest.NewRequest(http.MethodGet, v1Prefix+"/items", nil)
	reqB.RemoteAddr = "198.51.100.30:1234"
	reqB.Header.Set("X-User", "b")
	resB, err := app.Test(reqB)
	if err != nil {
		t.Fatal(err)
	}
	resB.Body.Close()
	if resB.StatusCode != http.StatusOK {
		t.Fatalf("user B on same IP: status=%d, want 200", resB.StatusCode)
	}

	healthReq := httptest.NewRequest(http.MethodGet, "/health", nil)
	healthReq.RemoteAddr = "198.51.100.30:1234"
	healthRes, err := app.Test(healthReq)
	if err != nil {
		t.Fatal(err)
	}
	healthRes.Body.Close()
	if healthRes.StatusCode != http.StatusOK {
		t.Fatalf("health on same IP after authed 429s: status=%d, want 200", healthRes.StatusCode)
	}
}
