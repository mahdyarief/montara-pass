package middlewares

import (
	"errors"
	"strings"
	"time"

	authulamodels "github.com/Authula/authula/models"
	authulaservices "github.com/Authula/authula/services"
	"github.com/gofiber/fiber/v3"
	"github.com/google/uuid"

	"montara-pass/api/internal/config"
	"montara-pass/api/internal/lib"
	"montara-pass/api/internal/lib/apperr"
	"montara-pass/api/internal/lib/constant"
)

var errEmailNotVerified = apperr.New(apperr.KindForbidden, "verify your email address first: follow the link in the email we sent you")

// bearerToken returns the token of an "Authorization: Bearer <token>" header,
// or "" when the header is absent or uses another scheme.
func bearerToken(header string) string {
	scheme, token, _ := strings.Cut(header, " ")
	if !strings.EqualFold(scheme, "Bearer") {
		return ""
	}
	return strings.TrimSpace(token)
}

// Authorization requires a valid JWT access token or a live Authula session
// cookie and stores the signed-in user's id for handlers (see
// lib.ContextGetUID). It mirrors the "bearer.auth.optional" + "session.auth"
// checks for routes outside the Authula handler; sliding session renewal
// still happens on Authula's own routes (e.g. /me).
//
// The email must be verified too. Authula signs a user in before that, and
// other users share items with whoever holds an email address, so an
// unverified account could collect what was meant for the address's owner.
func (m *Middlewares) Authorization(c fiber.Ctx) error {
	userID, sessionID := m.signedIn(c)
	uid, err := uuid.Parse(userID)
	if err != nil {
		return apperr.ErrUnauthorized
	}

	// ponytail: one more query per request; fold it into the session lookup
	// if it ever shows up in a profile.
	verified, err := m.app.Repositories.User.EmailVerified(c.Context(), uid)
	if errors.Is(err, apperr.ErrNotFound) {
		return apperr.ErrUnauthorized
	}
	if err != nil {
		return err
	}
	if !verified {
		return errEmailNotVerified
	}
	lib.ContextSetUID(c, uid)
	lib.ContextSetSessionID(c, sessionID)

	return c.Next()
}

// UserID returns the user a request is signed in as, by a valid access token
// or else a live session cookie, or "" for none. It does not ask for a
// verified email; Authorization does.
func (m *Middlewares) UserID(c fiber.Ctx) string {
	userID, _ := m.signedIn(c)
	return userID
}

// Session returns the user and the session a request is signed in with, or
// "" for none, as UserID does.
func (m *Middlewares) Session(c fiber.Ctx) (userID, sessionID string) {
	return m.signedIn(c)
}

// signedIn returns the user and the session a request is signed in with, by
// a valid access token or else a live session cookie, or "" for none.
func (m *Middlewares) signedIn(c fiber.Ctx) (userID, sessionID string) {
	if userID, sessionID = m.bearerSession(c); userID != "" {
		return userID, sessionID
	}
	return m.cookieSession(c)
}

// bearerSession returns the user and session of a valid access token, or "".
// Authula's jwt.ValidateToken already checks the signature, expiry, blacklist,
// and that the session still exists and has not expired.
func (m *Middlewares) bearerSession(c fiber.Ctx) (userID, sessionID string) {
	token := bearerToken(c.Get(fiber.HeaderAuthorization))
	if token == "" {
		return "", ""
	}

	jwt, ok := m.app.Auth.ServiceRegistry.Get(authulamodels.ServiceJWT.String()).(authulaservices.JWTService)
	if !ok {
		return "", ""
	}
	actor, err := jwt.ValidateToken(c.Context(), token)
	if err != nil || actor.Type != authulamodels.ActorUser {
		return "", ""
	}

	sessionID, _ = actor.Claims["session_id"].(string)
	if sessionID == "" {
		return "", ""
	}
	return actor.ID, sessionID
}

// cookieSession returns the user and session of a live session cookie, or
// "". The admin panel's calls read its own cookie (see SessionCookieFor):
// a session the app minted never signs a request from the panel's origin.
func (m *Middlewares) cookieSession(c fiber.Ctx) (userID, sessionID string) {
	token := c.Cookies(config.SessionCookieFor(m.app.Config.Auth.AdminBaseURL, c.Get(fiber.HeaderOrigin)))
	if token == "" {
		return "", ""
	}

	services := m.app.Auth.CoreServices()
	session, err := services.SessionService.GetByToken(c.Context(), services.TokenService.Hash(token))
	if err != nil || session == nil || session.ExpiresAt.Before(time.Now().UTC()) {
		return "", ""
	}
	return session.UserID, session.ID
}

// SuperUser lets only super users through. It runs after Authorization and
// reads the role from the users mirror; a user with no mirror row is refused.
func (m *Middlewares) SuperUser(c fiber.Ctx) error {
	uid, err := lib.ContextGetUID(c)
	if err != nil {
		return apperr.ErrUnauthorized
	}

	role, err := m.app.Repositories.User.Role(c.Context(), uid)
	if errors.Is(err, apperr.ErrNotFound) || (err == nil && role != constant.RoleSuperUser) {
		return apperr.ErrForbidden
	}
	if err != nil {
		return err
	}

	return c.Next()
}
