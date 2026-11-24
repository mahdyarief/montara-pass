package middlewares

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"slices"
	"strings"
	"time"

	"montara-pass/api/internal/lib/apperr"

	"github.com/gofiber/fiber/v3"
	"github.com/gofiber/fiber/v3/middleware/limiter"
)

// IsRateLimitExempt reports whether c's client IP is configured as exempt from
// rate limiting.
func IsRateLimitExempt(c fiber.Ctx, exemptLoopback bool, exemptIPs []string) bool {
	ip := c.IP()
	return slices.Contains(exemptIPs, ip) || (exemptLoopback && (ip == "127.0.0.1" || ip == "::1"))
}

// RateLimit allows each client IP max requests a minute. name keeps this
// limiter's counts apart from another's in a shared store.
func RateLimit(name string, max int, exemptLoopback bool, exemptIPs []string, store Store) fiber.Handler {
	return RateLimitKey(name, max, time.Minute, func(c fiber.Ctx) string {
		if IsRateLimitExempt(c, exemptLoopback, exemptIPs) {
			return ""
		}
		return c.IP()
	}, store)
}

// rateLimitLocalKey is a unique per-limiter c.Locals key so stacked limiters
// do not overwrite each other's computed key.
type rateLimitLocalKey struct{}

// RateLimitKey allows max requests per window for each key that key returns,
// whatever address they come from. A request it returns "" for passes.
func RateLimitKey(name string, max int, window time.Duration, key func(fiber.Ctx) string, store Store) fiber.Handler {
	localKey := new(rateLimitLocalKey)
	limit := limiter.New(limiter.Config{
		Storage: store.storage,
		KeyGenerator: func(c fiber.Ctx) string {
			k, _ := c.Locals(localKey).(string)
			return "ratelimit:" + name + ":" + k
		},
		Max:        max,
		Expiration: window,
		LimitReached: func(c fiber.Ctx) error {
			return apperr.ErrTooManyRequests
		},
	})
	return func(c fiber.Ctx) error {
		k := key(c)
		if k == "" {
			return c.Next()
		}
		c.Locals(localKey, k)
		return limit(c)
	}
}

// RateLimitEmail allows max requests a minute for each email address named in
// a JSON body, whatever address they come from: guessing one account's
// password from many IPs is counted as one client. A request that names no
// email passes.
//
// ponytail: someone flooding an address also slows its owner's sign-in while
// the flood lasts. A lockout that tells the two apart needs a second factor.
func RateLimitEmail(name string, max int, store Store) fiber.Handler {
	return RateLimitKey(name, max, time.Minute, func(c fiber.Ctx) string {
		email := bodyEmail(c)
		if email == "" {
			return ""
		}
		// Hashed, so a body cannot choose the length of the key.
		sum := sha256.Sum256([]byte(email))
		return hex.EncodeToString(sum[:])
	}, store)
}

// bodyEmail is the "email" of a JSON body, as one account spells it.
func bodyEmail(c fiber.Ctx) string {
	var body struct {
		Email string `json:"email"`
	}
	_ = json.Unmarshal(c.Body(), &body)
	return strings.ToLower(strings.TrimSpace(body.Email))
}
