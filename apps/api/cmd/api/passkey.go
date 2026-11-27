package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"time"

	authula "github.com/Authula/authula"
	authulamodels "github.com/Authula/authula/models"
	totpconstants "github.com/Authula/authula/plugins/totp/constants"
	"github.com/go-webauthn/webauthn/protocol"
	"github.com/go-webauthn/webauthn/webauthn"
	"github.com/google/uuid"

	"montara-pass/api/internal/app"
	"montara-pass/api/internal/dtos"
	"montara-pass/api/internal/lib/passkey"
	"montara-pass/api/internal/models"
)

// sessionTTL is how long a session lasts, however it began.
const sessionTTL = 7 * 24 * time.Hour

// maxPasskeyBody bounds a passkey sign-in body: an assertion is a few KB.
const maxPasskeyBody = 64 << 10

// registerPasskeyRoutes adds signing in with a passkey to Authula's routes,
// so it ends the way every sign-in does: a session cookie, and the access
// and refresh tokens the jwt plugin mints for a successful sign-in.
//
//	POST /passkey/options  begins: a challenge any of the user's passkeys can sign
//	POST /passkey/sign-in  finishes with the browser's answer
//
// The passkey is discoverable, so the user names no account: the passkey's
// user handle does. It verifies the user, which makes it two factors, so a
// user with TOTP on is not asked for a code as well.
func registerPasskeyRoutes(auth *authula.Auth, application *app.Application) {
	svc := application.Passkeys
	fail := func(reqCtx *authulamodels.RequestContext, status int, message string) {
		reqCtx.SetJSONResponse(status, map[string]any{"message": message})
		reqCtx.Handled = true
	}

	auth.RegisterRoute(authulamodels.Route{
		Method: http.MethodPost,
		Path:   "/passkey/options",
		Handler: http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
			reqCtx, _ := authulamodels.GetRequestContext(r.Context())
			origin := r.Header.Get("Origin")
			rp, err := svc.RelyingParty(origin)
			if err != nil {
				fail(reqCtx, http.StatusInternalServerError, "could not start a passkey sign-in")
				return
			}
			assertion, session, err := rp.BeginDiscoverableLogin(webauthn.WithUserVerification(protocol.VerificationRequired))
			if err != nil {
				fail(reqCtx, http.StatusInternalServerError, "could not start a passkey sign-in")
				return
			}
			ceremony, err := svc.Hold(session, origin)
			if err != nil {
				fail(reqCtx, http.StatusInternalServerError, "could not start a passkey sign-in")
				return
			}
			reqCtx.SetJSONResponse(http.StatusOK, map[string]any{"ceremony": ceremony, "options": assertion})
		}),
	})

	auth.RegisterRoute(authulamodels.Route{
		Method: http.MethodPost,
		Path:   "/passkey/sign-in",
		Handler: http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
			reqCtx, _ := authulamodels.GetRequestContext(r.Context())
			ctx := r.Context()

			var body dtos.PasskeySignInBody
			if err := json.NewDecoder(io.LimitReader(r.Body, maxPasskeyBody)).Decode(&body); err != nil {
				fail(reqCtx, http.StatusUnprocessableEntity, "invalid request body")
				return
			}
			session, origin, err := svc.Take(body.Ceremony)
			if err != nil {
				fail(reqCtx, http.StatusBadRequest, err.Error())
				return
			}
			rp, err := svc.RelyingParty(origin)
			if err != nil {
				fail(reqCtx, http.StatusInternalServerError, "failed to sign in")
				return
			}
			parsed, err := protocol.ParseCredentialRequestResponseBytes(body.Credential)
			if err != nil {
				fail(reqCtx, http.StatusBadRequest, "the passkey could not be verified")
				return
			}

			// The passkey the authenticator named, if its user handle is the
			// account the passkey was registered to.
			var found models.Passkey
			lookup := func(rawID, userHandle []byte) (webauthn.User, error) {
				p, err := application.Repositories.Passkey.ByCredentialID(ctx, rawID)
				if err != nil {
					return nil, err
				}
				if !bytes.Equal(userHandle, p.UserID[:]) {
					return nil, errors.New("user handle does not match the passkey")
				}
				found = p
				return passkey.User{ID: p.UserID, Credentials: []webauthn.Credential{p.Credential}}, nil
			}
			cred, err := rp.ValidateDiscoverableLogin(lookup, session, parsed)
			if err != nil || cred.Authenticator.CloneWarning {
				application.Logger.Info("passkey sign-in refused", "error", err, "clone_warning", cred != nil && cred.Authenticator.CloneWarning)
				fail(reqCtx, http.StatusUnauthorized, "the passkey could not be verified")
				return
			}
			if err := application.Repositories.Passkey.Used(ctx, found.ID, *cred); err != nil {
				fail(reqCtx, http.StatusInternalServerError, "failed to sign in")
				return
			}

			signInWithPasskey(auth, reqCtx, found, fail)
		}),
	})

	registerPasskeySecondFactor(auth, application, fail)
}

// signInWithPasskey opens a session for the passkey's user once the passkey
// is verified, and answers what the client needs. It ends a sign-in the way
// every sign-in ends: the session and jwt plugins issue the cookie and the
// tokens from the values set here, as the magic-link exchange leaves them.
func signInWithPasskey(auth *authula.Auth, reqCtx *authulamodels.RequestContext, found models.Passkey, fail func(*authulamodels.RequestContext, int, string)) bool {
	ctx := reqCtx.Request.Context()
	services := auth.CoreServices()
	user, err := services.UserService.GetByID(ctx, found.UserID.String())
	if err != nil || user == nil || !user.EmailVerified {
		fail(reqCtx, http.StatusUnauthorized, "the passkey could not be verified")
		return false
	}
	token, err := services.TokenService.Generate()
	if err != nil {
		fail(reqCtx, http.StatusInternalServerError, "failed to sign in")
		return false
	}
	userAgent := reqCtx.Request.UserAgent()
	s, err := services.SessionService.Create(ctx, user.ID, services.TokenService.Hash(token), &reqCtx.ClientIP, &userAgent, sessionTTL)
	if err != nil {
		fail(reqCtx, http.StatusInternalServerError, "failed to sign in")
		return false
	}

	reqCtx.SetActorInContext(&authulamodels.Actor{ID: user.ID, Type: authulamodels.ActorUser})
	reqCtx.Values[authulamodels.ContextSessionID.String()] = s.ID
	reqCtx.Values[authulamodels.ContextSessionToken.String()] = token
	reqCtx.Values[authulamodels.ContextAuthSuccess.String()] = true
	reqCtx.SetJSONResponse(http.StatusOK, map[string]any{
		"user":    user,
		"session": s,
		// The vault key the passkey seals, for the client to open with
		// the PRF output only the authenticator can give it.
		"passkey": map[string]any{"id": found.ID, "encrypted_vault_key": found.EncryptedVaultKey},
	})
	return true
}

// passkeySecondFactorPath is where a sign-in that stopped at the TOTP step
// is finished with a passkey instead of a code (under authBasePath).
const passkeySecondFactorPath = "/passkey/second-factor"

// errNoPendingSignIn answers a second step with no sign-in waiting for it.
var (
	errNoPendingSignIn      = errors.New("no sign-in is waiting for a second step: sign in again")
	errConflictingTOTPToken = errors.New("conflicting totp pending token")
)

// pendingSignIn is the user whose sign-in stopped at the TOTP step, from the
// pending token in X-TOTP-Token or the totp plugin's HttpOnly cookie (a
// redirect sign-in leaves only the cookie). It uses the exact same resolution
// as totpTokenToCookie and totpRateLimitKey so header and cookie cannot diverge.
func pendingSignIn(auth *authula.Auth, r *http.Request) (userID, verificationID string, err error) {
	token, conflict := resolveTOTPPendingTokenFromHTTP(r)
	if conflict {
		return "", "", errConflictingTOTPToken
	}
	if token == "" {
		return "", "", errNoPendingSignIn
	}
	services := auth.CoreServices()
	v, err := services.VerificationService.GetByToken(r.Context(), services.TokenService.Hash(token))
	if err != nil || v == nil || v.UserID == nil || v.Type != authulamodels.TypeTOTPPendingAuth || services.VerificationService.IsExpired(v) {
		return "", "", errNoPendingSignIn
	}
	return *v.UserID, v.ID, nil
}

// registerPasskeySecondFactor lets a user whose sign-in stopped at the TOTP
// step answer it with one of their passkeys instead of a code:
//
//	POST /passkey/second-factor/options  a challenge only that user's passkeys can sign
//	POST /passkey/second-factor/verify   finishes with the browser's answer
//
// Both take the pending token the TOTP step does. The passkey must be the
// pending user's own and verify the user, so it stands for the code; the
// sign-in then ends as a passkey sign-in does, and the pending token is used up.
func registerPasskeySecondFactor(auth *authula.Auth, application *app.Application, fail func(*authulamodels.RequestContext, int, string)) {
	svc := application.Passkeys

	auth.RegisterRoute(authulamodels.Route{
		Method: http.MethodPost,
		Path:   passkeySecondFactorPath + "/options",
		Handler: http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
			reqCtx, _ := authulamodels.GetRequestContext(r.Context())
			userID, _, err := pendingSignIn(auth, r)
			if err != nil {
				status := http.StatusUnauthorized
				if errors.Is(err, errConflictingTOTPToken) {
					status = http.StatusBadRequest
				}
				fail(reqCtx, status, err.Error())
				return
			}
			user, err := passkeyUser(r.Context(), auth, application, userID)
			if err != nil {
				fail(reqCtx, http.StatusInternalServerError, "could not start a passkey check")
				return
			}
			if len(user.Credentials) == 0 {
				fail(reqCtx, http.StatusNotFound, "this account has no passkey")
				return
			}
			origin := r.Header.Get("Origin")
			rp, err := svc.RelyingParty(origin)
			if err != nil {
				fail(reqCtx, http.StatusInternalServerError, "could not start a passkey check")
				return
			}
			assertion, session, err := rp.BeginLogin(user, webauthn.WithUserVerification(protocol.VerificationRequired))
			if err != nil {
				fail(reqCtx, http.StatusInternalServerError, "could not start a passkey check")
				return
			}
			ceremony, err := svc.Hold(session, origin)
			if err != nil {
				fail(reqCtx, http.StatusInternalServerError, "could not start a passkey check")
				return
			}
			reqCtx.SetJSONResponse(http.StatusOK, map[string]any{"ceremony": ceremony, "options": assertion})
		}),
	})

	auth.RegisterRoute(authulamodels.Route{
		Method: http.MethodPost,
		Path:   passkeySecondFactorPath + "/verify",
		Handler: http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
			reqCtx, _ := authulamodels.GetRequestContext(r.Context())
			ctx := r.Context()

			userID, verificationID, err := pendingSignIn(auth, r)
			if err != nil {
				status := http.StatusUnauthorized
				if errors.Is(err, errConflictingTOTPToken) {
					status = http.StatusBadRequest
				}
				fail(reqCtx, status, err.Error())
				return
			}
			var body dtos.PasskeySignInBody
			if err := json.NewDecoder(io.LimitReader(r.Body, maxPasskeyBody)).Decode(&body); err != nil {
				fail(reqCtx, http.StatusUnprocessableEntity, "invalid request body")
				return
			}
			session, origin, err := svc.Take(body.Ceremony)
			if err != nil {
				fail(reqCtx, http.StatusBadRequest, err.Error())
				return
			}
			// A ceremony begun for another pending user cannot finish this one.
			user, err := passkeyUser(ctx, auth, application, userID)
			if err != nil || !bytes.Equal(session.UserID, user.WebAuthnID()) {
				fail(reqCtx, http.StatusUnauthorized, "the passkey could not be verified")
				return
			}
			rp, err := svc.RelyingParty(origin)
			if err != nil {
				fail(reqCtx, http.StatusInternalServerError, "failed to sign in")
				return
			}
			parsed, err := protocol.ParseCredentialRequestResponseBytes(body.Credential)
			if err != nil {
				fail(reqCtx, http.StatusBadRequest, "the passkey could not be verified")
				return
			}
			cred, err := rp.ValidateLogin(user, session, parsed)
			if err != nil || cred.Authenticator.CloneWarning {
				application.Logger.Info("passkey second step refused", "error", err, "clone_warning", cred != nil && cred.Authenticator.CloneWarning)
				fail(reqCtx, http.StatusUnauthorized, "the passkey could not be verified")
				return
			}
			found, err := application.Repositories.Passkey.ByCredentialID(ctx, cred.ID)
			if err != nil || found.UserID != user.ID {
				fail(reqCtx, http.StatusUnauthorized, "the passkey could not be verified")
				return
			}
			if err := application.Repositories.Passkey.Used(ctx, found.ID, *cred); err != nil {
				fail(reqCtx, http.StatusInternalServerError, "failed to sign in")
				return
			}
			if !signInWithPasskey(auth, reqCtx, found, fail) {
				return
			}
			// The pending sign-in is done: its token cannot be answered twice.
			if err := auth.CoreServices().VerificationService.Delete(ctx, verificationID); err != nil {
				application.Logger.Warn("delete pending totp verification", "error", err)
			}
			http.SetCookie(reqCtx.ResponseWriter, &http.Cookie{Name: totpconstants.CookieTOTPPending, Value: "", Path: "/", MaxAge: -1, HttpOnly: true})
		}),
	})
}

// passkeyUser is a user with every passkey on the account, as go-webauthn
// sees them.
func passkeyUser(ctx context.Context, auth *authula.Auth, application *app.Application, userID string) (passkey.User, error) {
	id, err := uuid.Parse(userID)
	if err != nil {
		return passkey.User{}, err
	}
	u, err := auth.CoreServices().UserService.GetByID(ctx, userID)
	if err != nil || u == nil {
		return passkey.User{}, errors.New("user not found")
	}
	keys, err := application.Repositories.Passkey.ListByUser(ctx, id)
	if err != nil {
		return passkey.User{}, err
	}
	creds := make([]webauthn.Credential, len(keys))
	for i, k := range keys {
		creds[i] = k.Credential
	}
	return passkey.User{ID: id, Email: u.Email, Name: u.Name, Credentials: creds}, nil
}
