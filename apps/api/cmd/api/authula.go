package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"

	"github.com/gofiber/fiber/v3"
	"github.com/google/uuid"

	authula "github.com/Authula/authula"
	authulaconfig "github.com/Authula/authula/config"
	authulamodels "github.com/Authula/authula/models"
	bearerplugin "github.com/Authula/authula/plugins/bearer"
	emailplugin "github.com/Authula/authula/plugins/email"
	emailpasswordplugin "github.com/Authula/authula/plugins/email-password"
	emailpasswordplugintypes "github.com/Authula/authula/plugins/email-password/types"
	emailplugintypes "github.com/Authula/authula/plugins/email/types"
	jwtplugin "github.com/Authula/authula/plugins/jwt"
	jwtrepositories "github.com/Authula/authula/plugins/jwt/repositories"
	jwtservices "github.com/Authula/authula/plugins/jwt/services"
	jwtplugintypes "github.com/Authula/authula/plugins/jwt/types"
	magiclinkplugin "github.com/Authula/authula/plugins/magic-link"
	magiclinkplugintypes "github.com/Authula/authula/plugins/magic-link/types"
	oauth2plugin "github.com/Authula/authula/plugins/oauth2"
	oauth2plugintypes "github.com/Authula/authula/plugins/oauth2/types"
	sessionplugin "github.com/Authula/authula/plugins/session"
	totpplugin "github.com/Authula/authula/plugins/totp"
	totpconstants "github.com/Authula/authula/plugins/totp/constants"
	totprepository "github.com/Authula/authula/plugins/totp/repository"
	totpservices "github.com/Authula/authula/plugins/totp/services"
	totpplugintypes "github.com/Authula/authula/plugins/totp/types"
	authulaservices "github.com/Authula/authula/services"

	"montara-pass/api/internal/app"
	"montara-pass/api/internal/config"
	"montara-pass/api/internal/handlers"
	"montara-pass/api/internal/lib/apperr"
	"montara-pass/api/internal/lib/constant"
	"montara-pass/api/internal/middlewares"
	"montara-pass/api/internal/models"
	"montara-pass/api/internal/repositories"
)

// authBasePath is where the Authula handler is mounted on the Fiber app;
// every Authula route (and route mapping below) lives under it.
const authBasePath = v1Prefix + "/auth"

var (
	sessionAuth         = sessionplugin.HookIDSessionAuth.String()
	sessionAuthOptional = sessionplugin.HookIDSessionAuthOptional.String()
	bearerAuthOptional  = bearerplugin.HookIDBearerAuthOptional.String()
	totpIntercept       = totpplugin.HookIDTOTPIntercept.String()
)

// authRouteMappings attaches auth capabilities to Authula's routes. Paths
// are relative to authBasePath. Sign-in style routes take an optional session
// so an already signed-in user is recognised, and stop at the TOTP step for a
// user who turned it on; account routes require either a bearer access token
// or a session: the optional bearer check runs first and the session check
// stands down once it has identified the caller. The TOTP verify routes have
// no mapping: they are answered with the pending token, by a signed-out caller.
var authRouteMappings = []authulamodels.RouteMapping{
	{
		Paths:   []string{"GET:/me", "POST:/sign-out", "POST:/token"},
		Plugins: []string{bearerAuthOptional, sessionAuth},
	},
	{
		Paths: []string{
			"POST:/email-password/sign-up",
			"POST:/email-password/sign-in",
			"GET:/email-password/verify-email",
			"POST:/email-password/request-password-reset",
			"POST:/email-password/change-password",
			"/magic-link/*",
		},
		Plugins: []string{sessionAuthOptional, totpIntercept},
	},
	// A redirect sign-in takes no session: Authula would turn one signed in
	// already into a Link, and attach the Google or OIDC account to whoever
	// that browser was signed in as.
	{
		Paths:   []string{"/oauth2/*"},
		Plugins: []string{totpIntercept},
	},
	{
		Paths: []string{
			"POST:/email-password/send-email-verification",
			"POST:/email-password/request-email-change",
			"POST:/totp/enable",
			"POST:/totp/disable",
		},
		Plugins: []string{bearerAuthOptional, sessionAuth},
	},
}

// authSchema is the PostgreSQL schema holding Authula's tables. It keeps them
// apart from the application's own, which include a "users" mirror of the
// same name (see migration 000002, which also creates the schema).
const authSchema = "authula"

// authDSN points Authula's connections at authSchema, in UTC. Its driver
// (lib/pq) passes both to the server as session defaults. Authula keeps its
// times in timestamp columns without a zone and reads them back as UTC, so a
// server in another zone would shift every one: sign-in times among them,
// which decide whether a sign-in is recent (handlers.ReverifyAccount).
func authDSN(dsn string) string {
	u, err := url.Parse(dsn)
	if err != nil || u.Scheme == "" {
		// Not a URL, so a key/value DSN.
		return dsn + " search_path=" + authSchema + " timezone=UTC"
	}
	q := u.Query()
	q.Set("search_path", authSchema)
	q.Set("timezone", "UTC")
	u.RawQuery = q.Encode()
	return u.String()
}

// mirrorUser returns the function that copies an Authula user into the public
// users table. It is an Authula service hook, which carries no context.
func mirrorUser(repo *repositories.UserRepository) func(*authulamodels.User) error {
	return func(u *authulamodels.User) error {
		id, err := uuid.Parse(u.ID)
		if err != nil {
			return err
		}

		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()

		return repo.Upsert(ctx, models.User{
			Base:  models.Base{ID: id},
			Name:  u.Name,
			Email: u.Email,
			Image: u.Image,
		})
	}
}

// recordSignIn returns the session hook that notes every sign-in in the
// activity log, with where it came from: each way in (a password, a magic
// link, Google, the TOTP step) ends in a new session. It is an Authula
// service hook, which carries no context; Authula only logs its error, so a
// row that cannot be written never stands in the way of a sign-in.
func recordSignIn(repo *repositories.ActivityRepository) func(*authulamodels.Session) error {
	return func(s *authulamodels.Session) error {
		id, err := uuid.Parse(s.UserID)
		if err != nil {
			return err
		}

		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()

		entry := repositories.ActivityEntry{ActorID: id, Action: models.ActivitySignIn}
		if s.IPAddress != nil {
			entry.IP = *s.IPAddress
		}
		if s.UserAgent != nil {
			entry.UserAgent = *s.UserAgent
		}
		return repo.Record(ctx, entry)
	}
}

// addTokensToResponse adds the token pair the jwt plugin minted for a
// successful sign-in to the JSON body the sign-in handler already wrote,
// with the access token's expiry. A sign-in that answers with a redirect
// (Google with redirect_to) has no JSON body and is left alone.
func addTokensToResponse(reqCtx *authulamodels.RequestContext) error {
	access, _ := reqCtx.Values[jwtplugintypes.JWTTokenTypeAccess.String()].(string)
	if access == "" {
		return nil
	}

	// The token was minted just now, so it expires accessTokenTTL from now,
	// give or take the second it took.
	return addToResponse(reqCtx, map[string]any{
		"access_token":  access,
		"refresh_token": reqCtx.Values[jwtplugintypes.JWTTokenTypeRefresh.String()],
		"expires_at":    time.Now().Add(accessTokenTTL).UTC().Truncate(time.Second),
		"expires_in":    int64(accessTokenTTL.Seconds()),
	})
}

// addToResponse sets fields of the JSON object a handler already wrote. A
// response that is not one is left alone.
func addToResponse(reqCtx *authulamodels.RequestContext, fields map[string]any) error {
	var body map[string]json.RawMessage
	if err := json.Unmarshal(reqCtx.ResponseBody, &body); err != nil || body == nil {
		return nil
	}

	var err error
	for key, value := range fields {
		if body[key], err = json.Marshal(value); err != nil {
			return err
		}
	}

	reqCtx.ResponseBody, err = json.Marshal(body)
	return err
}

// totpTokenHeader carries the TOTP pending token back to /totp/verify and
// /totp/verify-backup-code. The totp plugin keeps that token in a cookie, which
// neither the extension (it omits credentials) nor the web app on another
// origin sends.
const totpTokenHeader = "X-TOTP-Token"

// addTOTPTokenToResponse copies the pending token the totp plugin set as a
// cookie, when a sign-in stopped at the TOTP step or /totp/enable began, into
// the body as totp_token. Verifying deletes the cookie with an empty value,
// which is skipped.
func addTOTPTokenToResponse(reqCtx *authulamodels.RequestContext) error {
	for _, line := range reqCtx.ResponseWriter.Header().Values("Set-Cookie") {
		c, err := http.ParseSetCookie(line)
		if err == nil && c.Name == totpconstants.CookieTOTPPending && c.Value != "" {
			return addToResponse(reqCtx, map[string]any{"totp_token": c.Value})
		}
	}
	return nil
}

// isTOTPVerify reports whether a request answers the TOTP step, with a code
// or with a backup code.
func isTOTPVerify(reqCtx *authulamodels.RequestContext) bool {
	path := normalizePath(reqCtx.Path)
	return reqCtx.Method == http.MethodPost &&
		(path == authBasePath+"/totp/verify" || path == authBasePath+"/totp/verify-backup-code")
}

// resolveTOTPPendingTokenFromHTTP resolves the single TOTP pending token from
// the authula.totp_pending cookie or X-TOTP-Token header. It reports conflict
// when duplicate differing cookies are present or when both the cookie (even
// empty) and X-TOTP-Token are present with different values.
func resolveTOTPPendingTokenFromHTTP(r *http.Request) (token string, conflict bool) {
	cookies := r.CookiesNamed(totpconstants.CookieTOTPPending)
	header := r.Header.Get(totpTokenHeader)
	if len(cookies) > 1 {
		for _, c := range cookies[1:] {
			if c.Value != cookies[0].Value {
				return "", true
			}
		}
	}
	if len(cookies) > 0 {
		if header != "" && cookies[0].Value != header {
			return "", true
		}
		return cookies[0].Value, false
	}
	return header, false
}

// resolveTOTPPendingTokenFromFiber mirrors resolveTOTPPendingTokenFromHTTP for
// Fiber middleware so rate limiting and Authula always inspect the same token.
func resolveTOTPPendingTokenFromFiber(c fiber.Ctx) (token string, conflict bool) {
	var (
		cookieVal     string
		cookiePresent bool
		dupConflict   bool
	)
	c.Request().Header.VisitAllCookie(func(k, v []byte) {
		if string(k) != totpconstants.CookieTOTPPending {
			return
		}
		val := string(v)
		if !cookiePresent {
			cookiePresent = true
			cookieVal = val
		} else if val != cookieVal {
			dupConflict = true
		}
	})
	if dupConflict {
		return "", true
	}
	header := c.Get(totpTokenHeader)
	if cookiePresent {
		if header != "" && cookieVal != header {
			return "", true
		}
		return cookieVal, false
	}
	return header, false
}

// rejectConflictingTOTPToken returns 400 before the TOTP rate limiter whenever
// a request supplies conflicting X-TOTP-Token and authula.totp_pending cookie
// values (including an empty cookie paired with a non-empty header).
func rejectConflictingTOTPToken() fiber.Handler {
	return func(c fiber.Ctx) error {
		if c.Method() != fiber.MethodPost {
			return c.Next()
		}
		path := normalizePath(c.Path())
		if !(strings.HasPrefix(path, authBasePath+"/totp/verify") ||
			strings.HasPrefix(path, authBasePath+passkeySecondFactorPath+"/")) {
			return c.Next()
		}
		if _, conflict := resolveTOTPPendingTokenFromFiber(c); conflict {
			return apperr.New(apperr.KindBadRequest, "conflicting totp pending token")
		}
		return c.Next()
	}
}

// totpTokenToCookie hands a pending token sent in totpTokenHeader to the totp
// plugin as the cookie it reads. Rejects conflicting header/cookie pairs with
// 400 and only calls AddCookie when no authula.totp_pending cookie is present.
func totpTokenToCookie(reqCtx *authulamodels.RequestContext) error {
	token, conflict := resolveTOTPPendingTokenFromHTTP(reqCtx.Request)
	if conflict {
		reqCtx.SetJSONResponse(http.StatusBadRequest, map[string]any{"message": "conflicting totp pending token"})
		reqCtx.Handled = true
		return nil
	}
	if token == "" {
		return nil
	}
	if _, err := reqCtx.Request.Cookie(totpconstants.CookieTOTPPending); errors.Is(err, http.ErrNoCookie) {
		reqCtx.Request.AddCookie(&http.Cookie{Name: totpconstants.CookieTOTPPending, Value: token})
	}
	return nil
}

// stripTOTPTrustDevice removes any trust_device field (matched case-insensitively,
// matching Go's encoding/json struct decoding) from TOTP verification bodies so
// long-lived sliding totp_trusted cookies can never be minted.
func stripTOTPTrustDevice(reqCtx *authulamodels.RequestContext) error {
	if reqCtx.Request == nil || reqCtx.Request.Body == nil {
		return nil
	}
	raw, err := io.ReadAll(reqCtx.Request.Body)
	_ = reqCtx.Request.Body.Close()
	if err != nil {
		return err
	}
	var body map[string]json.RawMessage
	if err := json.Unmarshal(raw, &body); err == nil && body != nil {
		changed := false
		for k := range body {
			if strings.EqualFold(k, "trust_device") {
				delete(body, k)
				changed = true
			}
		}
		if changed {
			if rewritten, err := json.Marshal(body); err == nil {
				raw = rewritten
			}
		}
	}
	reqCtx.Request.Body = io.NopCloser(bytes.NewReader(raw))
	reqCtx.Request.ContentLength = int64(len(raw))
	return nil
}

// totpVerifyUser returns, for a request answering the TOTP step (with a code,
// or with a passkey in its place) or disabling TOTP, the user the attempt
// targets, so attempts are counted per account however many tokens and IPs
// they come from; "" for any other request.
func totpVerifyUser(auth *authula.Auth, m *middlewares.Middlewares) func(fiber.Ctx) string {
	tokens := auth.ServiceRegistry.Get(authulamodels.ServiceToken.String()).(authulaservices.TokenService)
	verifications := auth.ServiceRegistry.Get(authulamodels.ServiceVerification.String()).(authulaservices.VerificationService)

	return totpRateLimitKey(
		func(c fiber.Ctx) string {
			if m == nil {
				return ""
			}
			return m.UserID(c)
		},
		func(ctx context.Context, token string) string {
			v, err := verifications.GetByToken(ctx, tokens.Hash(token))
			if err != nil || v == nil || v.UserID == nil {
				return ""
			}
			return *v.UserID
		},
	)
}

func totpRateLimitKey(signedInUser func(fiber.Ctx) string, pendingUser func(context.Context, string) string) func(fiber.Ctx) string {
	return func(c fiber.Ctx) string {
		if c.Method() != fiber.MethodPost {
			return ""
		}
		path := normalizePath(c.Path())
		if path == authBasePath+"/totp/disable" {
			return signedInUser(c)
		}
		if !(strings.HasPrefix(path, authBasePath+"/totp/verify") ||
			strings.HasPrefix(path, authBasePath+passkeySecondFactorPath+"/")) {
			return ""
		}
		token, conflict := resolveTOTPPendingTokenFromFiber(c)
		if conflict || token == "" {
			return ""
		}
		return pendingUser(c.Context(), token)
	}
}

// passwordPaths are the account changes that take the account password:
// turning TOTP on or off, and moving the account to another email address,
// whose confirmation goes to the new one.
var passwordPaths = []string{
	authBasePath + "/totp/enable",
	authBasePath + "/totp/disable",
	authBasePath + "/email-password/request-email-change",
}

// requirePassword returns the middleware that asks for the account password,
// as {"password"} in the body, before an account change (passwordPaths): an
// access token alone must not be enough to lock the owner out, to drop the
// second step, or to move the account where a password reset can follow it.
// Turning TOTP off also takes {"code"}: a code from the authenticator app or
// a backup code, so a phished password does not remove the step it guards.
// It answers 403, not 401, which the clients would take for a dead session.
//
// It runs in front of Authula, on the body Fiber keeps, because an Authula
// hook that read the body would leave its handler none. A caller nobody
// identified is refused here with 401, whatever Authula's route mapping says.
//
// ponytail: a wrong code here is counted by the IP block, not per account
// as at sign-in; guessing it already takes the password and a live session.
func requirePassword(auth *authula.Auth, m *middlewares.Middlewares, passwordLogin bool) fiber.Handler {
	totp := totprepository.NewTOTPRepository(auth.DB())

	return func(c fiber.Ctx) error {
		path := normalizePath(c.Path())
		if c.Method() != fiber.MethodPost || !slices.Contains(passwordPaths, path) {
			return c.Next()
		}
		userID, sessionID := m.Session(c)
		if userID == "" {
			return apperr.ErrUnauthorized
		}
		if err := requireVerifiedEmail(c.Context(), auth.CoreServices().UserService.GetByID, userID); err != nil {
			return err
		}

		var body struct {
			Password string `json:"password"`
			Code     string `json:"code"`
		}
		_ = json.Unmarshal(c.Body(), &body)

		if err := handlers.ReverifyAccount(c.Context(), auth, passwordLogin, userID, sessionID, body.Password, apperr.New(apperr.KindForbidden, "incorrect password")); err != nil {
			return err
		}
		if path == authBasePath+"/totp/disable" {
			ok, err := totpCodeMatches(c.Context(), auth, totp, userID, body.Code)
			if err != nil {
				return err
			}
			if !ok {
				return apperr.New(apperr.KindForbidden, "incorrect code")
			}
		}
		return c.Next()
	}
}

// requireVerifiedEmail refuses account-security mutations from sessions whose
// email address has not been verified yet.
func requireVerifiedEmail(ctx context.Context, getUser func(context.Context, string) (*authulamodels.User, error), userID string) error {
	u, err := getUser(ctx, userID)
	if err != nil {
		return err
	}
	if u == nil {
		return apperr.ErrUnauthorized
	}
	if !u.EmailVerified {
		return apperr.New(apperr.KindForbidden, "email address must be verified first")
	}
	return nil
}

// isEmailPasswordSignIn matches POST /email-password/sign-in.
func isEmailPasswordSignIn(reqCtx *authulamodels.RequestContext) bool {
	return reqCtx.Method == http.MethodPost && reqCtx.Path == authBasePath+"/email-password/sign-in"
}

// refuseUnverifiedSignIn stops an email-password sign-in whose account has not
// verified its email yet, deleting the session Authula created before any TOTP
// intercept, cookie, or JWT is issued.
func refuseUnverifiedSignIn(auth *authula.Auth) func(*authulamodels.RequestContext) error {
	return refuseUnverifiedSignInWith(
		func(ctx context.Context, id string) (*authulamodels.User, error) {
			return auth.CoreServices().UserService.GetByID(ctx, id)
		},
		func(ctx context.Context, sessionID string) error {
			return auth.CoreServices().SessionService.Delete(ctx, sessionID)
		},
	)
}

func refuseUnverifiedSignInWith(
	getUser func(context.Context, string) (*authulamodels.User, error),
	deleteSession func(context.Context, string) error,
) func(*authulamodels.RequestContext) error {
	return func(reqCtx *authulamodels.RequestContext) error {
		if reqCtx.Handled || reqCtx.Actor == nil || reqCtx.Actor.Type != authulamodels.ActorUser {
			return nil
		}
		ctx := reqCtx.Request.Context()
		sessionID, _ := reqCtx.Values[authulamodels.ContextSessionID.String()].(string)

		clearSignIn := func() {
			delete(reqCtx.Values, authulamodels.ContextAuthSuccess.String())
			delete(reqCtx.Values, authulamodels.ContextSessionID.String())
			delete(reqCtx.Values, authulamodels.ContextSessionToken.String())
			delete(reqCtx.Values, authulamodels.ContextAuthIdempotentSkipTokensMint.String())
		}

		u, err := getUser(ctx, reqCtx.Actor.ID)
		if err != nil {
			if sessionID != "" {
				_ = deleteSession(ctx, sessionID)
			}
			clearSignIn()
			reqCtx.SetJSONResponse(http.StatusInternalServerError, map[string]any{"message": "failed to verify account status"})
			reqCtx.Handled = true
			return err
		}
		if u != nil && u.EmailVerified {
			return nil
		}

		var delErr error
		if sessionID != "" {
			delErr = deleteSession(ctx, sessionID)
		}
		clearSignIn()
		reqCtx.SetJSONResponse(http.StatusForbidden, map[string]any{"message": "email address must be verified before signing in"})
		reqCtx.Handled = true
		return delErr
	}
}

// isUndefinedTableErr reports whether an error came from a missing optional
// Authula plugin table (for example, trusted_devices or totp in minimal tests).
func isUndefinedTableErr(err error) bool {
	if err == nil {
		return false
	}
	msg := err.Error()
	return strings.Contains(msg, "does not exist") || strings.Contains(msg, "no such table")
}

// deleteTOTPTrustedDevices removes all trusted-device bypass rows for userID.
func deleteTOTPTrustedDevices(ctx context.Context, auth *authula.Auth, userID string) error {
	if err := totprepository.NewTOTPRepository(auth.DB()).DeleteTrustedDevicesByUserID(ctx, userID); err != nil && !isUndefinedTableErr(err) {
		return err
	}
	return nil
}

// scrubUnverifiedAccount invalidates any sessions, unverified email-password
// credential, TOTP enrollment, and trusted-device rows left on an unverified
// account before ownership is proven via OAuth2/OIDC or magic-link.
// keepSessionID, when non-empty, is preserved (the session just created for
// the rightful owner's OAuth2/OIDC callback).
func scrubUnverifiedAccount(ctx context.Context, auth *authula.Auth, userID, keepSessionID string) (scrubbedEmail bool, err error) {
	if keepSessionID == "" {
		if err := auth.CoreServices().SessionService.DeleteAllByUserID(ctx, userID); err != nil {
			return false, err
		}
	} else {
		if _, err := auth.DB().ExecContext(ctx, `DELETE FROM sessions WHERE user_id = ? AND id::text <> ?`, userID, keepSessionID); err != nil {
			return false, err
		}
	}

	res, err := auth.DB().ExecContext(ctx,
		`DELETE FROM accounts WHERE user_id = ? AND provider_id IN (?, ?)`,
		userID, authulamodels.AuthProviderEmail.String(), authulamodels.AuthProviderMagicLink.String(),
	)
	if err != nil {
		return false, err
	}
	if n, _ := res.RowsAffected(); n > 0 {
		scrubbedEmail = true
	}

	if _, err := auth.DB().ExecContext(ctx,
		`DELETE FROM verifications WHERE user_id = ? AND type IN (?, ?, ?)`,
		userID,
		authulamodels.TypeEmailVerification,
		authulamodels.TypeMagicLinkSignInRequest,
		authulamodels.TypeMagicLinkExchangeCode,
	); err != nil && !isUndefinedTableErr(err) {
		return scrubbedEmail, err
	}

	totpRepo := totprepository.NewTOTPRepository(auth.DB())
	if err := totpRepo.DeleteByUserID(ctx, userID); err != nil && !isUndefinedTableErr(err) {
		return scrubbedEmail, err
	}
	if err := deleteTOTPTrustedDevices(ctx, auth, userID); err != nil {
		return scrubbedEmail, err
	}
	return scrubbedEmail, nil
}

func isMagicLinkVerify(reqCtx *authulamodels.RequestContext) bool {
	return reqCtx.Method == http.MethodGet && reqCtx.Path == authBasePath+"/magic-link/verify"
}

func scrubUnverifiedMagicLink(auth *authula.Auth) func(*authulamodels.RequestContext) error {
	return scrubUnverifiedMagicLinkWith(
		func(ctx context.Context, rawToken string) (*authulamodels.Verification, error) {
			services := auth.CoreServices()
			v, err := services.VerificationService.GetByToken(ctx, services.TokenService.Hash(rawToken))
			if err != nil || v == nil || services.VerificationService.IsExpired(v) {
				return nil, err
			}
			return v, nil
		},
		func(ctx context.Context, id string) (*authulamodels.User, error) {
			return auth.CoreServices().UserService.GetByID(ctx, id)
		},
		func(ctx context.Context, userID string) error {
			_, err := scrubUnverifiedAccount(ctx, auth, userID, "")
			return err
		},
	)
}

func scrubUnverifiedMagicLinkWith(
	lookupVerification func(context.Context, string) (*authulamodels.Verification, error),
	getUser func(context.Context, string) (*authulamodels.User, error),
	scrub func(context.Context, string) error,
) func(*authulamodels.RequestContext) error {
	return func(reqCtx *authulamodels.RequestContext) error {
		token := strings.TrimSpace(reqCtx.Request.URL.Query().Get("token"))
		if token == "" {
			return nil
		}
		ctx := reqCtx.Request.Context()
		v, err := lookupVerification(ctx, token)
		if err != nil {
			reqCtx.SetJSONResponse(http.StatusInternalServerError, map[string]any{"message": "failed to verify magic link"})
			reqCtx.Handled = true
			return err
		}
		if v == nil || v.UserID == nil || v.Type != authulamodels.TypeMagicLinkSignInRequest {
			return nil
		}
		u, err := getUser(ctx, *v.UserID)
		if err != nil {
			reqCtx.SetJSONResponse(http.StatusInternalServerError, map[string]any{"message": "failed to verify magic link"})
			reqCtx.Handled = true
			return err
		}
		if u == nil || u.EmailVerified {
			return nil
		}
		if err := scrub(ctx, u.ID); err != nil {
			reqCtx.SetJSONResponse(http.StatusInternalServerError, map[string]any{"message": "failed to verify magic link"})
			reqCtx.Handled = true
			return err
		}
		return nil
	}
}

func isSuccessfulOAuth2Callback(reqCtx *authulamodels.RequestContext) bool {
	ok, _ := reqCtx.Values[authulamodels.ContextAuthSuccess.String()].(bool)
	return ok && reqCtx.Actor != nil && reqCtx.Actor.Type == authulamodels.ActorUser && isRedirectCallback(reqCtx)
}

func scrubUnverifiedOAuth2(auth *authula.Auth, created, linkedOAuth *createdUsers) func(*authulamodels.RequestContext) error {
	return scrubUnverifiedOAuth2With(
		created.has,
		created.take,
		linkedOAuth.take,
		func(ctx context.Context, userID string) (bool, error) {
			var count int
			err := auth.DB().QueryRowContext(ctx,
				`SELECT COUNT(*) FROM accounts WHERE user_id = ? AND provider_id IN (?, ?)`,
				userID, authulamodels.AuthProviderEmail.String(), authulamodels.AuthProviderMagicLink.String(),
			).Scan(&count)
			return count > 0, err
		},
		func(ctx context.Context, id string) (*authulamodels.User, error) {
			return auth.CoreServices().UserService.GetByID(ctx, id)
		},
		func(ctx context.Context, userID, keepSessionID string) (bool, error) {
			return scrubUnverifiedAccount(ctx, auth, userID, keepSessionID)
		},
		func(ctx context.Context, userID string) error {
			return auth.CoreServices().UserService.UpdateFields(ctx, userID, map[string]any{"email_verified": true})
		},
		func(ctx context.Context, sessionID string) error {
			return auth.CoreServices().SessionService.Delete(ctx, sessionID)
		},
	)
}

func scrubUnverifiedOAuth2With(
	isNew func(string) bool,
	clearCreated func(string) bool,
	takeFreshLink func(string) bool,
	hasSquatAccount func(context.Context, string) (bool, error),
	getUser func(context.Context, string) (*authulamodels.User, error),
	scrub func(context.Context, string, string) (bool, error),
	markVerified func(context.Context, string) error,
	deleteSession func(context.Context, string) error,
) func(*authulamodels.RequestContext) error {
	return func(reqCtx *authulamodels.RequestContext) error {
		if reqCtx.Handled || reqCtx.Actor == nil || reqCtx.Actor.Type != authulamodels.ActorUser {
			return nil
		}
		ctx := reqCtx.Request.Context()
		keepSessionID, _ := reqCtx.Values[authulamodels.ContextSessionID.String()].(string)

		failClosed := func(err error) error {
			if keepSessionID != "" {
				_ = deleteSession(ctx, keepSessionID)
			}
			refuseOIDCSignIn(reqCtx)
			return err
		}

		u, err := getUser(ctx, reqCtx.Actor.ID)
		if err != nil {
			return failClosed(err)
		}
		freshLink := takeFreshLink(reqCtx.Actor.ID)
		if u == nil || u.EmailVerified {
			return nil
		}
		// Check pre-existing email/magic_link rows before honoring isNew so a
		// recent squat within createdTTL cannot skip scrubbing.
		hasSquat, err := hasSquatAccount(ctx, u.ID)
		if err != nil {
			return failClosed(err)
		}
		if !hasSquat && isNew(u.ID) {
			return nil
		}

		scrubbedEmail, err := scrub(ctx, u.ID, keepSessionID)
		if err != nil {
			return failClosed(err)
		}
		clearCreated(u.ID)
		// Authula only links a new OAuth2/OIDC account to an existing email
		// row when the provider asserted email_verified=true, so mark the
		// claimed row verified once any unverified squatter state is removed.
		if scrubbedEmail || freshLink {
			if err := markVerified(ctx, u.ID); err != nil {
				return failClosed(err)
			}
		}
		return nil
	}
}

// totpCodeMatches reports whether code is a current code from the user's
// authenticator app or one of their backup codes. A user whose TOTP is not on
// has none to give, and nothing for one to guard: that matches too.
func totpCodeMatches(ctx context.Context, auth *authula.Auth, repo *totprepository.TOTPRepository, userID, code string) (bool, error) {
	record, err := repo.GetByUserID(ctx, userID)
	if err != nil {
		return false, err
	}
	if record == nil || !record.Enabled {
		return true, nil
	}
	code = strings.ReplaceAll(code, " ", "")
	if code == "" {
		return false, nil
	}

	tokens := auth.ServiceRegistry.Get(authulamodels.ServiceToken.String()).(authulaservices.TokenService)
	secret, err := tokens.Decrypt(record.Secret)
	if err != nil {
		return false, err
	}
	// The totp plugin's own, which it does not let be configured.
	if totpservices.NewTOTPService(6, 30).ValidateCode(secret, code, time.Now().UTC()) {
		return true, nil
	}

	var hashed []string
	if err := json.Unmarshal([]byte(record.BackupCodes), &hashed); err != nil {
		return false, err
	}
	passwords := auth.ServiceRegistry.Get(authulamodels.ServicePassword.String()).(authulaservices.PasswordService)
	_, ok := (&totpservices.BackupCodeService{PasswordService: passwords}).VerifyAndConsume(hashed, code)
	return ok, nil
}

// addTOTPStatusToMe returns the hook that tells GET /me whether the user
// turned TOTP on, as totp_enabled, for the settings that turn it on and off.
func addTOTPStatusToMe(repo *totprepository.TOTPRepository) func(*authulamodels.RequestContext) error {
	return func(reqCtx *authulamodels.RequestContext) error {
		if reqCtx.Actor == nil {
			return nil
		}
		enabled, err := repo.IsEnabled(reqCtx.Request.Context(), reqCtx.Actor.ID)
		if err != nil {
			return err
		}
		return addToResponse(reqCtx, map[string]any{"totp_enabled": enabled})
	}
}

// addHasPasswordToMe returns the hook that tells GET /me, as has_password,
// whether the user confirms account changes with an account password. False
// for one without (Google or OIDC only), and for everyone while password
// login is off: a recent sign-in stands for it (handlers.ReverifyAccount),
// so the apps ask for no password.
func addHasPasswordToMe(auth *authula.Auth, passwordLogin bool) func(*authulamodels.RequestContext) error {
	return func(reqCtx *authulamodels.RequestContext) error {
		if reqCtx.Actor == nil {
			return nil
		}
		has, err := handlers.ConfirmsWithPassword(reqCtx.Request.Context(), auth, reqCtx.Actor.ID, passwordLogin)
		if err != nil {
			return err
		}
		return addToResponse(reqCtx, map[string]any{"has_password": has})
	}
}

// registerTimeZoneOnMe makes GET /me tell the zone the user picked for the
// clock, as time_zone, so the web app and the extension show the same one.
func registerTimeZoneOnMe(auth *authula.Auth, repo *repositories.UserRepository) {
	auth.RegisterHook(authulamodels.Hook{
		Stage: authulamodels.HookAfter,
		Matcher: func(reqCtx *authulamodels.RequestContext) bool {
			return reqCtx.Method == http.MethodGet && reqCtx.Path == authBasePath+"/me"
		},
		Handler: func(reqCtx *authulamodels.RequestContext) error {
			if reqCtx.Actor == nil {
				return nil
			}
			id, err := uuid.Parse(reqCtx.Actor.ID)
			if err != nil {
				return err
			}
			zone, err := repo.TimeZone(reqCtx.Request.Context(), id)
			if err != nil {
				return err
			}
			return addToResponse(reqCtx, map[string]any{"time_zone": zone})
		},
		Order: 20,
	})
}

// saveCustomer returns the hook that saves a new account as a Lemon Squeezy
// customer, or nil where billing takes no payments. It works in the
// background, so a sign-up does not wait on Lemon Squeezy; an account it
// misses is saved at its first checkout. The seeded super user, who buys
// nothing, is left out.
func saveCustomer(application *app.Application) func(*authulamodels.User) error {
	if application.Payments == nil {
		return nil
	}
	return func(u *authulamodels.User) error {
		if strings.EqualFold(u.Email, application.Config.App.SuperUserEmail) {
			return nil
		}
		id, err := uuid.Parse(u.ID)
		if err != nil {
			return err
		}
		user := models.User{Base: models.Base{ID: id}, Name: u.Name, Email: u.Email}
		go func() {
			ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
			defer cancel()
			if err := handlers.EnsureCustomer(ctx, application, user); err != nil {
				application.Logger.Warn("save lemon squeezy customer on sign-up", "user", u.ID, "error", err)
			}
		}()
		return nil
	}
}

// promoteSuperUser returns the seeder's callback: mirror the user here too,
// because Authula only logs a failed after-create hook, then give it the
// super user role.
func promoteSuperUser(repo *repositories.UserRepository, mirror func(*authulamodels.User) error) func(*authulamodels.User) error {
	return func(u *authulamodels.User) error {
		if err := mirror(u); err != nil {
			return err
		}
		id, err := uuid.Parse(u.ID)
		if err != nil {
			return err
		}

		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()

		return repo.SetRole(ctx, id, constant.RoleSuperUser)
	}
}

// accessTokenTTL is how long an access token lasts.
const accessTokenTTL = 15 * time.Minute

// refreshTokenTTL is short because the refresh token is returned in a JSON
// body, where a script on the client's page can read it; the session itself
// lasts longer and can always be exchanged for a new pair at POST /token.
const refreshTokenTTL = 24 * time.Hour

// tokenIssuer mints a token pair for a request's own session, the way the jwt
// plugin does after a sign-in. It covers the callers the plugin leaves
// without tokens: a sign-in repeated while a session is active, and a session
// that began with a redirect (Google).
type tokenIssuer struct {
	tokens        jwtservices.TokenService
	refreshTokens jwtservices.RefreshTokenRepository
}

func newTokenIssuer(auth *authula.Auth) (tokenIssuer, error) {
	tokens, ok := auth.ServiceRegistry.Get(authulamodels.ServiceJWT.String()).(jwtservices.TokenService)
	if !ok {
		return tokenIssuer{}, errors.New("jwt plugin is not enabled")
	}
	return tokenIssuer{tokens: tokens, refreshTokens: jwtrepositories.NewRefreshTokenRepository(auth.DB())}, nil
}

// issue stores the pair in the request values, where addTokensToResponse
// picks it up. It does nothing for a request without a user session.
func (i tokenIssuer) issue(reqCtx *authulamodels.RequestContext) error {
	sessionID, _ := reqCtx.Values[authulamodels.ContextSessionID.String()].(string)
	if reqCtx.Actor == nil || reqCtx.Actor.Type != authulamodels.ActorUser || sessionID == "" {
		return nil
	}

	ctx := reqCtx.Request.Context()
	pair, err := i.tokens.GenerateUserToken(ctx, reqCtx.Actor.ID, sessionID, nil)
	if err != nil {
		return err
	}
	if err := i.refreshTokens.StoreRefreshToken(ctx, &jwtplugintypes.RefreshToken{
		ID:        uuid.NewString(),
		SessionID: sessionID,
		TokenHash: jwtservices.HashRefreshToken(pair.RefreshToken),
		ExpiresAt: time.Now().Add(refreshTokenTTL),
		CreatedAt: time.Now(),
	}); err != nil {
		return err
	}

	reqCtx.Values[jwtplugintypes.JWTTokenTypeAccess.String()] = pair.AccessToken
	reqCtx.Values[jwtplugintypes.JWTTokenTypeRefresh.String()] = pair.RefreshToken
	return nil
}

// route is POST /token: a token pair for the caller's current session.
func (i tokenIssuer) route() authulamodels.Route {
	return authulamodels.Route{
		Method: http.MethodPost,
		Path:   "/token",
		Handler: http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
			reqCtx, _ := authulamodels.GetRequestContext(r.Context())
			if err := i.issue(reqCtx); err != nil {
				reqCtx.SetJSONResponse(http.StatusInternalServerError, map[string]any{"message": "failed to issue tokens"})
				return
			}
			// addTokensToResponse fills the body in.
			reqCtx.SetJSONResponse(http.StatusOK, map[string]any{})
		}),
	}
}

// newAuth builds the embedded Authula instance: email & password, Google
// OAuth2 and email magic links on top of cookie sessions, with emails sent
// through Resend, and an optional TOTP step at sign-in. Authula migrates its own tables (users, accounts, sessions,
// verifications) into authSchema of the app database when it starts, and
// mirror runs after every user it creates or updates. customer, when set,
// runs after mirror on every user it creates. signedIn runs after every
// session it creates.
func newAuth(cfg config.Config, mirror, customer func(*authulamodels.User) error, signedIn func(*authulamodels.Session) error, users *repositories.UserRepository, logger *slog.Logger) *authula.Auth {
	// Assigned below; the hooks that use it (the password reset hook, the
	// OIDC gate) only run once requests arrive.
	var auth *authula.Auth

	sessionHooks := &authulamodels.ServiceHooks[authulamodels.Session]{}
	sessionHooks.RegisterAfterCreate(signedIn)

	// created tells the OIDC gate whether a sign-in just made its user;
	// linkedOAuth tracks freshly linked OAuth2/OIDC provider accounts so
	// unverified pre-existing accounts claimed via OAuth2 can be scrubbed
	// and marked verified.
	created := newCreatedUsers()
	linkedOAuth := newCreatedUsers()
	accountHooks := &authulamodels.ServiceHooks[authulamodels.Account]{}
	accountHooks.RegisterAfterCreate(func(a *authulamodels.Account) error {
		if a.ProviderID == authulamodels.AuthProviderEmail.String() ||
			a.ProviderID == authulamodels.AuthProviderMagicLink.String() {
			created.take(a.UserID)
			return nil
		}
		return linkedOAuth.mark(&authulamodels.User{ID: a.UserID})
	})
	userHooks := &authulamodels.ServiceHooks[authulamodels.User]{}
	userHooks.RegisterAfterCreate(mirror)
	userHooks.RegisterAfterCreate(created.mark)
	userHooks.RegisterAfterUpdate(mirror)
	if customer != nil {
		userHooks.RegisterAfterCreate(customer)
	}

	// Sign-up, magic links and Google all create users through this service,
	// so in the Community Edition only the seeded super user gets made. The
	// email-password plugin also turns sign-up off there (DisableSignUp), so
	// it answers every address alike, before looking it up.
	if config.Community() {
		userHooks.RegisterBeforeCreate(func(u *authulamodels.User) error {
			if !strings.EqualFold(u.Email, cfg.App.SuperUserEmail) {
				return errors.New("sign-up is not available in the community edition")
			}
			return nil
		})
	}

	origins := splitCSV(cfg.App.CORSAllowedOrigins)
	// The browser extensions that may sign in with Google or OIDC (extension_signin.go).
	extensions := newExtensionRedirects(cfg.Auth.ExtensionIDs)

	logLevel := "info"
	if cfg.App.Debug {
		logLevel = "debug"
	}

	authConfig := authulaconfig.NewConfig(
		authulaconfig.WithAppName(cfg.App.Name),
		authulaconfig.WithBaseURL(cfg.Auth.BaseURL),
		authulaconfig.WithBasePath(authBasePath),
		authulaconfig.WithSecret(cfg.App.Secret),
		authulaconfig.WithDatabase(authulamodels.DatabaseConfig{
			Provider:     "postgres",
			URL:          authDSN(cfg.DB.DSN),
			MaxOpenConns: cfg.DB.MaxOpenConns,
			MaxIdleConns: cfg.DB.MaxIdleConns,
		}),
		authulaconfig.WithLogger(authulamodels.LoggerConfig{Level: logLevel, Logger: logger}),
		authulaconfig.WithSession(authulamodels.SessionConfig{
			CookieName:         config.SessionCookieName,
			ExpiresIn:          sessionTTL,
			UpdateAge:          24 * time.Hour,
			Secure:             cfg.App.Env != config.EnvDevelopment,
			HttpOnly:           true,
			SameSite:           "lax",
			AutoCleanup:        true,
			MaxSessionsPerUser: 5,
		}),
		authulaconfig.WithVerification(authulamodels.VerificationConfig{AutoCleanup: true}),
		// Empty origins leave Authula's CORS at its "*" default, which it never
		// answers with credentials: same-origin only, like the rest of the API.
		authulaconfig.WithSecurity(authulamodels.SecurityConfig{
			// The allowed extensions' identity redirects too. Authula takes
			// them as any callback_url, the email links' too; those hosts do
			// not resolve. CORS stays with origins.
			TrustedOrigins: append(slices.Clone(origins), extensions.origins()...),
			TrustedProxies: splitCSV(cfg.App.TrustedProxies),
			CORS: authulamodels.CORSConfig{
				AllowCredentials: true,
				AllowedOrigins:   origins,
				// Authula's defaults, and the headers the clients add.
				AllowedHeaders: []string{
					"Authorization", "Content-Type", "Cookie", "Set-Cookie",
					middlewares.IdempotencyKeyHeader, totpTokenHeader, turnstileHeader,
				},
			},
		}),
		authulaconfig.WithRouteMappings(authRouteMappings),
		authulaconfig.WithCoreServiceHooks(&authulamodels.CoreServiceHooksConfig{Users: userHooks, Accounts: accountHooks, Sessions: sessionHooks}),
	)

	googleEnabled := cfg.Auth.GoogleClientID != ""
	if !googleEnabled {
		logger.Warn("google sign-in disabled: google-client-id is not set")
	}
	oidcEnabled := cfg.Auth.OIDC.Enabled()
	oidcAdminEnabled := oidcEnabled && cfg.Auth.AdminBaseURL != ""
	if !oidcEnabled {
		logger.Info("oidc sign-in disabled: oidc-issuer is not set")
	}
	// The endpoints come from the issuer's discovery document (resolveOIDC).
	// Authula signs a sign-in in to an existing user only when the provider
	// marks the email verified.
	oidcConfig := func(enabled *bool, redirectURL string) oauth2plugintypes.ProviderConfig {
		return oauth2plugintypes.ProviderConfig{
			Enabled:            enabled,
			ClientID:           cfg.Auth.OIDC.ClientID,
			ClientSecret:       cfg.Auth.OIDC.ClientSecret,
			RedirectURL:        redirectURL,
			AuthURL:            cfg.Auth.OIDC.AuthURL,
			TokenURL:           cfg.Auth.OIDC.TokenURL,
			UserInfoURL:        cfg.Auth.OIDC.UserInfoURL,
			Scopes:             []string{"openid", "email", "profile"},
			EmailVerifiedField: "email_verified",
		}
	}

	// Only the Community Edition may run without (see validateFlag). The
	// email-password plugin then sends nothing, and a magic link could not
	// be delivered, so that plugin is off.
	emailEnabled := cfg.Auth.ResendAPIKey != ""
	var plugins []authulamodels.Plugin
	if emailEnabled {
		// Registered first: the email-based plugins look up its mailer.
		plugins = append(plugins, emailplugin.New(emailplugintypes.EmailPluginConfig{
			Enabled:     true,
			Provider:    emailplugintypes.ProviderResend,
			FromAddress: cfg.Auth.EmailFrom,
			Resend:      &emailplugintypes.ResendConfig{ApiKey: cfg.Auth.ResendAPIKey},
		}))
	} else {
		logger.Warn("auth emails disabled: resend-api-key is not set; no password reset or magic-link sign-in, change SUPER_USER to reset the password")
	}

	auth = authula.New(&authula.AuthConfig{
		Config: authConfig,
		Plugins: append(plugins,
			// Mints an access and refresh token on every successful sign-in and
			// serves POST /token/refresh.
			jwtplugin.New(jwtplugintypes.JWTPluginConfig{
				Enabled:          true,
				ExpiresIn:        accessTokenTTL,
				RefreshExpiresIn: refreshTokenTTL,
			}),
			// Accepts that access token as "Authorization: Bearer". Registered
			// before the session plugin: hooks of equal order run in plugin
			// order, and the bearer check has to precede the session one.
			bearerplugin.New(bearerplugin.BearerPluginConfig{Enabled: true}),
			sessionplugin.New(sessionplugin.SessionPluginConfig{Enabled: true}),
			emailpasswordplugin.New(emailpasswordplugintypes.EmailPasswordPluginConfig{
				Enabled:                  true,
				DisableSignUp:            config.Community(),
				MinPasswordLength:        8,
				MaxPasswordLength:        128,
				RequireEmailVerification: true,
				// No session before the email is verified: see Authorization.
				AutoSignIn:             false,
				SendEmailOnSignUp:      true,
				PasswordResetExpiresIn: time.Hour,
				// A reset ends every session, and so every access and refresh
				// token: whoever took one keeps nothing once the password is
				// new. Before, not after: an error here stops the reset,
				// where Authula only logs one from the after hook.
				ServiceHooks: &emailpasswordplugintypes.EmailPasswordServiceHooksConfig{
					PasswordChange: &emailpasswordplugintypes.PasswordChangeServiceHooksConfig{
						BeforeChangePassword: func(ctx context.Context, u *authulamodels.User, _ string) error {
							if err := auth.CoreServices().SessionService.DeleteAllByUserID(ctx, u.ID); err != nil {
								return err
							}
							return deleteTOTPTrustedDevices(ctx, auth, u.ID)
						},
					},
				},
			}),
			// Magic-link sign-in has no UI callers and would bypass Turnstile
			// sign-up controls if enabled without a dedicated widget flow.
			magiclinkplugin.New(magiclinkplugintypes.MagicLinkPluginConfig{
				Enabled:   false,
				ExpiresIn: 15 * time.Minute,
			}),
			// Authenticator-app codes, for users who turn them on in settings.
			// Enabling answers with the secret, and takes effect once a code
			// from it has been verified.
			totpplugin.New(totpplugintypes.TOTPPluginConfig{
				Enabled:      true,
				SecureCookie: cfg.App.Env != config.EnvDevelopment,
			}),
			oauth2plugin.New(oauth2plugintypes.OAuth2PluginConfig{
				Enabled: googleEnabled || oidcEnabled,
				Providers: map[string]oauth2plugintypes.ProviderConfig{
					"google": {
						// A pointer since Authula v1.50: nil would mean enabled.
						Enabled:      &googleEnabled,
						ClientID:     cfg.Auth.GoogleClientID,
						ClientSecret: cfg.Auth.GoogleClientSecret,
						RedirectURL:  oauth2Callback(authConfig.BaseURL, "google"),
					},
					// OIDC is the admin panel's only: its callback is the API's
					// own (the panel proxies nothing), and the gate below
					// promotes to super user.
					oidcProvider: oidcConfig(&oidcAdminEnabled, oauth2Callback(authConfig.BaseURL, oidcProvider)),
				},
			}),
		),
	})

	issuer, err := newTokenIssuer(auth)
	if err != nil {
		// Unreachable while the jwt plugin above stays enabled.
		panic(err)
	}
	auth.RegisterRoute(issuer.route())

	// A sign-in repeated while a session is active answers from that session
	// and the jwt plugin skips minting for it, so mint here instead.
	auth.RegisterHook(authulamodels.Hook{
		Stage: authulamodels.HookAfter,
		Matcher: func(reqCtx *authulamodels.RequestContext) bool {
			skipped, _ := reqCtx.Values[authulamodels.ContextAuthIdempotentSkipTokensMint.String()].(bool)
			return skipped
		},
		Handler: issuer.issue,
		Order:   16,
	})

	// Order 20 runs after the jwt plugin's own minting hook (15).
	auth.RegisterHook(authulamodels.Hook{
		Stage:   authulamodels.HookAfter,
		Handler: addTokensToResponse,
		Order:   20,
	})

	auth.RegisterHook(authulamodels.Hook{
		Stage:   authulamodels.HookBefore,
		Matcher: isTOTPVerify,
		Handler: totpTokenToCookie,
	})
	auth.RegisterHook(authulamodels.Hook{
		Stage:   authulamodels.HookBefore,
		Matcher: isTOTPVerify,
		Handler: stripTOTPTrustDevice,
	})
	// Block unverified email-password sign-ins before TOTP intercept (5),
	// session cookie (10), or JWT minting (15).
	auth.RegisterHook(authulamodels.Hook{
		Stage:   authulamodels.HookAfter,
		Matcher: isEmailPasswordSignIn,
		Handler: refuseUnverifiedSignIn(auth),
		Order:   4,
	})
	// Scrub pre-existing unverified sessions/password/TOTP before magic-link
	// flips email_verified=true or OAuth2/OIDC hands control to adminGate (4)
	// and totp.intercept (5).
	auth.RegisterHook(authulamodels.Hook{
		Stage:   authulamodels.HookBefore,
		Matcher: isMagicLinkVerify,
		Handler: scrubUnverifiedMagicLink(auth),
		Order:   1,
	})
	auth.RegisterHook(authulamodels.Hook{
		Stage:   authulamodels.HookAfter,
		Matcher: isSuccessfulOAuth2Callback,
		Handler: scrubUnverifiedOAuth2(auth, created, linkedOAuth),
		Order:   3,
	})
	// Ensure any trusted-device rows are cleared when TOTP is disabled.
	auth.RegisterHook(authulamodels.Hook{
		Stage: authulamodels.HookAfter,
		Matcher: func(reqCtx *authulamodels.RequestContext) bool {
			return reqCtx.Method == http.MethodPost && reqCtx.Path == authBasePath+"/totp/disable"
		},
		Handler: func(reqCtx *authulamodels.RequestContext) error {
			if reqCtx.Actor == nil || reqCtx.ResponseStatus >= http.StatusBadRequest {
				return nil
			}
			return deleteTOTPTrustedDevices(reqCtx.Request.Context(), auth, reqCtx.Actor.ID)
		},
		Order: 20,
	})
	// Right after the TOTP intercept (5), before the session cookie (10).
	auth.RegisterHook(authulamodels.Hook{
		Stage:   authulamodels.HookAfter,
		Matcher: isRedirectCallback,
		Handler: redirectToTOTPStep,
		Order:   6,
	})
	// The browser extension's Google and OIDC sign-in (extension_signin.go).
	auth.RegisterHook(authulamodels.Hook{
		Stage:   authulamodels.HookAfter,
		Matcher: isAuthorize,
		Handler: extensions.authorizeAsRedirect(cfg),
		Order:   21,
	})
	auth.RegisterHook(authulamodels.Hook{
		Stage:   authulamodels.HookAfter,
		Matcher: isRedirectCallback,
		Handler: extensions.finishSignIn(cfg),
		Order:   21,
	})
	// A callback that failed is sent back to the app as well. A completion
	// hook: after hooks stop at the first one once a handler has failed.
	auth.RegisterHook(authulamodels.Hook{
		Stage: authulamodels.HookOnComplete,
		Matcher: func(reqCtx *authulamodels.RequestContext) bool {
			return isRedirectCallback(reqCtx) || isAuthorizeRedirect(reqCtx)
		},
		Handler: extensions.failedSignIn,
	})
	// The OIDC gate (see oidcGate): Order 4 runs it before the TOTP intercept
	// (5), the session cookie (10) and the tokens (15), so a refusal leaves
	// none of them. Only the admin panel's provider promotes.
	gate := oidcGate{
		autoProvision:   cfg.Auth.OIDC.AutoProvision,
		requireVerified: cfg.Auth.OIDC.RequireEmailVerified,
		isNew:           created.take,
		user: func(ctx context.Context, id string) (*authulamodels.User, error) {
			return auth.CoreServices().UserService.GetByID(ctx, id)
		},
		remove: func(ctx context.Context, id uuid.UUID) error {
			if err := auth.CoreServices().UserService.Delete(ctx, id.String()); err != nil {
				return err
			}
			return users.Delete(ctx, id)
		},
	}
	adminGate := gate
	adminGate.promote = func(ctx context.Context, u *authulamodels.User) error {
		// Mirrored first: Authula only logs a failed after-create hook.
		if err := mirror(u); err != nil {
			return err
		}
		id, err := uuid.Parse(u.ID)
		if err != nil {
			return err
		}
		return users.SetRole(ctx, id, constant.RoleSuperUser)
	}
	auth.RegisterHook(authulamodels.Hook{Stage: authulamodels.HookAfter, Matcher: isOIDCSignIn(oidcProvider), Handler: adminGate.hook, Order: 4})

	auth.RegisterRoute(signInOptionsRoute(googleEnabled, oidcAdminEnabled, cfg.Auth.OIDC.Name, cfg.PasswordLogin()))
	auth.RegisterHook(authulamodels.Hook{
		Stage:   authulamodels.HookAfter,
		Handler: addTOTPTokenToResponse,
		Order:   20,
	})
	auth.RegisterHook(authulamodels.Hook{
		Stage: authulamodels.HookAfter,
		Matcher: func(reqCtx *authulamodels.RequestContext) bool {
			return reqCtx.Method == http.MethodGet && reqCtx.Path == authBasePath+"/me"
		},
		Handler: addTOTPStatusToMe(totprepository.NewTOTPRepository(auth.DB())),
		Order:   20,
	})
	auth.RegisterHook(authulamodels.Hook{
		Stage: authulamodels.HookAfter,
		Matcher: func(reqCtx *authulamodels.RequestContext) bool {
			return reqCtx.Method == http.MethodGet && reqCtx.Path == authBasePath+"/me"
		},
		Handler: addHasPasswordToMe(auth, cfg.PasswordLogin()),
		Order:   20,
	})

	return auth
}

// isRedirectCallback matches a provider sending the browser back from a
// Google or OIDC sign-in.
func isRedirectCallback(reqCtx *authulamodels.RequestContext) bool {
	return reqCtx.Method == http.MethodGet && strings.HasPrefix(reqCtx.Path, authBasePath+"/oauth2/callback/")
}

// redirectToTOTPStep keeps a redirect sign-in a redirect when it stops at the
// TOTP step. The totp plugin answers it with JSON {"totp_redirect": true},
// which would leave the browser on a page of JSON (and a Location header
// with status 200, which no browser follows). The app's callback page gets
// ?totp=1 instead; the pending token stays in its HttpOnly cookie, out of
// the URL.
func redirectToTOTPStep(reqCtx *authulamodels.RequestContext) error {
	if reqCtx.RedirectURL == "" {
		return nil
	}
	var body struct {
		TOTPRedirect bool `json:"totp_redirect"`
	}
	if err := json.Unmarshal(reqCtx.ResponseBody, &body); err != nil || !body.TOTPRedirect {
		return nil
	}
	target, err := url.Parse(reqCtx.RedirectURL)
	if err != nil {
		return err
	}
	q := target.Query()
	q.Set("totp", "1")
	target.RawQuery = q.Encode()
	reqCtx.RedirectURL = target.String()
	reqCtx.ResponseStatus = http.StatusFound
	return nil
}

// signInOptionsRoute is GET /sign-in-options: which sign-ins this server
// offers, so the apps show only the buttons that work. OIDC is the admin
// panel's only way in: admin_oidc names the button when admin-base-url
// gives it a callback.
func signInOptionsRoute(google, adminOIDC bool, oidcName string, password bool) authulamodels.Route {
	return authulamodels.Route{
		Method: http.MethodGet,
		Path:   "/sign-in-options",
		Handler: http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
			reqCtx, _ := authulamodels.GetRequestContext(r.Context())
			var named any
			if adminOIDC {
				named = map[string]any{"name": oidcName}
			}
			reqCtx.SetJSONResponse(http.StatusOK, map[string]any{
				// False while OIDC_DISABLE_PASSWORD_LOGIN makes SSO the only way in.
				"password":   password,
				"google":     google,
				"admin_oidc": named,
			})
		}),
	}
}

// redirectCallbackPath is where both apps finish a redirect sign-in. It is a
// path, not a URL: each app's provider calls back on that app's own origin,
// so the browser lands on the right one.
const redirectCallbackPath = "/auth/callback"

// redirectFailedCallback sends a callback that failed (the provider said no,
// an account conflict, the Community Edition refusing a new account) back to
// the app's callback page with ?error=<the API's message>, instead of
// leaving the browser on a page of JSON at the API's URL.
func redirectFailedCallback(reqCtx *authulamodels.RequestContext) error {
	return redirectFailure(reqCtx, redirectCallbackPath)
}

// redirectFailure redirects a failed response to target with ?error=.
func redirectFailure(reqCtx *authulamodels.RequestContext, target string) error {
	if reqCtx.ResponseStatus < http.StatusBadRequest {
		return nil
	}
	var body struct {
		Message string `json:"message"`
	}
	if err := json.Unmarshal(reqCtx.ResponseBody, &body); err != nil || body.Message == "" {
		body.Message = "sign-in failed"
	}
	headers := make(http.Header)
	headers.Set("Location", target+"?"+url.Values{"error": {body.Message}}.Encode())
	headers.Set("Cache-Control", "no-store")
	reqCtx.SetResponse(http.StatusFound, headers, nil)
	return nil
}
