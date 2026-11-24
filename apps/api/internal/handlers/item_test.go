package handlers

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/gofiber/fiber/v3"
	"github.com/google/uuid"

	"montara-pass/api/internal/app"
	"montara-pass/api/internal/lib"
	"montara-pass/api/internal/lib/apperr"
	"montara-pass/api/internal/models"
	"montara-pass/api/internal/repositories"
)

type itemStubDriver struct {
	mu      sync.Mutex
	onQuery func(query string, args []driver.NamedValue) (driver.Rows, error)
}

func (d *itemStubDriver) Open(string) (driver.Conn, error) { return &itemStubConn{d: d}, nil }

type itemStubConn struct{ d *itemStubDriver }

func (c *itemStubConn) Prepare(string) (driver.Stmt, error) { return nil, errors.New("unused") }
func (c *itemStubConn) Close() error                        { return nil }
func (c *itemStubConn) Begin() (driver.Tx, error)           { return &itemStubTx{}, nil }
func (c *itemStubConn) ExecContext(context.Context, string, []driver.NamedValue) (driver.Result, error) {
	return driver.RowsAffected(1), nil
}
func (c *itemStubConn) QueryContext(_ context.Context, query string, args []driver.NamedValue) (driver.Rows, error) {
	c.d.mu.Lock()
	fn := c.d.onQuery
	c.d.mu.Unlock()
	if fn != nil {
		return fn(query, args)
	}
	return &itemStubRows{}, nil
}

type itemStubTx struct{}

func (t *itemStubTx) Commit() error   { return nil }
func (t *itemStubTx) Rollback() error { return nil }

type itemStubRows struct {
	cols []string
	rows [][]driver.Value
	idx  int
}

func (r *itemStubRows) Columns() []string { return r.cols }
func (r *itemStubRows) Close() error      { return nil }
func (r *itemStubRows) Next(dest []driver.Value) error {
	if r.idx >= len(r.rows) {
		return io.EOF
	}
	copy(dest, r.rows[r.idx])
	r.idx++
	return nil
}

var (
	itemStubOnce sync.Once
	itemStubDrv  = &itemStubDriver{}
)

func openItemStubDB(t *testing.T) *sql.DB {
	t.Helper()
	itemStubOnce.Do(func() { sql.Register("stub_item_handler_test", itemStubDrv) })
	db, err := sql.Open("stub_item_handler_test", "")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	return db
}

func newTestItemApp(t *testing.T, uid uuid.UUID) *fiber.App {
	t.Helper()
	db := openItemStubDB(t)
	a := &app.Application{
		Logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
		Repositories: repositories.Repositories{
			Item:     repositories.ItemRepository{BaseRepository: repositories.BaseRepository{DB: db}},
			Activity: repositories.ActivityRepository{BaseRepository: repositories.BaseRepository{DB: db}},
		},
	}
	h := &itemHandler{app: a}
	srv := fiber.New(fiber.Config{
		ErrorHandler: func(c fiber.Ctx, err error) error {
			status, msg := apperr.From(err)
			return c.Status(status).JSON(fiber.Map{"message": msg})
		},
	})
	srv.Use(func(c fiber.Ctx) error {
		lib.ContextSetUID(c, uid)
		return c.Next()
	})
	srv.Get("/items", h.List)
	srv.Put("/items/:id", h.Update)
	srv.Put("/items/:id/key", h.RotateKey)
	srv.Get("/sharing", h.Shared)
	return srv
}

func TestItemHandlerUpdateAndRotateKeyGuards(t *testing.T) {
	uid, itemID := uuid.New(), uuid.New()
	now := time.Now().UTC()
	b64 := base64.StdEncoding.EncodeToString([]byte("secret"))
	srv := newTestItemApp(t, uid)

	itemRow := func(typ string, cipherVersion int64) driver.Rows {
		return &itemStubRows{
			cols: make([]string, 14),
			rows: [][]driver.Value{{
				itemID.String(), now, now, nil, uid.String(), typ, cipherVersion,
				[]byte("cipher"), int64(1), "owner", []byte("key"), nil, false, nil,
			}},
		}
	}

	t.Run("rejects cipher_version downgrade on Update", func(t *testing.T) {
		itemStubDrv.mu.Lock()
		itemStubDrv.onQuery = func(string, []driver.NamedValue) (driver.Rows, error) {
			return itemRow("authenticator", 2), nil
		}
		itemStubDrv.mu.Unlock()

		req := httptest.NewRequest(http.MethodPut, "/items/"+itemID.String(),
			strings.NewReader(`{"type":"authenticator","cipher_version":1,"encrypted_data":"`+b64+`","revision":1}`))
		req.Header.Set("Content-Type", "application/json")
		res, err := srv.Test(req)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		if res.StatusCode != http.StatusBadRequest {
			t.Fatalf("status=%d, want 400", res.StatusCode)
		}
	})

	t.Run("rejects authenticator re-type on Update", func(t *testing.T) {
		itemStubDrv.mu.Lock()
		itemStubDrv.onQuery = func(string, []driver.NamedValue) (driver.Rows, error) {
			return itemRow("authenticator", 2), nil
		}
		itemStubDrv.mu.Unlock()

		req := httptest.NewRequest(http.MethodPut, "/items/"+itemID.String(),
			strings.NewReader(`{"type":"login","cipher_version":2,"encrypted_data":"`+b64+`","revision":1}`))
		req.Header.Set("Content-Type", "application/json")
		res, err := srv.Test(req)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		if res.StatusCode != http.StatusBadRequest {
			t.Fatalf("status=%d, want 400", res.StatusCode)
		}
	})

	t.Run("rejects cipher_version downgrade on RotateKey", func(t *testing.T) {
		itemStubDrv.mu.Lock()
		itemStubDrv.onQuery = func(string, []driver.NamedValue) (driver.Rows, error) {
			return itemRow("authenticator", 2), nil
		}
		itemStubDrv.mu.Unlock()

		body := `{"cipher_version":1,"encrypted_data":"` + b64 + `","revision":1,"member_keys":[{"user_id":"` + uid.String() + `","encrypted_item_key":"` + b64 + `"}]}`
		req := httptest.NewRequest(http.MethodPut, "/items/"+itemID.String()+"/key", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		res, err := srv.Test(req)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		if res.StatusCode != http.StatusBadRequest {
			t.Fatalf("status=%d, want 400", res.StatusCode)
		}
	})
}

func TestItemHandlerSharedNonNilMembers(t *testing.T) {
	uid, itemID := uuid.New(), uuid.New()
	now := time.Now().UTC()
	srv := newTestItemApp(t, uid)

	itemStubDrv.mu.Lock()
	itemStubDrv.onQuery = func(query string, _ []driver.NamedValue) (driver.Rows, error) {
		// ListSharedMembers joins users; return empty rows to simulate a concurrent unshare.
		if strings.Contains(query, "JOIN item_members m2") {
			return &itemStubRows{cols: make([]string, 6)}, nil
		}
		return &itemStubRows{
			cols: make([]string, 14),
			rows: [][]driver.Value{{
				itemID.String(), now, now, nil, uid.String(), "authenticator", int64(2),
				[]byte("cipher"), int64(1), "owner", []byte("key"), nil, false, nil,
			}},
		}, nil
	}
	itemStubDrv.mu.Unlock()

	res, err := srv.Test(httptest.NewRequest(http.MethodGet, "/sharing", nil))
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		t.Fatalf("status=%d, want 200", res.StatusCode)
	}
	raw, err := io.ReadAll(res.Body)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(raw), `"members":null`) {
		t.Fatalf("response contained members:null: %s", raw)
	}
	var parsed struct {
		Data []struct {
			Members []models.ItemMember `json:"members"`
		} `json:"data"`
	}
	if err := json.Unmarshal(raw, &parsed); err != nil {
		t.Fatal(err)
	}
	if len(parsed.Data) != 1 || parsed.Data[0].Members == nil || len(parsed.Data[0].Members) != 0 {
		t.Fatalf("unexpected sharing payload: %s", raw)
	}
}
