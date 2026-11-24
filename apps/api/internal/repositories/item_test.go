package repositories

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"io"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	"montara-pass/api/internal/lib/apperr"
	"montara-pass/api/internal/models"
)

type stubItemDriver struct {
	mu      sync.Mutex
	queries []string
	onQuery func(query string, args []driver.NamedValue) (driver.Rows, error)
}

func (d *stubItemDriver) Open(string) (driver.Conn, error) { return &stubItemConn{d: d}, nil }

type stubItemConn struct{ d *stubItemDriver }

func (c *stubItemConn) Prepare(string) (driver.Stmt, error) { return nil, errors.New("unused") }
func (c *stubItemConn) Close() error                        { return nil }
func (c *stubItemConn) Begin() (driver.Tx, error)           { return &stubItemTx{}, nil }
func (c *stubItemConn) ExecContext(_ context.Context, query string, _ []driver.NamedValue) (driver.Result, error) {
	c.d.mu.Lock()
	c.d.queries = append(c.d.queries, query)
	c.d.mu.Unlock()
	return driver.RowsAffected(1), nil
}
func (c *stubItemConn) QueryContext(_ context.Context, query string, args []driver.NamedValue) (driver.Rows, error) {
	c.d.mu.Lock()
	c.d.queries = append(c.d.queries, query)
	fn := c.d.onQuery
	c.d.mu.Unlock()
	if fn != nil {
		return fn(query, args)
	}
	return &stubItemRows{}, nil
}

type stubItemTx struct{}

func (t *stubItemTx) Commit() error   { return nil }
func (t *stubItemTx) Rollback() error { return nil }

type stubItemRows struct {
	cols []string
	rows [][]driver.Value
	idx  int
}

func (r *stubItemRows) Columns() []string { return r.cols }
func (r *stubItemRows) Close() error      { return nil }
func (r *stubItemRows) Next(dest []driver.Value) error {
	if r.idx >= len(r.rows) {
		return io.EOF
	}
	copy(dest, r.rows[r.idx])
	r.idx++
	return nil
}

var (
	stubItemOnce sync.Once
	stubItemDrv  = &stubItemDriver{}
)

func openStubItemDB(t *testing.T) *sql.DB {
	t.Helper()
	stubItemOnce.Do(func() { sql.Register("stub_item_repo_test", stubItemDrv) })
	db, err := sql.Open("stub_item_repo_test", "")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	return db
}

func assertAppErrKind(t *testing.T, err error, want apperr.Kind) {
	t.Helper()
	var ae *apperr.Error
	if !errors.As(err, &ae) || ae.Kind != want {
		t.Fatalf("got err=%v, want apperr kind %d", err, want)
	}
}

func TestItemRepositoryUpdateAndRotateKeyGuards(t *testing.T) {
	db := openStubItemDB(t)
	repo := &ItemRepository{BaseRepository: BaseRepository{DB: db}}
	ctx := context.Background()
	itemID, userID := uuid.New(), uuid.New()

	t.Run("Update rejects cipher_version downgrade", func(t *testing.T) {
		stubItemDrv.mu.Lock()
		stubItemDrv.onQuery = func(string, []driver.NamedValue) (driver.Rows, error) {
			return &stubItemRows{
				cols: []string{"matched", "did_update", "cur_type", "cur_cipher_version"},
				rows: [][]driver.Value{{true, false, "authenticator", int64(2)}},
			}, nil
		}
		stubItemDrv.mu.Unlock()

		err := repo.Update(ctx, models.Item{
			Base:          models.Base{ID: itemID},
			Type:          "authenticator",
			CipherVersion: 1,
			EncryptedData: []byte("data"),
			Revision:      1,
		}, userID)
		assertAppErrKind(t, err, apperr.KindBadRequest)
	})

	t.Run("Update rejects authenticator re-type", func(t *testing.T) {
		stubItemDrv.mu.Lock()
		stubItemDrv.onQuery = func(string, []driver.NamedValue) (driver.Rows, error) {
			return &stubItemRows{
				cols: []string{"matched", "did_update", "cur_type", "cur_cipher_version"},
				rows: [][]driver.Value{{true, false, "authenticator", int64(2)}},
			}, nil
		}
		stubItemDrv.mu.Unlock()

		err := repo.Update(ctx, models.Item{
			Base:          models.Base{ID: itemID},
			Type:          "login",
			CipherVersion: 2,
			EncryptedData: []byte("data"),
			Revision:      1,
		}, userID)
		assertAppErrKind(t, err, apperr.KindBadRequest)
	})

	t.Run("Update returns conflict when stale or missing", func(t *testing.T) {
		stubItemDrv.mu.Lock()
		stubItemDrv.onQuery = func(string, []driver.NamedValue) (driver.Rows, error) {
			return &stubItemRows{
				cols: []string{"matched", "did_update", "cur_type", "cur_cipher_version"},
				rows: [][]driver.Value{{false, false, "", int64(0)}},
			}, nil
		}
		stubItemDrv.mu.Unlock()

		err := repo.Update(ctx, models.Item{
			Base:          models.Base{ID: itemID},
			Type:          "login",
			CipherVersion: 2,
			EncryptedData: []byte("data"),
			Revision:      1,
		}, userID)
		assertAppErrKind(t, err, apperr.KindConflict)
	})

	t.Run("Update succeeds when matched and updated", func(t *testing.T) {
		stubItemDrv.mu.Lock()
		stubItemDrv.onQuery = func(string, []driver.NamedValue) (driver.Rows, error) {
			return &stubItemRows{
				cols: []string{"matched", "did_update", "cur_type", "cur_cipher_version"},
				rows: [][]driver.Value{{true, true, "login", int64(1)}},
			}, nil
		}
		stubItemDrv.mu.Unlock()

		err := repo.Update(ctx, models.Item{
			Base:          models.Base{ID: itemID},
			Type:          "passkey",
			CipherVersion: 2,
			EncryptedData: []byte("data"),
			Revision:      1,
		}, userID)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
	})

	t.Run("RotateKey rejects cipher_version downgrade", func(t *testing.T) {
		stubItemDrv.mu.Lock()
		stubItemDrv.onQuery = func(string, []driver.NamedValue) (driver.Rows, error) {
			return &stubItemRows{
				cols: []string{"matched", "did_update", "cur_cipher_version"},
				rows: [][]driver.Value{{true, false, int64(2)}},
			}, nil
		}
		stubItemDrv.mu.Unlock()

		err := repo.RotateKey(ctx, models.Item{
			Base:          models.Base{ID: itemID},
			OwnerID:       userID,
			CipherVersion: 1,
			EncryptedData: []byte("data"),
			Revision:      1,
		}, map[uuid.UUID][]byte{userID: []byte("key")})
		assertAppErrKind(t, err, apperr.KindBadRequest)
	})
}

func TestItemRepositoryListSingleQueryAndOrder(t *testing.T) {
	db := openStubItemDB(t)
	repo := &ItemRepository{BaseRepository: BaseRepository{DB: db}}
	ctx := context.Background()
	uid, itemID := uuid.New(), uuid.New()
	now := time.Now().UTC()

	t.Run("single query returns items and COUNT(*) OVER() total", func(t *testing.T) {
		stubItemDrv.mu.Lock()
		stubItemDrv.queries = nil
		stubItemDrv.onQuery = func(string, []driver.NamedValue) (driver.Rows, error) {
			cols := make([]string, 15)
			return &stubItemRows{
				cols: cols,
				rows: [][]driver.Value{{
					itemID.String(), now, now, nil, uid.String(), "authenticator", int64(2),
					[]byte("cipher"), int64(1), "owner", []byte("key"), nil, false, nil, int64(42),
				}},
			}, nil
		}
		stubItemDrv.mu.Unlock()

		items, total, err := repo.List(ctx, ItemListParams{UserID: uid, Offset: 0, Limit: 25})
		if err != nil {
			t.Fatalf("List: %v", err)
		}
		if len(items) != 1 || total != 42 || items[0].Type != "authenticator" || items[0].CipherVersion != 2 {
			t.Fatalf("items=%+v total=%d", items, total)
		}
		stubItemDrv.mu.Lock()
		queries := append([]string(nil), stubItemDrv.queries...)
		stubItemDrv.mu.Unlock()
		if len(queries) != 1 {
			t.Fatalf("executed %d queries, want 1", len(queries))
		}
		if !strings.Contains(queries[0], "COUNT(*) OVER()") || !strings.Contains(queries[0], "ORDER BY m.item_id DESC") {
			t.Fatalf("unexpected query SQL: %s", queries[0])
		}
	})

	t.Run("empty offset 0 runs 1 query and returns total 0", func(t *testing.T) {
		stubItemDrv.mu.Lock()
		stubItemDrv.queries = nil
		stubItemDrv.onQuery = func(string, []driver.NamedValue) (driver.Rows, error) {
			return &stubItemRows{cols: make([]string, 15)}, nil
		}
		stubItemDrv.mu.Unlock()

		items, total, err := repo.List(ctx, ItemListParams{UserID: uid, Offset: 0, Limit: 25})
		if err != nil || len(items) != 0 || total != 0 {
			t.Fatalf("items=%d total=%d err=%v", len(items), total, err)
		}
		if len(stubItemDrv.queries) != 1 {
			t.Fatalf("executed %d queries, want 1", len(stubItemDrv.queries))
		}
	})

	t.Run("empty past-end offset falls back to Count", func(t *testing.T) {
		stubItemDrv.mu.Lock()
		stubItemDrv.queries = nil
		stubItemDrv.onQuery = func(query string, _ []driver.NamedValue) (driver.Rows, error) {
			if strings.Contains(query, "SELECT COUNT(*) FROM") {
				return &stubItemRows{cols: []string{"count"}, rows: [][]driver.Value{{int64(7)}}}, nil
			}
			return &stubItemRows{cols: make([]string, 15)}, nil
		}
		stubItemDrv.mu.Unlock()

		items, total, err := repo.List(ctx, ItemListParams{UserID: uid, Offset: 50, Limit: 25})
		if err != nil || len(items) != 0 || total != 7 {
			t.Fatalf("items=%d total=%d err=%v", len(items), total, err)
		}
		if len(stubItemDrv.queries) != 2 {
			t.Fatalf("executed %d queries, want 2", len(stubItemDrv.queries))
		}
	})
}
