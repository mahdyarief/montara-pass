package repositories

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"strings"
	"sync"
	"testing"

	"github.com/google/uuid"
)

type stubExecDriver struct {
	mu           sync.Mutex
	queries      []string
	failOnSubstr string
	failErr      error
}

func (d *stubExecDriver) Open(string) (driver.Conn, error) { return &stubExecConn{d: d}, nil }

type stubExecConn struct{ d *stubExecDriver }

func (c *stubExecConn) Prepare(string) (driver.Stmt, error) { return nil, errors.New("not implemented") }
func (c *stubExecConn) Close() error                        { return nil }
func (c *stubExecConn) Begin() (driver.Tx, error)           { return nil, errors.New("not implemented") }
func (c *stubExecConn) ExecContext(_ context.Context, query string, _ []driver.NamedValue) (driver.Result, error) {
	c.d.mu.Lock()
	c.d.queries = append(c.d.queries, query)
	failSubstr, failErr := c.d.failOnSubstr, c.d.failErr
	c.d.mu.Unlock()
	if failSubstr != "" && strings.Contains(query, failSubstr) {
		return nil, failErr
	}
	return driver.RowsAffected(1), nil
}

// SEC-04: SessionRepository.Delete and DeleteOthers must clear
// authula.trusted_devices rows for the user and gracefully tolerate a missing
// trusted_devices table in minimal test setups.
func TestSessionRepositoryDeletesTrustedDevices(t *testing.T) {
	drv := &stubExecDriver{}
	sql.Register("stub_session_repo_test", drv)
	db, err := sql.Open("stub_session_repo_test", "")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	repo := &SessionRepository{BaseRepository: BaseRepository{DB: db}}
	uid := uuid.New()
	sid := uuid.New()

	t.Run("DeleteOthers purges trusted_devices", func(t *testing.T) {
		drv.queries, drv.failOnSubstr, drv.failErr = nil, "", nil
		n, err := repo.DeleteOthers(context.Background(), uid, sid.String())
		if err != nil || n != 1 {
			t.Fatalf("DeleteOthers: n=%d err=%v, want 1 / nil", n, err)
		}
		if len(drv.queries) != 2 ||
			!strings.Contains(drv.queries[0], "DELETE FROM authula.sessions") ||
			!strings.Contains(drv.queries[1], "DELETE FROM authula.trusted_devices") {
			t.Fatalf("unexpected queries: %v", drv.queries)
		}
	})

	t.Run("Delete purges trusted_devices", func(t *testing.T) {
		drv.queries, drv.failOnSubstr, drv.failErr = nil, "", nil
		if err := repo.Delete(context.Background(), uid, sid); err != nil {
			t.Fatalf("Delete: %v", err)
		}
		if len(drv.queries) != 2 ||
			!strings.Contains(drv.queries[0], "DELETE FROM authula.sessions") ||
			!strings.Contains(drv.queries[1], "DELETE FROM authula.trusted_devices") {
			t.Fatalf("unexpected queries: %v", drv.queries)
		}
	})

	t.Run("missing trusted_devices table is ignored gracefully", func(t *testing.T) {
		drv.queries = nil
		drv.failOnSubstr = "authula.trusted_devices"
		drv.failErr = errors.New(`ERROR: relation "authula.trusted_devices" does not exist (SQLSTATE 42P01)`)
		if _, err := repo.DeleteOthers(context.Background(), uid, sid.String()); err != nil {
			t.Fatalf("DeleteOthers failed on missing table: %v", err)
		}
	})
}
