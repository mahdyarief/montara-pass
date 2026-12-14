package main

import (
	"context"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"time"

	fiberadapter "github.com/Authula/authula/adapters/fiber"
	"github.com/gofiber/fiber/v3"

	"montara-pass/api/internal/app"
	"montara-pass/api/internal/config"
	"montara-pass/api/internal/handlers"
	"montara-pass/api/internal/lib"
	"montara-pass/api/internal/lib/apperr"
	"montara-pass/api/internal/middlewares"
	"montara-pass/api/internal/models"
)

// v1Prefix scopes every endpoint: the API lives on its own origin (e.g.
// api.example.com), so no path prefix separates it from a web app.
const v1Prefix = "/v1"

// Request budgets per minute. Tight per IP on unauthenticated auth-guessing
// routes, NAT-safe per IP on session/refresh routes and the public /v1 safety
// ceiling, and per authenticated user ID on /v1 endpoints.
const (
	authRateLimit        = 30
	authSessionRateLimit = 600
	authEmailRateLimit   = 10
	apiRateLimit         = 120
	apiIPRateLimit       = 1200
	publicKeyRateLimit   = 20
	// Registering a passkey checks the account password.
	passkeyRegisterRateLimit = 10
)

// totpRateLimit is how many TOTP codes one account may try in totpRateWindow,
// from any number of pending tokens and IPs.
//
// ponytail: a guess at a 6-digit code (±1 step) wins 3 times in 10^6, so this
// caps a password holder at about 0.26 wins a year; lock the account after
// repeated failures if that is too many.
const (
	totpRateLimit  = 10
	totpRateWindow = time.Hour
)

// An IP that fails ipBlockMaxFailures times, each less than ipBlockWindow
// after the last, is shut out of the API for ipBlockFor.
const (
	ipBlockMaxFailures = 20
	ipBlockWindow      = 15 * time.Minute
	ipBlockFor         = time.Hour
)

// guessPaths are the routes where a 401 or 403 means a wrong password or
// code: what someone guessing them gets.
var guessPaths = []string{
	authBasePath + "/email-password/sign-in",
	authBasePath + "/totp/verify",
	authBasePath + "/totp/verify-backup-code",
	authBasePath + "/totp/enable",
	authBasePath + "/totp/disable",
	authBasePath + "/email-password/request-email-change",
	// Adding a passkey checks the account password first.
	v1Prefix + "/passkeys/register/begin",
}

// normalizePath lowercases a request path and strips all trailing slashes so
// Fiber's path matching cannot be bypassed via mixed case or repeated slashes.
func normalizePath(path string) string {
	return strings.ToLower(strings.TrimRight(path, "/"))
}

func isAuthSessionPath(path string) bool {
	trimmed := normalizePath(path)
	return trimmed == authBasePath+"/me" || trimmed == authBasePath+"/token/refresh"
}

func isAbuseLimitPath(method, path string) bool {
	return path == v1Prefix+"/passkeys/register/begin" ||
		path == v1Prefix+"/keys/public" ||
		(method == fiber.MethodPut && path == v1Prefix+"/keys")
}

// failedAttempt reports whether a request counts against its IP: a wrong
// password, code or sign-in link, or running into an unauthenticated or
// abuse-guarded rate limiter. Authenticated /v1/* traffic bursts hitting 429 do
// not ban the office IP, and an expired access token's 401 elsewhere is a
// client refreshing, not guessing.
func failedAttempt(c fiber.Ctx, status int) bool {
	path := normalizePath(c.Path())
	switch status {
	case http.StatusTooManyRequests:
		if _, err := lib.ContextGetUID(c); err == nil && !isAbuseLimitPath(c.Method(), path) {
			return false
		}
		return true
	case http.StatusUnauthorized, http.StatusForbidden:
		return slices.Contains(guessPaths, path) || strings.HasPrefix(path, authBasePath+"/magic-link/") ||
			// A wrong account password on a master password change.
			(c.Method() == fiber.MethodPut && path == v1Prefix+"/keys")
	}
	return false
}

func authLimiters(exemptLoopback bool, exemptIPs []string, store middlewares.Store) (guess, session fiber.Handler) {
	guess = middlewares.RateLimitKey("auth", authRateLimit, time.Minute, func(c fiber.Ctx) string {
		if middlewares.IsRateLimitExempt(c, exemptLoopback, exemptIPs) || isAuthSessionPath(c.Path()) {
			return ""
		}
		return c.IP()
	}, store)
	session = middlewares.RateLimitKey("auth-session", authSessionRateLimit, time.Minute, func(c fiber.Ctx) string {
		if middlewares.IsRateLimitExempt(c, exemptLoopback, exemptIPs) || !isAuthSessionPath(c.Path()) {
			return ""
		}
		return c.IP()
	}, store)
	return guess, session
}

func apiLimiters(exemptLoopback bool, exemptIPs []string, store middlewares.Store) (ipLimit, userLimit fiber.Handler) {
	ipLimit = middlewares.RateLimit("api-ip", apiIPRateLimit, exemptLoopback, exemptIPs, store)
	userLimit = middlewares.RateLimitKey("api", apiRateLimit, time.Minute, func(c fiber.Ctx) string {
		if middlewares.IsRateLimitExempt(c, exemptLoopback, exemptIPs) {
			return ""
		}
		uid, err := lib.ContextGetUID(c)
		if err != nil {
			return ""
		}
		return uid.String()
	}, store)
	return ipLimit, userLimit
}

func routes(r *fiber.App, app *app.Application) {
	h := handlers.New(app)
	m := middlewares.New(app)

	// Counts, blocks, idempotent answers and their locks: in Redis when there
	// is one, so replicas share them, and in memory otherwise.
	store := middlewares.NewStore(app.Redis)

	exemptLoopback := app.Config.App.Env == config.EnvDevelopment
	exemptIPs := splitCSV(app.Config.App.RateLimitExemptIPs)

	// First, so a blocked IP reaches nothing else of the API, and every
	// limiter's 429 below is seen. The KV is the application's, so a block a
	// super user's handler writes is the one this answers 403 on.
	kv := app.IPKV
	if kv == nil {
		kv = middlewares.NewIPKV(store)
	}
	r.Use("/", middlewares.IPBlock(middlewares.IPBlockConfig{
		MaxFailures: ipBlockMaxFailures,
		Window:      ipBlockWindow,
		BlockFor:    ipBlockFor,
		Failed:      failedAttempt,
		Exempt: func(ip string) bool {
			return slices.Contains(exemptIPs, ip) || (exemptLoopback && (ip == "127.0.0.1" || ip == "::1"))
		},
		OnBlock: func(ip string, until time.Time, failures int) {
			// The block takes hold through the KV; the record is kept for the
			// super user's list, and never stands between them and an answer.
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			reason := fmt.Sprintf("%d failed requests in %s", failures, ipBlockWindow)
			if _, err := app.Repositories.IPBlock.Create(ctx, ip, models.IPBlockAuto, reason, &until); err != nil {
				app.Logger.Warn("record blocked ip", "ip", ip, "error", err)
			}
		},
	}, kv, app.Logger))

	// The API owns its whole origin; the UIs and the extension call it
	// cross-origin.
	r.Get("/health", h.Health.Check)

	// Authula: email & password, Google OAuth2 and magic-link sign-in,
	// plus GET /me and POST /sign-out, all under authBasePath. The limiter
	// guards password guessing and sign-in/reset email flooding.

	// DISABLE_PASSWORD_LOGIN (or OIDC_DISABLE_PASSWORD_LOGIN with OIDC
	// configured): Google, OIDC and passkeys are the only ways in, so the
	// email-password and magic-link routes answer as if they did not exist. A
	// route guard rather than turning the plugin off: the super user seeder
	// still sets its password through it.
	if !app.Config.PasswordLogin() {
		gone := func(fiber.Ctx) error { return apperr.ErrNotFound }
		r.Use(authBasePath+"/email-password", gone)
		r.Use(authBasePath+"/magic-link", gone)
	}

	authGuessLimit, authSessionLimit := authLimiters(exemptLoopback, exemptIPs, store)
	r.Use(authBasePath,
		sessionAudience(app.Config.Auth.AdminBaseURL),
		authGuessLimit,
		authSessionLimit,
		middlewares.RateLimitEmail("auth-email", authEmailRateLimit, store),
		rejectConflictingTOTPToken(),
		middlewares.RateLimitKey("totp", totpRateLimit, totpRateWindow, totpVerifyUser(app.Auth, m), store),
		requirePassword(app.Auth, m, app.Config.PasswordLogin()),
		requireTurnstile(app.Config.Auth.TurnstileSecret, splitCSV(app.Config.Auth.TurnstileHostnames), m, app.Auth),
		fiberadapter.New(fiberadapter.Config{Handler: app.Auth.Handler()}),
	)

	apiIPLimit, apiUserLimit := apiLimiters(exemptLoopback, exemptIPs, store)
	v1 := r.Group(v1Prefix, apiIPLimit)

	// A write that carries an Idempotency-Key is run once, however often it
	// is sent. It needs the user, so it goes after Authorization.
	once := middlewares.Idempotency(store)

	// The end-to-end encrypted vault: everything below needs a signed-in
	// user, and every payload is ciphertext the server cannot read.
	keys := v1.Group("/keys", m.Authorization, apiUserLimit, once)
	keys.Get("/", h.Key.Get)
	keys.Post("/", h.Key.Create)
	keys.Put("/", h.Key.UpdateKDF)

	folders := v1.Group("/folders", m.Authorization, apiUserLimit, once)
	folders.Get("/", h.Folder.List)
	folders.Post("/", h.Folder.Create)
	folders.Put("/:id", h.Folder.Update)
	folders.Delete("/:id", h.Folder.Delete)

	items := v1.Group("/items", m.Authorization, apiUserLimit, once)
	items.Get("/", h.Item.List)
	items.Get("/counts", h.Item.Counts)
	items.Post("/", h.Item.Create)
	items.Post("/import", h.Item.Import)
	items.Get("/:id", h.Item.Get)
	items.Put("/:id", h.Item.Update)
	items.Delete("/:id", h.Item.Delete)
	items.Put("/:id/restore", h.Item.Restore)
	items.Delete("/:id/force", h.Item.DeletePermanently)
	items.Put("/:id/placement", h.Item.SetPlacement)
	items.Put("/:id/used", h.Item.MarkUsed)

	// The blocked IPs: the auto-block records what it blocks, and a super
	// user sees the list and blocks or lets an IP through by hand. The
	// middleware enforces; these keep the record and the store in step.
	v1.Get("/me/role", m.Authorization, apiUserLimit, h.Me.Role)
	// The zone the clock shows; GET /me answers it as time_zone.
	v1.Put("/me/time-zone", m.Authorization, apiUserLimit, h.Me.SetTimeZone)
	// The signed-in user's activity log: sign-ins and what was done to items.
	v1.Get("/activity", m.Authorization, apiUserLimit, h.Activity.List)
	// Passkeys on the account: signing in with one is under authBasePath
	// (cmd/api/passkey.go); these list, register and remove them.
	passkeys := v1.Group("/passkeys", m.Authorization, apiUserLimit)
	passkeys.Get("/", h.Passkey.List)
	passkeys.Post("/register/begin", middlewares.RateLimit("passkey-register", passkeyRegisterRateLimit, exemptLoopback, exemptIPs, store), h.Passkey.RegisterBegin)
	passkeys.Post("/register/finish", h.Passkey.RegisterFinish)
	passkeys.Delete("/:id", h.Passkey.Delete)
	// The devices signed in to the account, and signing them out.
	sessions := v1.Group("/sessions", m.Authorization, apiUserLimit)
	sessions.Get("/", h.Session.List)
	sessions.Delete("/", h.Session.RevokeOthers)
	sessions.Delete("/:id", h.Session.Revoke)
	blocks := v1.Group("/ip-blocks", m.Authorization, apiUserLimit, m.SuperUser)
	blocks.Get("/", h.IPBlock.List)
	blocks.Post("/", once, h.IPBlock.Create)
	blocks.Delete("/:id", h.IPBlock.Destroy)

	// Cloud Edition only. The Community Edition has one user, so nobody to
	// share with, and takes no payments.
	if !config.Community() {
		// Sharing: looking up a recipient's public key, the item's members,
		// and rotating its key once a member is gone.
		keys.Get("/public", middlewares.RateLimit("public-key", publicKeyRateLimit, exemptLoopback, exemptIPs, store), h.Key.PublicKey)
		items.Put("/:id/key", h.Item.RotateKey)
		items.Get("/:id/members", h.Item.Members)
		items.Post("/:id/members", h.Item.Share)
		items.Put("/:id/members/:userId", h.Item.SetMemberRole)
		items.Delete("/:id/members/:userId", h.Item.RemoveMember)
		// Every shared item with its members, for the Manage sharing page.
		v1.Get("/sharing", m.Authorization, apiUserLimit, h.Item.Shared)

		// Billing. The plans are public, for the website; they are the Lemon
		// Squeezy store's catalog, which a super user syncs at once after
		// changing it, and a super user sees what customers bought. Subscribing and
		// buying need a signed-in user account; Lemon Squeezy reports what
		// was paid, and its customer portal is where a subscription is
		// cancelled.
		plans := v1.Group("/plans")
		plans.Get("/", h.Billing.ListPlans)
		plans.Get("/all", m.Authorization, apiUserLimit, m.SuperUser, h.Billing.ListAllPlans)
		plans.Post("/", m.Authorization, apiUserLimit, m.SuperUser, h.Billing.CreatePlan)
		plans.Put("/:id", m.Authorization, apiUserLimit, m.SuperUser, h.Billing.UpdatePlan)
		plans.Delete("/:id", m.Authorization, apiUserLimit, m.SuperUser, h.Billing.DeletePlan)
		plans.Post("/sync", m.Authorization, apiUserLimit, m.SuperUser, h.Billing.SyncPlans)

		planPrices := v1.Group("/plan-prices", m.Authorization, apiUserLimit, m.SuperUser)
		planPrices.Get("/", h.Billing.ListPlanPrices)
		planPrices.Post("/", h.Billing.CreatePlanPrice)
		planPrices.Put("/:id", h.Billing.UpdatePlanPrice)
		planPrices.Delete("/:id", h.Billing.DeletePlanPrice)

		// Every customer's subscriptions and purchases, for a super user.
		v1.Get("/subscriptions", m.Authorization, apiUserLimit, m.SuperUser, h.Billing.ListSubscriptions)
		// Lemon Squeezy's word on each subscription, for a missed webhook.
		v1.Post("/subscriptions/sync", m.Authorization, apiUserLimit, m.SuperUser, h.Billing.SyncSubscriptions)
		v1.Get("/purchases", m.Authorization, apiUserLimit, m.SuperUser, h.Billing.ListPurchases)
		// The counts on the admin's dashboard.
		v1.Get("/stats", m.Authorization, apiUserLimit, m.SuperUser, h.Billing.Stats)
		// The customer accounts, the most recently active first.
		v1.Get("/users", m.Authorization, apiUserLimit, m.SuperUser, h.Billing.ListCustomers)

		billing := v1.Group("/billing")
		billing.Get("/", m.Authorization, apiUserLimit, h.Billing.Overview)
		billing.Post("/subscriptions", m.Authorization, apiUserLimit, once, h.Billing.Subscribe)
		billing.Post("/purchases", m.Authorization, apiUserLimit, once, h.Billing.Buy)
		billing.Get("/portal", m.Authorization, apiUserLimit, h.Billing.Portal)
		billing.Post("/lemonsqueezy/webhook", h.Billing.LemonSqueezyWebhook)
		billing.Post("/borderpay/webhook", h.Billing.BorderPayWebhook)
	}

	// An unknown path answers JSON, in the API's own envelope. Registered
	// last, so every real route matches first.
	r.Use("/", func(c fiber.Ctx) error {
		return apperr.ErrNotFound
	})
}
