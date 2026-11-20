package repositories

import (
	"context"

	"montara-pass/api/internal/models"

	"github.com/google/uuid"
)

// UserRepository manages the public mirror of Authula's users. Authula owns
// the source rows; this table follows them and adds the application role.
type UserRepository struct {
	BaseRepository
}

// Upsert copies an Authula user into the mirror, inserting or refreshing it.
// The role is left alone: a new row gets the column default.
func (r *UserRepository) Upsert(ctx context.Context, u models.User) error {
	_, err := r.execContext(ctx, `
		INSERT INTO users (id, name, email, image)
		VALUES ($1, $2, $3, $4)
		ON CONFLICT (id) DO UPDATE
		SET name = EXCLUDED.name, email = EXCLUDED.email, image = EXCLUDED.image, updated_at = now()`,
		u.ID, u.Name, u.Email, u.Image,
	)
	return err
}

// Reconcile copies every Authula user into the mirror, repairing rows a
// failed hook left missing or stale. Mirror rows of users deleted in Authula
// are kept: they can no longer sign in, and deleting here would wipe the
// roles if Authula ever pointed at the wrong schema.
// ponytail: runs once per boot; a trigger on authula.users would keep the
// mirror exact if drift between boots ever matters.
func (r *UserRepository) Reconcile(ctx context.Context) error {
	_, err := r.execContext(ctx, `
		INSERT INTO users (id, name, email, image)
		SELECT id, name, email, image FROM authula.users
		ON CONFLICT (id) DO UPDATE
		SET name = EXCLUDED.name, email = EXCLUDED.email, image = EXCLUDED.image, updated_at = now()
		WHERE (users.name, users.email, users.image) IS DISTINCT FROM (EXCLUDED.name, EXCLUDED.email, EXCLUDED.image)`)
	return err
}

// EmailVerified reports whether a user has proved they own their email. It
// reads Authula's own row: the mirror does not carry the flag.
func (r *UserRepository) EmailVerified(ctx context.Context, id uuid.UUID) (bool, error) {
	var verified bool
	err := r.queryRowContext(ctx, `SELECT email_verified FROM authula.users WHERE id = $1`, id).Scan(&verified)
	return verified, translateNotFound("users", err)
}

// HasOtherThan reports whether Authula holds an account under any email but
// the given one, ignoring case.
func (r *UserRepository) HasOtherThan(ctx context.Context, email string) (bool, error) {
	var found bool
	err := r.queryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM authula.users WHERE lower(email) <> lower($1))`, email).Scan(&found)
	return found, err
}

// SetRole changes a mirrored user's role.
func (r *UserRepository) SetRole(ctx context.Context, id uuid.UUID, role string) error {
	res, err := r.execContext(ctx, `UPDATE users SET role = $2, updated_at = now() WHERE id = $1`, id, role)
	if err != nil {
		return err
	}
	return requireAffected(res, "user")
}

// Get returns a mirrored user.
func (r *UserRepository) Get(ctx context.Context, id uuid.UUID) (models.User, error) {
	var u models.User
	err := r.queryRowContext(ctx, `SELECT id, created_at, updated_at, name, email, image, role FROM users WHERE id = $1`, id).
		Scan(&u.ID, &u.CreatedAt, &u.UpdatedAt, &u.Name, &u.Email, &u.Image, &u.Role)
	return u, translateNotFound("users", err)
}

// Role returns a mirrored user's role.
func (r *UserRepository) Role(ctx context.Context, id uuid.UUID) (string, error) {
	var role string
	err := r.queryRowContext(ctx, `SELECT role FROM users WHERE id = $1`, id).Scan(&role)
	return role, translateNotFound("users", err)
}

// TimeZone returns the IANA zone a mirrored user picked for the clock.
func (r *UserRepository) TimeZone(ctx context.Context, id uuid.UUID) (string, error) {
	var zone string
	err := r.queryRowContext(ctx, `SELECT time_zone FROM users WHERE id = $1`, id).Scan(&zone)
	return zone, translateNotFound("users", err)
}

// SetTimeZone changes the IANA zone a mirrored user picked for the clock.
func (r *UserRepository) SetTimeZone(ctx context.Context, id uuid.UUID, zone string) error {
	res, err := r.execContext(ctx, `UPDATE users SET time_zone = $2, updated_at = now() WHERE id = $1`, id, zone)
	if err != nil {
		return err
	}
	return requireAffected(res, "user")
}

// Delete removes a user's mirror row, and with it everything the app holds
// for them. It is for a user Authula deleted as well (an OIDC sign-in the
// gate refused), never on its own.
func (r *UserRepository) Delete(ctx context.Context, id uuid.UUID) error {
	_, err := r.execContext(ctx, `DELETE FROM users WHERE id = $1`, id)
	return err
}
