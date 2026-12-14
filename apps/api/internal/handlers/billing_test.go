package handlers

import (
	"context"
	"database/sql"
	"database/sql/driver"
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
	"github.com/jackc/pgx/v5/pgconn"

	"montara-pass/api/internal/app"
	"montara-pass/api/internal/lib/apperr"
	"montara-pass/api/internal/lib/borderpay"
	"montara-pass/api/internal/lib/lemonsqueezy"
	"montara-pass/api/internal/models"
	"montara-pass/api/internal/repositories"
)

func TestApplyDiscount(t *testing.T) {
	month, year := "month", "year"
	price := func(variant, billing string, interval *string, amount int64) models.PlanPrice {
		return models.PlanPrice{VariantID: &variant, Billing: billing, BillingInterval: interval, Amount: amount}
	}
	ends := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	discounts := []lemonsqueezy.Discount{
		{Code: "LAUNCH20", AmountType: "percent", Amount: 20, Duration: "repeating", DurationInMonths: 3, Variants: []string{"1", "2"}, ExpiresAt: &ends},
		{Code: "FIVE", AmountType: "fixed", Amount: 500, Duration: "once"},
		{Code: "HUGE", AmountType: "fixed", Amount: 1_000_000, Duration: "forever", Variants: []string{"3"}},
	}
	cases := []struct {
		name     string
		price    models.PlanPrice
		code     string
		off      int64
		payments int // 0: nil
	}{
		{"monthly", price("1", models.PlanRecurring, &month, 300), "FIVE", 300, 1},
		{"yearly", price("2", models.PlanRecurring, &year, 3000), "LAUNCH20", 600, 1},
		{"lifetime", price("3", models.PlanOneTime, nil, 30000), "HUGE", 30000, 0},
		{"rounded down", price("2", models.PlanRecurring, &month, 3333), "LAUNCH20", 666, 3},
		{"no code applies", price("9", models.PlanOneTime, nil, 100), "FIVE", 100, 0},
	}
	for _, c := range cases {
		p := c.price
		applyDiscount(&p, discounts)
		if p.DiscountCode == nil || *p.DiscountCode != c.code || *p.DiscountAmount != c.off {
			t.Errorf("%s: %v %v, want %s %d", c.name, p.DiscountCode, p.DiscountAmount, c.code, c.off)
			continue
		}
		if (c.payments == 0) != (p.DiscountPayments == nil) || (p.DiscountPayments != nil && *p.DiscountPayments != c.payments) {
			t.Errorf("%s: payments %v, want %d", c.name, p.DiscountPayments, c.payments)
		}
	}

	bare := price("9", models.PlanOneTime, nil, 100)
	applyDiscount(&bare, discounts[:1])
	if bare.DiscountCode != nil {
		t.Errorf("a discount for other variants applied: %v", *bare.DiscountCode)
	}

	yearly := price("2", models.PlanRecurring, &year, 3000)
	applyDiscount(&yearly, discounts[:1])
	if code, amount := yearly.Discount(ends.Add(-time.Second)); code != "LAUNCH20" || amount != 2400 {
		t.Errorf("before it ends: %q %d", code, amount)
	}
	if code, amount := yearly.Discount(ends); code != "" || amount != 3000 {
		t.Errorf("once it ended: %q %d", code, amount)
	}

	qris := models.PlanPrice{Amount: 250000, DiscountPercent: 20}
	if code, amount := qris.Discount(time.Now()); code != "" || amount != 200000 {
		t.Errorf("percentage discount: %q %d, want '' 200000", code, amount)
	}
}

// Minimal sql/driver stub so BorderPayWebhook can be exercised end-to-end
// without requiring a live PostgreSQL instance.
type bpStubDriver struct {
	mu      sync.Mutex
	onExec  func(query string, args []driver.NamedValue) (driver.Result, error)
	onQuery func(query string, args []driver.NamedValue) (driver.Rows, error)
}

func (d *bpStubDriver) Open(string) (driver.Conn, error) { return &bpStubConn{d: d}, nil }

type bpStubConn struct{ d *bpStubDriver }

func (c *bpStubConn) Prepare(string) (driver.Stmt, error) { return nil, errors.New("unused") }
func (c *bpStubConn) Close() error                        { return nil }
func (c *bpStubConn) Begin() (driver.Tx, error)           { return nil, errors.New("unused") }

func (c *bpStubConn) ExecContext(_ context.Context, query string, args []driver.NamedValue) (driver.Result, error) {
	c.d.mu.Lock()
	fn := c.d.onExec
	c.d.mu.Unlock()
	if fn != nil {
		return fn(query, args)
	}
	return driver.RowsAffected(1), nil
}

func (c *bpStubConn) QueryContext(_ context.Context, query string, args []driver.NamedValue) (driver.Rows, error) {
	c.d.mu.Lock()
	fn := c.d.onQuery
	c.d.mu.Unlock()
	if fn != nil {
		return fn(query, args)
	}
	return nil, sql.ErrNoRows
}

type bpSingleRow struct {
	cols []string
	vals []driver.Value
	done bool
}

func (r *bpSingleRow) Columns() []string { return r.cols }
func (r *bpSingleRow) Close() error      { return nil }
func (r *bpSingleRow) Next(dest []driver.Value) error {
	if r.done {
		return io.EOF
	}
	r.done = true
	copy(dest, r.vals)
	return nil
}

var (
	bpStubOnce sync.Once
	bpStub     = &bpStubDriver{}
)

func openBPStubDB(t *testing.T) *sql.DB {
	t.Helper()
	bpStubOnce.Do(func() { sql.Register("bp_webhook_stub", bpStub) })
	db, err := sql.Open("bp_webhook_stub", "")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	return db
}

func TestBorderPayWebhook(t *testing.T) {
	var paymentStatus string
	bpAPI := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"reference_id":"sub-x","status":"` + paymentStatus + `"}`))
	}))
	defer bpAPI.Close()

	db := openBPStubDB(t)
	newServer := func(client *borderpay.Client) *fiber.App {
		a := &app.Application{
			BorderPay: client,
			Logger:    slog.New(slog.NewTextHandler(io.Discard, nil)),
			Repositories: repositories.Repositories{
				Billing: repositories.BillingRepository{BaseRepository: repositories.BaseRepository{DB: db}},
			},
		}
		h := &billingHandler{app: a}
		s := fiber.New(fiber.Config{
			ErrorHandler: func(c fiber.Ctx, err error) error {
				status, msg := apperr.From(err)
				return c.Status(status).SendString(msg)
			},
		})
		s.Post("/webhook", h.BorderPayWebhook)
		return s
	}

	send := func(s *fiber.App, token, body string) int {
		t.Helper()
		req := httptest.NewRequest(http.MethodPost, "/webhook", strings.NewReader(body))
		if token != "" {
			req.Header.Set("X-Borderpay-Token", token)
		}
		res, err := s.Test(req)
		if err != nil {
			t.Fatal(err)
		}
		return res.StatusCode
	}

	// Disabled provider -> 503.
	if got := send(newServer(nil), "secret", `{}`); got != http.StatusServiceUnavailable {
		t.Fatalf("disabled provider: status = %d, want 503", got)
	}

	srv := newServer(borderpay.New("bp_key", bpAPI.URL, "secret"))

	// Invalid token -> 403; invalid JSON -> 400; non-billing ref -> 200 ignored.
	if got := send(srv, "wrong", `{}`); got != http.StatusForbidden {
		t.Fatalf("invalid token: status = %d, want 403", got)
	}
	if got := send(srv, "secret", `{not-json`); got != http.StatusBadRequest {
		t.Fatalf("invalid json: status = %d, want 400", got)
	}
	if got := send(srv, "secret", `{"event":"payment.paid","data":{"reference_id":"other-not-uuid"}}`); got != http.StatusOK {
		t.Fatalf("non-billing ref: status = %d, want 200", got)
	}

	subID := uuid.New()
	planID := uuid.New().String()
	priceID := uuid.New().String()
	now := time.Now().UTC()
	subRow := func() driver.Rows {
		cols := make([]string, 38)
		return &bpSingleRow{
			cols: cols,
			vals: []driver.Value{
				// subscription (14): id, created_at, updated_at, user_id, plan_price_id, plan_id, status,
				// current_period_start, current_period_end, canceled_at, amount, currency, checkout_url, plan_name
				subID.String(), now, now, uuid.New().String(), priceID, planID, "pending",
				now, now.AddDate(0, 1, 0), nil, int64(50000), "IDR", nil, "Pro",
				// plan_price (24): id, created_at, updated_at, deleted_at, plan_id, code, name, description,
				// billing, interval, billing_interval, amount, compare_at_amount, discount_percent, currency,
				// provider, active, is_popular, is_sandbox, variant_id, discount_code, discount_amount,
				// discount_payments, discount_ends_at
				priceID, now, now, nil, planID, "pro-idr-monthly", "Pro Monthly", nil,
				"recurring", "monthly", "month", int64(50000), nil, int64(0), "IDR",
				"borderpay", true, false, false, nil, nil, nil, nil, nil,
			},
		}
	}

	// API reports payment still pending -> 200 and no DB write.
	paymentStatus = borderpay.StatusPending
	var execCount int
	bpStub.mu.Lock()
	bpStub.onExec = func(string, []driver.NamedValue) (driver.Result, error) {
		execCount++
		return driver.RowsAffected(1), nil
	}
	bpStub.onQuery = func(string, []driver.NamedValue) (driver.Rows, error) { return subRow(), nil }
	bpStub.mu.Unlock()

	paidBody := `{"event":"payment.paid","data":{"reference_id":"sub-` + subID.String() + `"}}`
	if got := send(srv, "secret", paidBody); got != http.StatusOK || execCount != 0 {
		t.Fatalf("unpaid api check: status=%d execCount=%d, want 200 and 0", got, execCount)
	}

	// API reports paid -> settles subscription and answers 200.
	paymentStatus = borderpay.StatusPaid
	if got := send(srv, "secret", paidBody); got != http.StatusOK || execCount != 1 {
		t.Fatalf("paid subscription: status=%d execCount=%d, want 200 and 1", got, execCount)
	}

	// Unique-index conflict (user already has another live subscription) -> logs and answers 200 (not 409).
	bpStub.mu.Lock()
	bpStub.onExec = func(string, []driver.NamedValue) (driver.Result, error) {
		return nil, &pgconn.PgError{Code: "23505"}
	}
	bpStub.mu.Unlock()
	if got := send(srv, "secret", paidBody); got != http.StatusOK {
		t.Fatalf("conflict on paid subscription: status=%d, want 200", got)
	}

	// Expired event drops pending subscription -> 200.
	execCount = 0
	bpStub.mu.Lock()
	bpStub.onExec = func(string, []driver.NamedValue) (driver.Result, error) {
		execCount++
		return driver.RowsAffected(1), nil
	}
	bpStub.mu.Unlock()
	expiredBody := `{"event":"payment.expired","data":{"reference_id":"sub-` + subID.String() + `"}}`
	if got := send(srv, "secret", expiredBody); got != http.StatusOK || execCount != 1 {
		t.Fatalf("expired subscription: status=%d execCount=%d, want 200 and 1", got, execCount)
	}
}
