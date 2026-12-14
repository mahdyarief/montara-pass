package repositories

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"

	"montara-pass/api/internal/lib"
	"montara-pass/api/internal/lib/apperr"
	"montara-pass/api/internal/lib/constant"
	"montara-pass/api/internal/models"

	"github.com/google/uuid"
)

// BillingRepository manages the Cloud Edition's plans, plan prices,
// subscriptions and purchases (see migrations/cloud).
type BillingRepository struct {
	BaseRepository
}

var nonSlugChar = regexp.MustCompile(`[^a-z0-9_-]+`)

func slugifyCode(raw, fallback string) string {
	s := strings.ToLower(strings.TrimSpace(raw))
	s = strings.ReplaceAll(s, " ", "-")
	s = nonSlugChar.ReplaceAllString(s, "-")
	s = strings.Trim(s, "-_")
	if s == "" {
		return fallback
	}
	if len(s) > 64 {
		s = strings.Trim(s[:64], "-_")
	}
	if s == "" {
		return fallback
	}
	return s
}

const planColumns = `
	p.id, p.created_at, p.updated_at, p.deleted_at,
	p.code, p.name, p.description, p.features, p.is_active, p.sort_order`

func scanPlan(row rowScanner) (models.Plan, error) {
	var p models.Plan
	var featuresRaw []byte
	err := row.Scan(
		&p.ID, &p.CreatedAt, &p.UpdatedAt, &p.DeletedAt,
		&p.Code, &p.Name, &p.Description, &featuresRaw, &p.IsActive, &p.SortOrder,
	)
	if err != nil {
		return p, translateNotFound("plans", err)
	}
	p.Features = []string{}
	if len(featuresRaw) > 0 {
		_ = json.Unmarshal(featuresRaw, &p.Features)
	}
	if p.Features == nil {
		p.Features = []string{}
	}
	p.Prices = []models.PlanPrice{}
	return p, nil
}

const planPriceColumns = `
	pp.id, pp.created_at, pp.updated_at, pp.deleted_at, pp.plan_id,
	pp.code, pp.name, pp.description, pp.billing, pp.interval, pp.billing_interval,
	pp.amount, pp.compare_at_amount, pp.discount_percent, pp.currency, pp.provider,
	pp.active, pp.is_popular, pp.is_sandbox, pp.variant_id,
	pp.discount_code, pp.discount_amount, pp.discount_payments, pp.discount_ends_at`

func planPriceDest(pp *models.PlanPrice) []any {
	return []any{
		&pp.ID, &pp.CreatedAt, &pp.UpdatedAt, &pp.DeletedAt, &pp.PlanID,
		&pp.Code, &pp.Name, &pp.Description, &pp.Billing, &pp.Interval, &pp.BillingInterval,
		&pp.Amount, &pp.CompareAtAmount, &pp.DiscountPercent, &pp.Currency, &pp.Provider,
		&pp.Active, &pp.IsPopular, &pp.IsSandbox, &pp.VariantID,
		&pp.DiscountCode, &pp.DiscountAmount, &pp.DiscountPayments, &pp.DiscountEndsAt,
	}
}

func scanPlanPrice(row rowScanner) (models.PlanPrice, error) {
	var pp models.PlanPrice
	err := row.Scan(planPriceDest(&pp)...)
	return pp, translateNotFound("plan_prices", err)
}

// ListPlansWithPrices returns plans with their nested prices. With all=false,
// only active non-deleted plans and active non-sandbox prices are returned.
func (r *BillingRepository) ListPlansWithPrices(ctx context.Context, all bool) ([]models.Plan, error) {
	planRows, err := r.queryContext(ctx, fmt.Sprintf(`
		SELECT %s FROM plans p
		WHERE p.deleted_at IS NULL AND (p.is_active OR $1)
		ORDER BY p.sort_order ASC, p.created_at ASC, p.code ASC`, planColumns), all)
	if err != nil {
		return nil, err
	}
	plans, err := collectRows(planRows, scanPlan)
	if err != nil {
		return nil, err
	}
	if len(plans) == 0 {
		return plans, nil
	}

	priceRows, err := r.queryContext(ctx, fmt.Sprintf(`
		SELECT %s FROM plan_prices pp
		WHERE pp.deleted_at IS NULL AND ($1 OR (pp.active AND NOT pp.is_sandbox))
		ORDER BY pp.billing DESC, pp.amount ASC, pp.code ASC`, planPriceColumns), all)
	if err != nil {
		return nil, err
	}
	prices, err := collectRows(priceRows, scanPlanPrice)
	if err != nil {
		return nil, err
	}

	byPlan := make(map[uuid.UUID][]models.PlanPrice, len(plans))
	for _, pp := range prices {
		byPlan[pp.PlanID] = append(byPlan[pp.PlanID], pp)
	}
	for i := range plans {
		if list := byPlan[plans[i].ID]; list != nil {
			plans[i].Prices = list
		}
	}
	return plans, nil
}

// GetPlan returns one non-deleted plan with its non-deleted prices.
func (r *BillingRepository) GetPlan(ctx context.Context, id uuid.UUID) (models.Plan, error) {
	p, err := scanPlan(r.queryRowContext(ctx, fmt.Sprintf(`
		SELECT %s FROM plans p WHERE p.id = $1 AND p.deleted_at IS NULL`, planColumns), id))
	if err != nil {
		return p, err
	}
	priceRows, err := r.queryContext(ctx, fmt.Sprintf(`
		SELECT %s FROM plan_prices pp
		WHERE pp.plan_id = $1 AND pp.deleted_at IS NULL
		ORDER BY pp.billing DESC, pp.amount ASC, pp.code ASC`, planPriceColumns), id)
	if err != nil {
		return p, err
	}
	prices, err := collectRows(priceRows, scanPlanPrice)
	if err != nil {
		return p, err
	}
	p.Prices = prices
	return p, nil
}

// CreatePlan creates a new customer-facing plan tier.
func (r *BillingRepository) CreatePlan(ctx context.Context, p models.Plan) (models.Plan, error) {
	id, err := uuid.NewV7()
	if err != nil {
		return models.Plan{}, err
	}
	code := p.Code
	if code == "" {
		code = slugifyCode(p.Name, "plan-"+id.String()[:8])
	}
	featuresJSON, err := json.Marshal(nonNilStrings(p.Features))
	if err != nil {
		return models.Plan{}, err
	}
	row := r.queryRowContext(ctx, fmt.Sprintf(`
		INSERT INTO plans (id, code, name, description, features, is_active, sort_order)
		VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)
		RETURNING %s`, strings.ReplaceAll(planColumns, "p.", "")),
		id, code, p.Name, p.Description, string(featuresJSON), p.IsActive, p.SortOrder,
	)
	created, err := scanPlan(row)
	if hasPgCode(err, pgUniqueViolation) {
		return models.Plan{}, apperr.New(apperr.KindConflict, "a plan with code %q already exists", code)
	}
	return created, err
}

// UpdatePlan updates an existing non-deleted plan.
func (r *BillingRepository) UpdatePlan(ctx context.Context, id uuid.UUID, p models.Plan) (models.Plan, error) {
	featuresJSON, err := json.Marshal(nonNilStrings(p.Features))
	if err != nil {
		return models.Plan{}, err
	}
	row := r.queryRowContext(ctx, fmt.Sprintf(`
		UPDATE plans
		SET code = $2, name = $3, description = $4, features = $5::jsonb,
		    is_active = $6, sort_order = $7, updated_at = now()
		WHERE id = $1 AND deleted_at IS NULL
		RETURNING %s`, strings.ReplaceAll(planColumns, "p.", "")),
		id, p.Code, p.Name, p.Description, string(featuresJSON), p.IsActive, p.SortOrder,
	)
	updated, err := scanPlan(row)
	if hasPgCode(err, pgUniqueViolation) {
		return models.Plan{}, apperr.New(apperr.KindConflict, "a plan with code %q already exists", p.Code)
	}
	if err != nil {
		return models.Plan{}, err
	}
	return r.GetPlan(ctx, updated.ID)
}

// SoftDeletePlan marks a plan and all its prices as deleted and inactive.
func (r *BillingRepository) SoftDeletePlan(ctx context.Context, id uuid.UUID) error {
	return lib.WithTransaction(ctx, r.DB, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `
			UPDATE plans SET deleted_at = now(), is_active = false, updated_at = now()
			WHERE id = $1 AND deleted_at IS NULL`, id)
		if err != nil {
			return err
		}
		n, _ := res.RowsAffected()
		if n == 0 {
			return apperr.New(apperr.KindNotFound, "record not found in plans")
		}
		_, err = tx.ExecContext(ctx, `
			UPDATE plan_prices SET deleted_at = now(), active = false, updated_at = now()
			WHERE plan_id = $1 AND deleted_at IS NULL`, id)
		return err
	})
}

// ListPlanPrices lists all non-deleted plan prices with their parent plan name.
func (r *BillingRepository) ListPlanPrices(ctx context.Context) ([]models.PlanPrice, error) {
	rows, err := r.queryContext(ctx, fmt.Sprintf(`
		SELECT %s, p.name
		FROM plan_prices pp
		JOIN plans p ON p.id = pp.plan_id
		WHERE pp.deleted_at IS NULL AND p.deleted_at IS NULL
		ORDER BY p.sort_order ASC, pp.billing DESC, pp.amount ASC, pp.code ASC`, planPriceColumns))
	if err != nil {
		return nil, err
	}
	return collectRows(rows, func(row rowScanner) (models.PlanPrice, error) {
		var pp models.PlanPrice
		err := row.Scan(append(planPriceDest(&pp), &pp.PlanName)...)
		return pp, err
	})
}

// GetPlanPrice returns one non-deleted plan price.
func (r *BillingRepository) GetPlanPrice(ctx context.Context, id uuid.UUID) (models.PlanPrice, error) {
	return scanPlanPrice(r.queryRowContext(ctx, fmt.Sprintf(`
		SELECT %s FROM plan_prices pp
		WHERE pp.id = $1 AND pp.deleted_at IS NULL`, planPriceColumns), id))
}

// GetPlanPriceWithPlan returns one non-deleted plan price together with its
// parent plan's active status and name.
func (r *BillingRepository) GetPlanPriceWithPlan(ctx context.Context, id uuid.UUID) (models.PlanPrice, bool, error) {
	var pp models.PlanPrice
	var parentActive bool
	err := r.queryRowContext(ctx, fmt.Sprintf(`
		SELECT %s, p.name, p.is_active
		FROM plan_prices pp
		JOIN plans p ON p.id = pp.plan_id
		WHERE pp.id = $1 AND pp.deleted_at IS NULL AND p.deleted_at IS NULL`, planPriceColumns), id).
		Scan(append(planPriceDest(&pp), &pp.PlanName, &parentActive)...)
	return pp, parentActive, translateNotFound("plan_prices", err)
}

// CreatePlanPrice adds a price option under a plan.
func (r *BillingRepository) CreatePlanPrice(ctx context.Context, pp models.PlanPrice) (models.PlanPrice, error) {
	parent, err := r.GetPlan(ctx, pp.PlanID)
	if err != nil {
		return models.PlanPrice{}, err
	}

	var dup int
	if err := r.queryRowContext(ctx, `
		SELECT count(*) FROM plan_prices
		WHERE plan_id = $1 AND interval = $2 AND provider = $3 AND is_sandbox = $4 AND deleted_at IS NULL`,
		pp.PlanID, pp.Interval, pp.Provider, pp.IsSandbox,
	).Scan(&dup); err != nil {
		return models.PlanPrice{}, err
	}
	if dup > 0 {
		return models.PlanPrice{}, apperr.New(apperr.KindConflict, "a %s price for %s already exists on this plan", pp.Interval, pp.Provider)
	}

	id, err := uuid.NewV7()
	if err != nil {
		return models.PlanPrice{}, err
	}
	billing, billingInterval := models.BillingShapeFromInterval(pp.Interval)
	code := pp.Code
	if code == "" {
		suffix := pp.Provider
		if pp.Provider == models.PlanBorderPay {
			suffix = "idr"
		} else if pp.Provider == models.PlanSolanaUSDC {
			suffix = "usdc"
		}
		code = slugifyCode(fmt.Sprintf("%s-%s-%s", parent.Code, pp.Interval, suffix), "price-"+id.String()[:8])
	}
	name := strings.TrimSpace(pp.Name)
	if name == "" {
		name = defaultPriceName(parent.Name, pp.Interval)
	}

	row := r.queryRowContext(ctx, fmt.Sprintf(`
		INSERT INTO plan_prices (
			id, plan_id, code, name, description, billing, interval, billing_interval,
			amount, compare_at_amount, discount_percent, currency, provider,
			active, is_popular, is_sandbox, variant_id
		)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
		RETURNING %s`, strings.ReplaceAll(planPriceColumns, "pp.", "")),
		id, pp.PlanID, code, name, pp.Description, billing, pp.Interval, billingInterval,
		pp.Amount, pp.CompareAtAmount, pp.DiscountPercent, pp.Currency, pp.Provider,
		pp.Active, pp.IsPopular, pp.IsSandbox, pp.VariantID,
	)
	created, err := scanPlanPrice(row)
	if hasPgCode(err, pgUniqueViolation) {
		return models.PlanPrice{}, apperr.New(apperr.KindConflict, "a plan price with that code, slot, or variant already exists")
	}
	if err == nil {
		created.PlanName = parent.Name
	}
	return created, err
}

// UpdatePlanPrice updates an existing non-deleted plan price.
func (r *BillingRepository) UpdatePlanPrice(ctx context.Context, id uuid.UUID, pp models.PlanPrice) (models.PlanPrice, error) {
	billing, billingInterval := models.BillingShapeFromInterval(pp.Interval)
	row := r.queryRowContext(ctx, fmt.Sprintf(`
		UPDATE plan_prices
		SET plan_id = $2, code = $3, name = $4, description = $5,
		    billing = $6, interval = $7, billing_interval = $8,
		    amount = $9, compare_at_amount = $10, discount_percent = $11,
		    currency = $12, provider = $13, active = $14, is_popular = $15,
		    is_sandbox = $16, variant_id = $17, updated_at = now()
		WHERE id = $1 AND deleted_at IS NULL
		RETURNING %s`, strings.ReplaceAll(planPriceColumns, "pp.", "")),
		id, pp.PlanID, pp.Code, pp.Name, pp.Description,
		billing, pp.Interval, billingInterval,
		pp.Amount, pp.CompareAtAmount, pp.DiscountPercent,
		pp.Currency, pp.Provider, pp.Active, pp.IsPopular,
		pp.IsSandbox, pp.VariantID,
	)
	updated, err := scanPlanPrice(row)
	if hasPgCode(err, pgUniqueViolation) {
		return models.PlanPrice{}, apperr.New(apperr.KindConflict, "a plan price with that code, slot, or variant already exists")
	}
	return updated, err
}

// SoftDeletePlanPrice marks a plan price deleted and inactive.
func (r *BillingRepository) SoftDeletePlanPrice(ctx context.Context, id uuid.UUID) error {
	res, err := r.execContext(ctx, `
		UPDATE plan_prices SET deleted_at = now(), active = false, updated_at = now()
		WHERE id = $1 AND deleted_at IS NULL`, id)
	if err != nil {
		return err
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return apperr.New(apperr.KindNotFound, "record not found in plan_prices")
	}
	return nil
}

func nonNilStrings(in []string) []string {
	out := make([]string, 0, len(in))
	for _, s := range in {
		if trimmed := strings.TrimSpace(s); trimmed != "" {
			out = append(out, trimmed)
		}
	}
	return out
}

func defaultPriceName(planName, interval string) string {
	switch interval {
	case models.IntervalMonthly:
		return planName + " Monthly"
	case models.IntervalYearly:
		return planName + " Yearly"
	default:
		return planName + " Lifetime"
	}
}

// SyncPlanPrices synchronizes Lemon Squeezy variants into plan_prices (and
// ensures each product has a parent plan row). BorderPay and USDC Solana rows
// are never touched. Variants whose billing kind changed or that disappeared from
// Lemon Squeezy are deactivated.
func (r *BillingRepository) SyncPlanPrices(ctx context.Context, prices []models.PlanPrice) (changedKind []string, err error) {
	err = lib.WithTransaction(ctx, r.DB, func(tx *sql.Tx) error {
		kept := []string{}
		parentCache := map[string]uuid.UUID{}

		ensureParent := func(p models.PlanPrice) (uuid.UUID, error) {
			parentName := strings.TrimSpace(p.PlanName)
			if parentName == "" {
				parentName = "Pro"
			}
			key := strings.ToLower(parentName)
			if id, ok := parentCache[key]; ok {
				return id, nil
			}
			code := slugifyCode(parentName, "pro")
			var id uuid.UUID
			err := tx.QueryRowContext(ctx, `
				SELECT id FROM plans
				WHERE deleted_at IS NULL AND (lower(name) = $1 OR code = $2)
				ORDER BY sort_order ASC, created_at ASC
				LIMIT 1`, key, code).Scan(&id)
			if err == nil {
				parentCache[key] = id
				return id, nil
			}
			if !errors.Is(err, sql.ErrNoRows) {
				return uuid.Nil, err
			}
			id, err = uuid.NewV7()
			if err != nil {
				return uuid.Nil, err
			}
			if err := tx.QueryRowContext(ctx, `
				INSERT INTO plans (id, code, name, description, features, is_active, sort_order)
				VALUES ($1, $2, $3, $4, '[]'::jsonb, true, 0)
				RETURNING id`, id, code, parentName, p.Description).Scan(&id); err != nil {
				return uuid.Nil, err
			}
			parentCache[key] = id
			return id, nil
		}

		for _, p := range prices {
			var existingPlanID uuid.UUID
			if p.VariantID != nil {
				_ = tx.QueryRowContext(ctx, `
					SELECT plan_id FROM plan_prices
					WHERE variant_id = $1 AND deleted_at IS NULL`, *p.VariantID).Scan(&existingPlanID)
			}
			planID := existingPlanID
			if planID == uuid.Nil {
				planID, err = ensureParent(p)
				if err != nil {
					return err
				}
			}

			var id uuid.UUID
			err := tx.QueryRowContext(ctx, `
				INSERT INTO plan_prices (
					plan_id, code, name, description, billing, interval, billing_interval,
					amount, currency, provider, active, is_popular, is_sandbox, variant_id,
					discount_code, discount_amount, discount_payments, discount_ends_at
				)
				VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)
				ON CONFLICT (variant_id) WHERE deleted_at IS NULL AND variant_id IS NOT NULL DO UPDATE
				SET name = EXCLUDED.name, description = EXCLUDED.description,
				    interval = EXCLUDED.interval, billing_interval = EXCLUDED.billing_interval,
				    amount = EXCLUDED.amount, currency = EXCLUDED.currency, active = EXCLUDED.active,
				    is_sandbox = EXCLUDED.is_sandbox, updated_at = now(),
				    discount_code = EXCLUDED.discount_code, discount_amount = EXCLUDED.discount_amount,
				    discount_payments = EXCLUDED.discount_payments, discount_ends_at = EXCLUDED.discount_ends_at,
				    compare_at_amount = CASE WHEN plan_prices.compare_at_amount > EXCLUDED.amount
				                             THEN plan_prices.compare_at_amount END
				WHERE plan_prices.billing = EXCLUDED.billing
				RETURNING id`,
				planID, p.Code, p.Name, p.Description, p.Billing, p.Interval, p.BillingInterval,
				p.Amount, p.Currency, models.PlanLemonSqueezy, p.Active, p.IsPopular, p.IsSandbox, p.VariantID,
				p.DiscountCode, p.DiscountAmount, p.DiscountPayments, p.DiscountEndsAt,
			).Scan(&id)
			switch {
			case errors.Is(err, sql.ErrNoRows):
				changedKind = append(changedKind, p.Code)
			case err != nil:
				return fmt.Errorf("sync plan price %s: %w", p.Code, err)
			default:
				kept = append(kept, *p.VariantID)
			}
		}

		_, err := tx.ExecContext(ctx, `
			UPDATE plan_prices SET active = false, updated_at = now()
			WHERE deleted_at IS NULL AND active AND provider = $1
			  AND variant_id IS NOT NULL AND NOT (variant_id = ANY($2))`,
			models.PlanLemonSqueezy, kept)
		return err
	})
	return changedKind, err
}

const subscriptionColumns = `
	s.id, s.created_at, s.updated_at, s.user_id, s.plan_price_id, pp.plan_id, s.status,
	s.current_period_start, s.current_period_end, s.canceled_at,
	s.amount, s.currency, s.checkout_url, p.name, ` + planPriceColumns

func subscriptionDest(s *models.Subscription) []any {
	return append([]any{
		&s.ID, &s.CreatedAt, &s.UpdatedAt, &s.UserID, &s.PlanPriceID, &s.PlanID, &s.Status,
		&s.CurrentPeriodStart, &s.CurrentPeriodEnd, &s.CanceledAt,
		&s.Amount, &s.Currency, &s.CheckoutURL, &s.Plan.PlanName,
	}, planPriceDest(&s.Plan)...)
}

func scanSubscription(row rowScanner) (models.Subscription, error) {
	var s models.Subscription
	err := row.Scan(subscriptionDest(&s)...)
	return s, translateNotFound("subscriptions", err)
}

// The super user's lists: every customer's rows, with who they belong to.
const (
	subscriptionsWithUser = `subscriptions s JOIN plan_prices pp ON pp.id = s.plan_price_id JOIN plans p ON p.id = pp.plan_id JOIN users u ON u.id = s.user_id`
	purchasesWithUser     = `purchases b JOIN plan_prices pp ON pp.id = b.plan_price_id JOIN plans p ON p.id = pp.plan_id JOIN users u ON u.id = b.user_id`
)

var (
	subscriptionSortColumns = map[string]string{"created_at": "s.created_at", "amount": "s.amount", "current_period_end": "s.current_period_end"}
	purchaseSortColumns     = map[string]string{"created_at": "b.created_at", "amount": "b.amount", "paid_at": "b.paid_at"}
)

func customerFilters(alias string, p ListParams, status, mode string) *whereBuilder {
	w := newWhere(`TRUE`)
	if status != "" {
		w.add(alias+".status = $%d", status)
	}
	switch mode {
	case "test":
		w.conds = append(w.conds, "pp.is_sandbox")
	case "live":
		w.conds = append(w.conds, "NOT pp.is_sandbox")
	}
	w.search(p.Search, "u.email", "u.name", "p.name", "pp.name", "pp.code")
	return w
}

func scanSubscriptionWithUser(row rowScanner) (models.Subscription, error) {
	var s models.Subscription
	s.User = &models.Customer{}
	err := row.Scan(append(subscriptionDest(&s), &s.User.Name, &s.User.Email)...)
	return s, err
}

// ListSubscriptions returns one page of every customer's subscriptions.
func (r *BillingRepository) ListSubscriptions(ctx context.Context, p ListParams, status, mode string) ([]models.Subscription, error) {
	where, args, limit, offset := customerFilters("s", p, status, mode).page(p)
	query := fmt.Sprintf(`
		SELECT %s, u.name, u.email FROM %s
		WHERE %s ORDER BY %s LIMIT $%d OFFSET $%d`,
		subscriptionColumns, subscriptionsWithUser, where,
		resolveOrder(p.Sorted, subscriptionSortColumns, "s.created_at DESC"), limit, offset)
	rows, err := r.queryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	return collectRows(rows, scanSubscriptionWithUser)
}

// CountSubscriptions counts what ListSubscriptions pages through.
func (r *BillingRepository) CountSubscriptions(ctx context.Context, p ListParams, status, mode string) (int64, error) {
	return r.countRows(ctx, subscriptionsWithUser, customerFilters("s", p, status, mode))
}

// ExpireEnded marks active subscriptions whose period is over as expired and
// drops pending payments whose checkout can no longer be paid.
func (r *BillingRepository) ExpireEnded(ctx context.Context, userID *uuid.UUID) error {
	_, err := r.execContext(ctx, `
		UPDATE subscriptions s SET status = 'expired', checkout_url = NULL, updated_at = now()
		FROM plan_prices pp
		WHERE pp.id = s.plan_price_id
		  AND ($1::uuid IS NULL OR s.user_id = $1)
		  AND ((s.status = 'active' AND s.current_period_end <= now())
		    OR (s.status = 'pending' AND s.created_at <= now()
		        - CASE WHEN pp.provider = 'borderpay' THEN interval '25 hours' ELSE interval '65 minutes' END))`,
		userID,
	)
	if err != nil {
		return err
	}
	_, err = r.execContext(ctx, `
		UPDATE purchases b SET status = 'failed', checkout_url = NULL, updated_at = now()
		FROM plan_prices pp
		WHERE pp.id = b.plan_price_id
		  AND ($1::uuid IS NULL OR b.user_id = $1)
		  AND b.status = 'pending' AND b.created_at <= now()
		      - CASE WHEN pp.provider = 'borderpay' THEN interval '25 hours' ELSE interval '65 minutes' END`,
		userID,
	)
	return err
}

// HasPaidPlan reports whether the user holds a paid plan.
func (r *BillingRepository) HasPaidPlan(ctx context.Context, userID uuid.UUID) (bool, error) {
	var paid bool
	err := r.queryRowContext(ctx, `
		SELECT EXISTS (
			SELECT 1 FROM subscriptions
			WHERE user_id = $1 AND status = $2 AND current_period_end > now()
		) OR EXISTS (
			SELECT 1 FROM purchases WHERE user_id = $1 AND status = $3
		)`,
		userID, models.SubscriptionActive, models.PurchasePaid,
	).Scan(&paid)
	return paid, err
}

// LiveSubscription returns the user's pending or active subscription.
func (r *BillingRepository) LiveSubscription(ctx context.Context, userID uuid.UUID) (models.Subscription, error) {
	query := fmt.Sprintf(`
		SELECT %s FROM subscriptions s
		JOIN plan_prices pp ON pp.id = s.plan_price_id
		JOIN plans p ON p.id = pp.plan_id
		WHERE s.user_id = $1 AND s.status IN ('pending', 'active')`, subscriptionColumns)
	return scanSubscription(r.queryRowContext(ctx, query, userID))
}

// GetSubscription returns one subscription, whoever it belongs to.
func (r *BillingRepository) GetSubscription(ctx context.Context, id uuid.UUID) (models.Subscription, error) {
	query := fmt.Sprintf(`
		SELECT %s FROM subscriptions s
		JOIN plan_prices pp ON pp.id = s.plan_price_id
		JOIN plans p ON p.id = pp.plan_id
		WHERE s.id = $1`, subscriptionColumns)
	return scanSubscription(r.queryRowContext(ctx, query, id))
}

// InsertSubscription starts a pending subscription to price at amount.
func (r *BillingRepository) InsertSubscription(ctx context.Context, id, userID uuid.UUID, price models.PlanPrice, amount int64, orderID string) error {
	_, err := r.execContext(ctx, `
		INSERT INTO subscriptions (id, user_id, plan_price_id, status, current_period_start, current_period_end, amount, currency, provider_ref)
		VALUES ($1, $2, $3, 'pending', now(), now() + ('1 ' || $4::text)::interval, $5, $6, $7)`,
		id, userID, price.ID, *price.BillingInterval, amount, price.Currency, orderID,
	)
	if hasPgCode(err, pgUniqueViolation) {
		return apperr.New(apperr.KindConflict, "you already have a subscription")
	}
	return translateRole(err)
}

func translateRole(err error) error {
	if hasPgCode(err, pgForeignKeyViolation) {
		return apperr.New(apperr.KindForbidden, "only user accounts can subscribe or buy a plan")
	}
	return err
}

// ApplySubscription updates a subscription from a Lemon Squeezy webhook or sync.
func (r *BillingRepository) ApplySubscription(ctx context.Context, id uuid.UUID, providerID, status string, periodEnd time.Time, cancelled bool, providerUpdatedAt time.Time) (bool, error) {
	res, err := r.execContext(ctx, `
		UPDATE subscriptions SET
		    status = $3,
		    current_period_start = CASE WHEN status = 'pending' OR provider_subscription_id IS NULL THEN now() ELSE current_period_start END,
		    current_period_end = GREATEST($4,
		        (CASE WHEN status = 'pending' OR provider_subscription_id IS NULL THEN now() ELSE current_period_start END) + interval '1 second'),
		    canceled_at = CASE WHEN $5 THEN coalesce(canceled_at, now()) END,
		    provider_subscription_id = $2, provider_updated_at = $6, checkout_url = NULL, updated_at = now()
		WHERE id = $1
		  AND (status IN ('pending', 'active') OR (status = 'expired' AND (provider_subscription_id = $2 OR provider_subscription_id IS NULL)))
		  AND (provider_updated_at IS NULL OR provider_updated_at <= $6)
		  AND (status, current_period_end, canceled_at IS NOT NULL, provider_subscription_id, provider_updated_at)
		      IS DISTINCT FROM ($3, $4, $5, $2, $6)`,
		id, providerID, status, periodEnd, cancelled, providerUpdatedAt,
	)
	if hasPgCode(err, pgUniqueViolation) {
		return false, apperr.New(apperr.KindConflict, "the user already has another live subscription")
	}
	return affected(res, err)
}

// ApplyBorderPaySubscription settles a BorderPay subscription's payment.
func (r *BillingRepository) ApplyBorderPaySubscription(ctx context.Context, id uuid.UUID, periodEnd time.Time, from string) (bool, error) {
	if from != models.SubscriptionPending && from != models.SubscriptionExpired {
		return false, nil
	}
	res, err := r.execContext(ctx, `
		UPDATE subscriptions SET
		    status = 'active', current_period_start = now(), current_period_end = $2,
		    checkout_url = NULL, updated_at = now()
		WHERE id = $1 AND status = $3 AND (status = 'pending' OR current_period_start = created_at)`,
		id, periodEnd, from,
	)
	if hasPgCode(err, pgUniqueViolation) {
		return false, apperr.New(apperr.KindConflict, "the user already has another live subscription")
	}
	return affected(res, err)
}

// ExpirePendingSubscription lets go of a pending subscription whose payment can no longer be made.
func (r *BillingRepository) ExpirePendingSubscription(ctx context.Context, id uuid.UUID) (bool, error) {
	res, err := r.execContext(ctx, `
		UPDATE subscriptions SET status = 'expired', checkout_url = NULL, updated_at = now()
		WHERE id = $1 AND status = 'pending'`, id)
	return affected(res, err)
}

// LinkedSubscriptions returns every subscription tied to a Lemon Squeezy subscription id.
func (r *BillingRepository) LinkedSubscriptions(ctx context.Context) (map[string]models.Subscription, error) {
	query := fmt.Sprintf(`
		SELECT s.provider_subscription_id, %s
		FROM subscriptions s
		JOIN plan_prices pp ON pp.id = s.plan_price_id
		JOIN plans p ON p.id = pp.plan_id
		WHERE s.provider_subscription_id IS NOT NULL`, subscriptionColumns)
	rows, err := r.queryContext(ctx, query)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := map[string]models.Subscription{}
	for rows.Next() {
		var providerID string
		var s models.Subscription
		if err := rows.Scan(append([]any{&providerID}, subscriptionDest(&s)...)...); err != nil {
			return nil, err
		}
		out[providerID] = s
	}
	return out, rows.Err()
}

// ProviderSubscriptionID returns the Lemon Squeezy subscription of the user's latest subscription.
func (r *BillingRepository) ProviderSubscriptionID(ctx context.Context, userID uuid.UUID) (string, error) {
	var id string
	err := r.queryRowContext(ctx, `
		SELECT provider_subscription_id FROM subscriptions
		WHERE user_id = $1 AND provider_subscription_id IS NOT NULL
		ORDER BY created_at DESC LIMIT 1`, userID).Scan(&id)
	return id, translateNotFound("subscriptions", err)
}

const purchaseColumns = `
	b.id, b.created_at, b.updated_at, b.user_id, b.plan_price_id, pp.plan_id, b.status,
	b.amount, b.currency, b.paid_at, b.checkout_url, p.name, ` + planPriceColumns

func purchaseDest(b *models.Purchase) []any {
	return append([]any{
		&b.ID, &b.CreatedAt, &b.UpdatedAt, &b.UserID, &b.PlanPriceID, &b.PlanID, &b.Status,
		&b.Amount, &b.Currency, &b.PaidAt, &b.CheckoutURL, &b.Plan.PlanName,
	}, planPriceDest(&b.Plan)...)
}

func scanPurchase(row rowScanner) (models.Purchase, error) {
	var b models.Purchase
	err := row.Scan(purchaseDest(&b)...)
	return b, translateNotFound("purchases", err)
}

func scanPurchaseWithUser(row rowScanner) (models.Purchase, error) {
	var b models.Purchase
	b.User = &models.Customer{}
	err := row.Scan(append(purchaseDest(&b), &b.User.Name, &b.User.Email)...)
	return b, err
}

// ListAllPurchases returns one page of every customer's purchases.
func (r *BillingRepository) ListAllPurchases(ctx context.Context, p ListParams, status, mode string) ([]models.Purchase, error) {
	where, args, limit, offset := customerFilters("b", p, status, mode).page(p)
	query := fmt.Sprintf(`
		SELECT %s, u.name, u.email FROM %s
		WHERE %s ORDER BY %s LIMIT $%d OFFSET $%d`,
		purchaseColumns, purchasesWithUser, where,
		resolveOrder(p.Sorted, purchaseSortColumns, "b.created_at DESC"), limit, offset)
	rows, err := r.queryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	return collectRows(rows, scanPurchaseWithUser)
}

// CountAllPurchases counts what ListAllPurchases pages through.
func (r *BillingRepository) CountAllPurchases(ctx context.Context, p ListParams, status, mode string) (int64, error) {
	return r.countRows(ctx, purchasesWithUser, customerFilters("b", p, status, mode))
}

// ListPurchases returns a user's purchases, newest first.
func (r *BillingRepository) ListPurchases(ctx context.Context, userID uuid.UUID) ([]models.Purchase, error) {
	query := fmt.Sprintf(`
		SELECT %s FROM purchases b
		JOIN plan_prices pp ON pp.id = b.plan_price_id
		JOIN plans p ON p.id = pp.plan_id
		WHERE b.user_id = $1 ORDER BY b.created_at DESC`, purchaseColumns)
	rows, err := r.queryContext(ctx, query, userID)
	if err != nil {
		return nil, err
	}
	return collectRows(rows, scanPurchase)
}

// LivePurchase returns the user's pending or paid purchase of a plan price (or sibling price of the same plan).
func (r *BillingRepository) LivePurchase(ctx context.Context, userID, priceID uuid.UUID) (models.Purchase, error) {
	query := fmt.Sprintf(`
		SELECT %s FROM purchases b
		JOIN plan_prices pp ON pp.id = b.plan_price_id
		JOIN plans p ON p.id = pp.plan_id
		WHERE b.user_id = $1 AND b.plan_price_id = $2 AND b.status IN ('pending', 'paid')`, purchaseColumns)
	return scanPurchase(r.queryRowContext(ctx, query, userID, priceID))
}

// GetPurchase returns one purchase, whoever it belongs to.
func (r *BillingRepository) GetPurchase(ctx context.Context, id uuid.UUID) (models.Purchase, error) {
	query := fmt.Sprintf(`
		SELECT %s FROM purchases b
		JOIN plan_prices pp ON pp.id = b.plan_price_id
		JOIN plans p ON p.id = pp.plan_id
		WHERE b.id = $1`, purchaseColumns)
	return scanPurchase(r.queryRowContext(ctx, query, id))
}

// InsertPurchase starts a pending purchase of price at amount.
func (r *BillingRepository) InsertPurchase(ctx context.Context, id, userID uuid.UUID, price models.PlanPrice, amount int64, orderID string) error {
	_, err := r.execContext(ctx, `
		INSERT INTO purchases (id, user_id, plan_price_id, status, amount, currency, provider_ref)
		VALUES ($1, $2, $3, 'pending', $4, $5, $6)`,
		id, userID, price.ID, amount, price.Currency, orderID,
	)
	if hasPgCode(err, pgUniqueViolation) {
		return apperr.New(apperr.KindConflict, "you already bought this plan")
	}
	return translateRole(err)
}

// MovePurchase moves a purchase between statuses.
func (r *BillingRepository) MovePurchase(ctx context.Context, id uuid.UUID, from, to string, amount *int64) (bool, error) {
	res, err := r.execContext(ctx, `
		UPDATE purchases
		SET status = $3, checkout_url = NULL, updated_at = now(), amount = coalesce($4, amount),
		    paid_at = CASE WHEN $3 = 'paid' THEN now() ELSE paid_at END
		WHERE id = $1 AND status = $2`,
		id, from, to, amount,
	)
	return affected(res, err)
}

// SetAmount updates the settled amount for a subscription or purchase.
func (r *BillingRepository) SetAmount(ctx context.Context, table string, id uuid.UUID, amount int64) (bool, error) {
	res, err := r.execContext(ctx, fmt.Sprintf(`UPDATE %s SET amount = $2, updated_at = now() WHERE id = $1 AND amount <> $2`, table), id, amount)
	return affected(res, err)
}

// CustomerID returns the Lemon Squeezy customer a user is saved as.
func (r *BillingRepository) CustomerID(ctx context.Context, userID uuid.UUID) (string, error) {
	var id *string
	err := r.queryRowContext(ctx, `SELECT provider_customer_id FROM users WHERE id = $1`, userID).Scan(&id)
	if err == nil && id == nil {
		err = sql.ErrNoRows
	}
	if err != nil {
		return "", translateNotFound("customers", err)
	}
	return *id, nil
}

// SetCustomerID records the Lemon Squeezy customer a user is saved as.
func (r *BillingRepository) SetCustomerID(ctx context.Context, userID uuid.UUID, customerID string) error {
	_, err := r.execContext(ctx, `
		UPDATE users SET provider_customer_id = $2
		WHERE id = $1 AND provider_customer_id IS NULL`, userID, customerID)
	return err
}

// SetCheckout stores where the user pays for a pending subscription or purchase.
func (r *BillingRepository) SetCheckout(ctx context.Context, table string, id uuid.UUID, url string) error {
	_, err := r.execContext(ctx, fmt.Sprintf(`UPDATE %s SET checkout_url = $2, updated_at = now() WHERE id = $1`, table), id, url)
	return err
}

// DeletePending removes a pending subscription or purchase whose checkout failed.
func (r *BillingRepository) DeletePending(ctx context.Context, table string, id uuid.UUID) error {
	_, err := r.execContext(ctx, fmt.Sprintf(`DELETE FROM %s WHERE id = $1 AND status = 'pending'`, table), id)
	return err
}

const customersFrom = `authula.users a LEFT JOIN users m ON m.id = a.id`

func customerWhere(p ListParams) *whereBuilder {
	w := newWhere("TRUE")
	w.add("m.role IS DISTINCT FROM $%d", constant.RoleSuperUser)
	w.search(p.Search, "a.name", "a.email")
	return w
}

// ListCustomers answers one page of customer accounts for a super user.
func (r *BillingRepository) ListCustomers(ctx context.Context, p ListParams) ([]models.Account, error) {
	where, args, limit, offset := customerWhere(p).page(p)
	query := fmt.Sprintf(`
		SELECT a.id, a.name, a.email, coalesce(a.email_verified, false), a.created_at AT TIME ZONE 'UTC',
		       held.name, held.billing, held.interval, held.billing_interval,
		       GREATEST(
		            (SELECT max(updated_at) AT TIME ZONE 'UTC' FROM authula.sessions WHERE user_id = a.id),
		            (SELECT max(created_at) FROM activity_logs WHERE actor_id = a.id AND action = 'sign_in')) AS last_active_at
		FROM %s
		LEFT JOIN LATERAL (
		    SELECT p.name, pp.billing, pp.interval, pp.billing_interval FROM (
		        SELECT plan_price_id, current_period_start AS since, 0 AS rank FROM subscriptions
		        WHERE user_id = a.id AND status = '%s' AND current_period_end > now()
		        UNION ALL
		        SELECT plan_price_id, paid_at, 1 FROM purchases WHERE user_id = a.id AND status = '%s'
		    ) h
		    JOIN plan_prices pp ON pp.id = h.plan_price_id
		    JOIN plans p ON p.id = pp.plan_id
		    ORDER BY h.rank, h.since DESC LIMIT 1
		) held ON TRUE
		WHERE %s
		ORDER BY last_active_at DESC NULLS LAST, a.created_at DESC, a.id
		LIMIT $%d OFFSET $%d`,
		customersFrom, models.SubscriptionActive, models.PurchasePaid, where, limit, offset)
	rows, err := r.queryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	return collectRows(rows, func(row rowScanner) (models.Account, error) {
		var c models.Account
		var verified bool
		var plan, billing, priceInterval sql.NullString
		var interval *string
		err := row.Scan(&c.ID, &c.Name, &c.Email, &verified, &c.CreatedAt, &plan, &billing, &priceInterval, &interval, &c.LastActiveAt)
		if plan.Valid {
			c.Plan = &models.AccountPlan{Name: plan.String, Billing: billing.String, Interval: priceInterval.String, BillingInterval: interval}
		}
		c.Status = models.AccountUnverified
		if verified {
			c.Status = models.AccountActive
		}
		return c, err
	})
}

// CountCustomers counts what ListCustomers pages through.
func (r *BillingRepository) CountCustomers(ctx context.Context, p ListParams) (int64, error) {
	return r.countRows(ctx, customersFrom, customerWhere(p))
}

// Stats counts what a super user's overview shows.
func (r *BillingRepository) Stats(ctx context.Context) (models.Stats, error) {
	var s models.Stats
	err := r.queryRowContext(ctx, `
		SELECT u.total, u.recent, s.subscribed, p.total, p.on_offer
		FROM
			(SELECT count(*) AS total,
			        count(*) FILTER (WHERE a.created_at AT TIME ZONE 'UTC' >= now() - interval '30 days') AS recent
			 FROM authula.users a LEFT JOIN users m ON m.id = a.id
			 WHERE m.role IS DISTINCT FROM $1) u,
			(SELECT count(DISTINCT user_id) AS subscribed FROM subscriptions
			 WHERE status = $2 AND current_period_end > now()) s,
			(SELECT count(*) AS total, count(*) FILTER (WHERE is_active) AS on_offer
			 FROM plans WHERE deleted_at IS NULL) p`,
		constant.RoleSuperUser, models.SubscriptionActive,
	).Scan(&s.Users, &s.NewUsers30d, &s.SubscribedUsers, &s.Plans, &s.PlansOnOffer)
	if err != nil {
		return s, err
	}

	rows, err := r.queryContext(ctx, `
		SELECT currency, sum(amount)::bigint,
		       (coalesce(sum(amount) FILTER (WHERE current_period_start >= now() - interval '30 days'), 0))::bigint
		FROM subscriptions
		WHERE status IN ($1, $2) AND current_period_start > created_at
		GROUP BY currency
		ORDER BY sum(amount) DESC, currency`,
		models.SubscriptionActive, models.SubscriptionExpired,
	)
	if err != nil {
		return s, err
	}
	s.SubscriptionRevenue, err = collectRows(rows, func(row rowScanner) (models.Revenue, error) {
		var rev models.Revenue
		err := row.Scan(&rev.Currency, &rev.Total, &rev.Last30d)
		return rev, err
	})
	return s, err
}
