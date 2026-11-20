package handlers

import (
	"context"
	"time"

	authula "github.com/Authula/authula"
	authulamodels "github.com/Authula/authula/models"
	authulaservices "github.com/Authula/authula/services"
	"github.com/gofiber/fiber/v3"
	"github.com/google/uuid"

	"montara-pass/api/internal/lib"
	"montara-pass/api/internal/lib/apperr"
)

// pathID parses the :id path parameter, naming the resource in the error so a
// malformed id reads as "invalid item id".
func pathID(c fiber.Ctx, resource string) (uuid.UUID, error) {
	id, err := uuid.Parse(c.Params("id"))
	if err != nil {
		return uuid.Nil, apperr.New(apperr.KindBadRequest, "invalid %s id", resource)
	}
	return id, nil
}

// currentUser returns the signed-in user's id, set by the Authorization
// middleware.
func currentUser(c fiber.Ctx) (uuid.UUID, error) {
	uid, err := lib.ContextGetUID(c)
	if err != nil {
		return uuid.Nil, apperr.ErrUnauthorized
	}
	return uid, nil
}

// FreshSignIn is how long after signing in an account without a password
// may make the changes the password guards for everyone else.
const FreshSignIn = 10 * time.Minute

// ErrSignInAgain refuses such a change from an account without a password
// whose session is older than FreshSignIn. 403, not 401, which the clients
// would take for a dead session.
var ErrSignInAgain = apperr.New(apperr.KindForbidden, "sign in again to confirm this change")

// accountPassword reports whether the user has an account (email) password
// and, when password is given, whether it is that one. A user who signed up
// with Google or OIDC has none.
func accountPassword(ctx context.Context, auth *authula.Auth, userID, password string) (has, matches bool, err error) {
	accounts := auth.ServiceRegistry.Get(authulamodels.ServiceAccount.String()).(authulaservices.AccountService)
	passwords := auth.ServiceRegistry.Get(authulamodels.ServicePassword.String()).(authulaservices.PasswordService)

	account, err := accounts.GetByUserIDAndProvider(ctx, userID, authulamodels.AuthProviderEmail.String())
	if err != nil || account == nil || account.Password == nil {
		return false, false, err
	}
	return true, password != "" && passwords.Verify(password, *account.Password), nil
}

// ConfirmsWithPassword reports whether the user confirms account changes
// with an account password: they have one, and password login is on. Under
// DISABLE_PASSWORD_LOGIN nobody can reset one, so a recent sign-in stands for
// it for everyone.
func ConfirmsWithPassword(ctx context.Context, auth *authula.Auth, userID string, passwordLogin bool) (bool, error) {
	if !passwordLogin {
		return false, nil
	}
	has, _, err := accountPassword(ctx, auth, userID, "")
	return has, err
}

// ReverifyAccount guards what an access token alone must not be enough for.
// An account with a password must give it. An account without one (Google or
// OIDC only), and every account while password login is off, has nothing to
// type: a sign-in on this session within FreshSignIn stands for it, the
// provider having just checked who it is. wrongPassword is the error for a
// password that does not match.
func ReverifyAccount(ctx context.Context, auth *authula.Auth, passwordLogin bool, userID, sessionID, password string, wrongPassword error) error {
	if passwordLogin {
		has, matches, err := accountPassword(ctx, auth, userID, password)
		switch {
		case err != nil:
			return err
		case has && !matches:
			return wrongPassword
		case has:
			return nil
		}
	}

	session, err := auth.CoreServices().SessionService.GetByID(ctx, sessionID)
	if err != nil {
		return err
	}
	if session == nil || session.UserID != userID {
		return ErrSignInAgain
	}
	// A sign-in from the future is a clock or zone gone wrong: not fresh.
	if age := time.Since(session.CreatedAt); age < -time.Minute || age > FreshSignIn {
		return ErrSignInAgain
	}
	return nil
}
