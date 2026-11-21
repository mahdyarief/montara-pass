package middlewares

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gofiber/fiber/v3"

	"montara-pass/api/internal/lib/apperr"
)

// RateLimitKey evaluates its key function once per request (not twice via
// Next + KeyGenerator), skips empty keys, and keeps stacked limiters isolated.
func TestRateLimitKeyCallsKeyOnceAndIsolatesStack(t *testing.T) {
	store := NewStore(nil)
	var firstCalls, secondCalls int

	app := fiber.New(fiber.Config{
		ErrorHandler: func(c fiber.Ctx, err error) error {
			status, msg := apperr.From(err)
			return c.Status(status).SendString(msg)
		},
	})
	app.Use(
		RateLimitKey("first", 2, time.Minute, func(c fiber.Ctx) string {
			firstCalls++
			return c.Get("X-First")
		}, store),
		RateLimitKey("second", 1, time.Minute, func(c fiber.Ctx) string {
			secondCalls++
			return c.Get("X-Second")
		}, store),
	)
	app.Get("/test", func(c fiber.Ctx) error { return c.SendStatus(http.StatusOK) })

	// Empty key skips the limiter cleanly and still evaluates key once.
	req := httptest.NewRequest(http.MethodGet, "/test", nil)
	res, err := app.Test(req)
	if err != nil {
		t.Fatal(err)
	}
	if res.StatusCode != http.StatusOK || firstCalls != 1 || secondCalls != 1 {
		t.Fatalf("empty key: status=%d calls=(%d,%d), want 200 (1,1)", res.StatusCode, firstCalls, secondCalls)
	}

	// Stacked limiters: each key function runs once per request; second hits its limit at 2nd call.
	for i := 1; i <= 2; i++ {
		req := httptest.NewRequest(http.MethodGet, "/test", nil)
		req.Header.Set("X-First", "user-a")
		req.Header.Set("X-Second", "user-b")
		res, err := app.Test(req)
		if err != nil {
			t.Fatal(err)
		}
		want := http.StatusOK
		if i == 2 {
			want = http.StatusTooManyRequests
		}
		if res.StatusCode != want {
			t.Fatalf("req %d: status=%d, want %d", i, res.StatusCode, want)
		}
	}
	if firstCalls != 3 || secondCalls != 3 {
		t.Fatalf("key function called (%d, %d) times across 3 requests, want (3, 3)", firstCalls, secondCalls)
	}
}

