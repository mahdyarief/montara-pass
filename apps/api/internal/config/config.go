package config

import (
	"log"
	"strings"
	"time"
)

// Accepted App.Env values. Only EnvDevelopment enables development-only
// behaviour: the loopback rate-limit exemption and session cookies without
// Secure. The default is EnvProduction, so forgetting ENV fails safe.
const (
	EnvDevelopment = "development"
	EnvStaging     = "staging"
	EnvProduction  = "production"
)

// Edition is the build's edition: EditionCloud (sign-up and sharing) or
// EditionCommunity (one self-hosted user, neither). The Docker build sets it
// with -ldflags; the web-ui image is built for the same one.
var Edition = EditionCloud

const (
	EditionCloud     = "cloud"
	EditionCommunity = "community"
)

// A mistyped -ldflags value stops every binary, cmd/migrate included, before
// it acts as the wrong edition.
func init() {
	if Edition != EditionCloud && Edition != EditionCommunity {
		log.Fatalf("edition must be %s or %s, got %q", EditionCloud, EditionCommunity, Edition)
	}
}

// Community reports whether this is the Community Edition.
func Community() bool {
	return Edition == EditionCommunity
}

// SessionCookieName is the cookie Authula issues on sign-in; the API's
// authorization middleware reads the same cookie.
const SessionCookieName = "authula.session_token"

// AdminSessionCookieName is the session cookie the admin panel's sign-in
// mints instead. Both cookies live on this one origin, so a browser carries
// them together; the request's Origin header says which one a call may use.
const AdminSessionCookieName = "authula.admin_session_token"

// SessionCookieFor answers the session cookie name a request's audience
// uses: the admin panel's when the call is from its origin, the app's
// otherwise. A page cannot forge its Origin header, so it — not the cookie
// jar, which holds both — decides which session a browser request may use.
func SessionCookieFor(adminBaseURL, origin string) string {
	if admin := strings.TrimSuffix(adminBaseURL, "/"); admin != "" && origin == admin {
		return AdminSessionCookieName
	}
	return SessionCookieName
}

type Config struct {
	App     ConfigApp
	DB      ConfigDB
	Auth    ConfigAuth
	Sentry  ConfigSentry
	Redis   ConfigRedis
	Billing ConfigBilling
}

// ConfigBilling configures payments through Lemon Squeezy, Cloud Edition
// only. Without an API key the plans are still listed, but nothing can be
// bought.
type ConfigBilling struct {
	LemonSqueezyAPIKey string
	// The store that sells the plans, by its numeric id.
	LemonSqueezyStoreID string
	// Signs the webhooks; set the same one on the store's webhook.
	LemonSqueezyWebhookSecret string
	// RequirePaidSharing gates sharing an item on a paid plan. It needs
	// payments, so that the plan can be bought.
	RequirePaidSharing bool
	// BorderPay sells the plans priced in IDR, through QRIS. Without an API
	// key those plans are still listed, but nothing can be bought through
	// them.
	BorderPayAPIKey string
	// The verification token of the BorderPay project's webhook, checked on
	// every webhook it POSTs.
	BorderPayWebhookToken string
	// Overrides the API's base URL; tests point it elsewhere.
	BorderPayBaseURL string
	// Where BorderPay sends the browser back once a payment is done: the web
	// app's billing page. Defaults to /billing on the public origin
	// (AUTH_BASE_URL), where the web-ui image serves the app.
	BorderPayReturnURL string
	// CountryHeader names the request header that carries the client's
	// country as two letters (Cloudflare's CF-IPCountry), set by the proxy in
	// front of the API. With it, Indonesia is sold only the IDR plans, through
	// BorderPay, and everywhere else only the others. Empty offers every plan
	// to everyone.
	CountryHeader string
}

// ConfigAuth configures the embedded Authula server. Without a Resend key,
// which only the Community Edition allows, no auth email is sent.
type ConfigAuth struct {
	BaseURL            string
	EmailFrom          string
	ResendAPIKey       string
	GoogleClientID     string
	GoogleClientSecret string
	// OIDC is sign-in through any OpenID Connect provider with discovery.
	OIDC ConfigOIDC
	// AdminBaseURL is the admin panel's public URL; a non-empty value turns
	// OIDC sign-in on for it (the provider's callback is this API's own).
	// Empty: no OIDC for the admin panel.
	AdminBaseURL string
	// DisablePasswordLogin refuses email and password sign-in and everything
	// under /email-password: sign-up, reset, email change. Google, OIDC and
	// passkeys are the ways in. It needs Google or OIDC configured.
	DisablePasswordLogin bool
	// ExtensionIDs are the browser extensions that may sign in with Google
	// or OIDC, comma-separated: Chrome and Edge IDs, Firefox add-on IDs.
	ExtensionIDs string
	// PasskeyRPID is the domain account passkeys are made for. A passkey
	// works on that domain and its subdomains only, so changing it orphans
	// every passkey made before. Defaults to the host of BaseURL.
	PasskeyRPID string
	// Cloudflare Turnstile guards sign-up and password reset. Empty secret
	// turns it off; the hostnames are the ones a token is accepted from.
	TurnstileSecret    string
	TurnstileHostnames string
}

// ConfigOIDC configures OIDC sign-in (Pocket ID or any issuer with
// discovery). An empty Issuer turns it off. The three endpoints are filled
// from the issuer's discovery document at boot. Signing in to the admin
// panel through it makes the account a super user: the provider's client
// restrictions (Pocket ID's allowed groups) decide who that may be.
type ConfigOIDC struct {
	Issuer       string
	ClientID     string
	ClientSecret string
	// Name is what the sign-in button says, e.g. "Pocket ID".
	Name string
	// RequireEmailVerified lets in (and promotes) only a sign-in whose email
	// the provider marked verified.
	RequireEmailVerified bool
	// AutoProvision keeps the account an OIDC sign-in just made for an email
	// no account had. Off, such a sign-in is refused and nothing is kept.
	AutoProvision bool
	// DisablePasswordLogin refuses email and password sign-in while OIDC is
	// configured, so it is the only way in. Kept for OIDC_DISABLE_PASSWORD_LOGIN;
	// ConfigAuth.DisablePasswordLogin also covers Google.
	DisablePasswordLogin bool

	AuthURL     string
	TokenURL    string
	UserInfoURL string
}

// Enabled reports whether OIDC sign-in is configured.
func (o ConfigOIDC) Enabled() bool { return o.Issuer != "" }

// PasswordLogin reports whether email and password sign-in is accepted. It is
// off with DISABLE_PASSWORD_LOGIN, which leaves Google, OIDC and passkeys, or
// with OIDC_DISABLE_PASSWORD_LOGIN while OIDC is configured.
func (c Config) PasswordLogin() bool {
	return !(c.Auth.DisablePasswordLogin || (c.Auth.OIDC.DisablePasswordLogin && c.Auth.OIDC.Enabled()))
}

type ConfigApp struct {
	Env                string
	Debug              bool
	Port               int
	Name               string
	Secret             string
	MigrateOnBoot      bool
	SeedOnBoot         bool
	SuperUserEmail     string
	SuperUserPassword  string
	CORSAllowedOrigins string
	RateLimitExemptIPs string
	TrustedProxies     string
}

type ConfigDB struct {
	DSN          string
	MaxOpenConns int
	MaxIdleConns int
	MaxIdleTime  time.Duration
}

// ConfigRedis points at the Redis the rate limiter and the idempotency
// middleware share between replicas. Without a URL they keep their state in
// this process's memory.
type ConfigRedis struct {
	URL string
}

type ConfigSentry struct {
	Dsn string
}
