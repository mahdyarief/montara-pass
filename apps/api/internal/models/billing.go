package models

import (
	"time"

	"github.com/google/uuid"
)

// Billing, Cloud Edition only (see migrations/cloud). Amounts are integers in
// the currency's minor unit (cents for USD, rupiah for IDR), never floats.

// Plan kinds, as stored in plan_prices.billing.
const (
	PlanRecurring = "recurring"
	PlanOneTime   = "one_time"
)

// Plan price intervals, as stored in plan_prices.interval.
const (
	IntervalMonthly = "monthly"
	IntervalYearly  = "yearly"
	IntervalOneTime = "one_time"
)

// Payment providers, as stored in plan_prices.provider.
const (
	PlanLemonSqueezy = "lemonsqueezy"
	PlanBorderPay    = "borderpay"
	PlanSolanaUSDC   = "solana_usdc"
)

// Subscription statuses. Lemon Squeezy renews a subscription by itself;
// BorderPay charges one period at a time.
const (
	SubscriptionPending = "pending"
	SubscriptionActive  = "active"
	SubscriptionExpired = "expired"
)

// Purchase statuses.
const (
	PurchasePending  = "pending"
	PurchasePaid     = "paid"
	PurchaseFailed   = "failed"
	PurchaseRefunded = "refunded"
)

// Plan is a customer-facing tier (e.g. "Pro") holding its feature bullets and
// purchasable price options across providers and intervals.
type Plan struct {
	Base
	DeletedAt   *time.Time  `db:"deleted_at" json:"deleted_at,omitempty"`
	Code        string      `db:"code" json:"code"`
	Name        string      `db:"name" json:"name"`
	Description *string     `db:"description" json:"description"`
	Features    []string    `db:"-" json:"features"`
	IsActive    bool        `db:"is_active" json:"is_active"`
	SortOrder   int         `db:"sort_order" json:"sort_order"`
	Prices      []PlanPrice `db:"-" json:"prices"`
}

// PlanPrice is one purchasable price option belonging to a Plan, billed through
// one provider (BorderPay QRIS, Lemon Squeezy, or USDC Solana).
type PlanPrice struct {
	Base
	DeletedAt       *time.Time `db:"deleted_at" json:"deleted_at,omitempty"`
	PlanID          uuid.UUID  `db:"plan_id" json:"plan_id"`
	PlanName        string     `db:"-" json:"plan_name,omitempty"`
	Code            string     `db:"code" json:"code"`
	Name            string     `db:"name" json:"name"`
	Description     *string    `db:"description" json:"description"`
	Billing         string     `db:"billing" json:"billing"`
	Interval        string     `db:"interval" json:"interval"`
	BillingInterval *string    `db:"billing_interval" json:"billing_interval"`
	Amount          int64      `db:"amount" json:"amount"`
	// What it is marked down from; set by hand, above Amount, or nil.
	CompareAtAmount *int64 `db:"compare_at_amount" json:"compare_at_amount"`
	// Percentage discount (0-100) configured in admin-ui (e.g. for QRIS prices).
	DiscountPercent int    `db:"discount_percent" json:"discount_percent"`
	Currency        string `db:"currency" json:"currency"`
	// The provider a checkout of this price is opened at.
	Provider  string `db:"provider" json:"provider"`
	Active    bool   `db:"active" json:"active"`
	IsPopular bool   `db:"is_popular" json:"is_popular"`
	IsSandbox bool   `db:"is_sandbox" json:"is_sandbox"`
	// The Lemon Squeezy variant it is sold as; required for Lemon Squeezy checkout.
	VariantID *string `db:"variant_id" json:"variant_id"`
	// The public discount code filled in at its checkout, from the catalog
	// sync: the cents it takes off Amount, how many payments it takes them
	// off (nil: all of them), and when it ends (nil: never).
	DiscountCode     *string    `db:"discount_code" json:"-"`
	DiscountAmount   *int64     `db:"discount_amount" json:"discount_amount"`
	DiscountPayments *int       `db:"discount_payments" json:"discount_payments"`
	DiscountEndsAt   *time.Time `db:"discount_ends_at" json:"discount_ends_at"`
}

// Discount returns the discount code taken at now (empty for none) and what
// the price's first payment costs after applying a running Lemon Squeezy
// discount code or admin DiscountPercent.
func (p PlanPrice) Discount(now time.Time) (code string, amount int64) {
	if p.DiscountCode != nil && p.DiscountAmount != nil && (p.DiscountEndsAt == nil || now.Before(*p.DiscountEndsAt)) {
		return *p.DiscountCode, max(p.Amount-*p.DiscountAmount, 0)
	}
	if p.DiscountPercent > 0 && p.DiscountPercent <= 100 {
		off := p.Amount * int64(p.DiscountPercent) / 100
		return "", max(p.Amount-off, 0)
	}
	return "", p.Amount
}

// BillingShapeFromInterval maps a plan price interval onto the database billing
// pair (billing, billing_interval).
func BillingShapeFromInterval(interval string) (billing string, billingInterval *string) {
	switch interval {
	case IntervalMonthly:
		unit := "month"
		return PlanRecurring, &unit
	case IntervalYearly:
		unit := "year"
		return PlanRecurring, &unit
	default:
		return PlanOneTime, nil
	}
}

// Customer is who a subscription or purchase belongs to. Only the super
// user's lists carry it.
type Customer struct {
	Name  string `json:"name"`
	Email string `json:"email"`
}

type Subscription struct {
	Base
	UserID             uuid.UUID  `db:"user_id" json:"user_id"`
	PlanPriceID        uuid.UUID  `db:"plan_price_id" json:"plan_price_id"`
	PlanID             uuid.UUID  `db:"-" json:"plan_id"`
	Status             string     `db:"status" json:"status"`
	CurrentPeriodStart time.Time  `db:"current_period_start" json:"current_period_start"`
	CurrentPeriodEnd   time.Time  `db:"current_period_end" json:"current_period_end"`
	CanceledAt         *time.Time `db:"canceled_at" json:"canceled_at"`
	Amount             int64      `db:"amount" json:"amount"`
	Currency           string     `db:"currency" json:"currency"`
	// Only while pending: where the user finishes paying.
	CheckoutURL *string   `db:"checkout_url" json:"checkout_url"`
	Plan        PlanPrice `json:"plan"`
	User        *Customer `json:"user,omitempty"`
}

type Purchase struct {
	Base
	UserID      uuid.UUID  `db:"user_id" json:"user_id"`
	PlanPriceID uuid.UUID  `db:"plan_price_id" json:"plan_price_id"`
	PlanID      uuid.UUID  `db:"-" json:"plan_id"`
	Status      string     `db:"status" json:"status"`
	Amount      int64      `db:"amount" json:"amount"`
	Currency    string     `db:"currency" json:"currency"`
	PaidAt      *time.Time `db:"paid_at" json:"paid_at"`
	CheckoutURL *string    `db:"checkout_url" json:"checkout_url"`
	Plan        PlanPrice  `json:"plan"`
	User        *Customer  `json:"user,omitempty"`
}

// Stats is a super user's overview: customer accounts (super users left
// out), the ones made in the last 30 days, the customers in a paid
// subscription period, and the plans.
type Stats struct {
	Users           int64 `json:"users"`
	NewUsers30d     int64 `json:"new_users_30d"`
	SubscribedUsers int64 `json:"subscribed_users"`
	Plans           int64 `json:"plans"`
	PlansOnOffer    int64 `json:"plans_on_offer"`
	// One row per currency a subscription was paid in, largest first.
	SubscriptionRevenue []Revenue `json:"subscription_revenue"`
}

// Revenue is what subscriptions paid in one currency, in its minor unit: in
// all, and in the last 30 days by payment date. A refunded period is left out.
type Revenue struct {
	Currency string `json:"currency"`
	Total    int64  `json:"total"`
	Last30d  int64  `json:"last_30d"`
}
