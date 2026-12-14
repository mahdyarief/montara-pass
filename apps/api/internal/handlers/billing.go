package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"html"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/gofiber/fiber/v3"
	"github.com/google/uuid"

	"montara-pass/api/internal/app"
	"montara-pass/api/internal/dtos"
	"montara-pass/api/internal/lib"
	"montara-pass/api/internal/lib/apperr"
	"montara-pass/api/internal/lib/borderpay"
	"montara-pass/api/internal/lib/constant"
	"montara-pass/api/internal/lib/lemonsqueezy"
	"montara-pass/api/internal/models"
	"montara-pass/api/internal/repositories"
)

// Billing, Cloud Edition only. Every subscription and purchase starts as a
// checkout for one PlanPrice; its order id is a prefix and the row's id, handed
// back in every webhook about it.
const (
	orderSubscription = "sub"
	orderPurchase     = "buy"
)

var (
	errPaymentsOff = apperr.New(apperr.KindServiceUnavailable, "payments are not available on this server")
	errIDROff      = apperr.New(apperr.KindServiceUnavailable, "IDR payments are not available on this server")
	errSolanaSoon  = apperr.New(apperr.KindBadRequest, "USDC Solana payments are coming soon")
	errCheckout    = apperr.New(apperr.KindBadGateway, "the payment could not be started, try again")
	errOnlyUsers   = apperr.New(apperr.KindForbidden, "only user accounts can subscribe or buy a plan")
	errPortal      = apperr.New(apperr.KindBadGateway, "the subscription could not be opened, try again")
	errCatalog     = apperr.New(apperr.KindBadGateway, "the Lemon Squeezy catalog could not be read, try again")
	errSyncSubs    = apperr.New(apperr.KindBadGateway, "the Lemon Squeezy subscriptions could not be read, try again")
)

type billingHandler struct {
	app *app.Application
}

func (h *billingHandler) repo() *repositories.BillingRepository {
	return &h.app.Repositories.Billing
}

// ListPlans answers the active plans and their active live prices for all visitors.
func (h *billingHandler) ListPlans(c fiber.Ctx) error {
	plans, err := h.repo().ListPlansWithPrices(c.Context(), false)
	if err != nil {
		return err
	}
	return dtos.OK(c, plans)
}

// ListAllPlans answers every non-deleted plan with all its prices (retired and
// sandbox included), for a super user.
func (h *billingHandler) ListAllPlans(c fiber.Ctx) error {
	plans, err := h.repo().ListPlansWithPrices(c.Context(), true)
	if err != nil {
		return err
	}
	return dtos.OK(c, plans)
}

// CreatePlan creates a customer-facing plan tier (super user only).
func (h *billingHandler) CreatePlan(c fiber.Ctx) error {
	var body dtos.PlanCreateBody
	if err := lib.ValidateRequestBody(c, &body); err != nil {
		return err
	}
	isActive := true
	if body.IsActive != nil {
		isActive = *body.IsActive
	}
	sortOrder := 0
	if body.SortOrder != nil {
		sortOrder = *body.SortOrder
	}
	plan, err := h.repo().CreatePlan(c.Context(), models.Plan{
		Code:        strings.TrimSpace(body.Code),
		Name:        strings.TrimSpace(body.Name),
		Description: trimOptionalPtr(body.Description),
		Features:    body.Features,
		IsActive:    isActive,
		SortOrder:   sortOrder,
	})
	if err != nil {
		return err
	}
	return dtos.Created(c, plan, "plan created")
}

// UpdatePlan updates an existing plan tier (super user only).
func (h *billingHandler) UpdatePlan(c fiber.Ctx) error {
	id, err := pathID(c, "plan")
	if err != nil {
		return err
	}
	var body dtos.PlanUpdateBody
	if err := lib.ValidateRequestBody(c, &body); err != nil {
		return err
	}
	current, err := h.repo().GetPlan(c.Context(), id)
	if err != nil {
		return err
	}
	if body.Code != nil && strings.TrimSpace(*body.Code) != "" {
		current.Code = strings.TrimSpace(*body.Code)
	}
	if body.Name != nil && strings.TrimSpace(*body.Name) != "" {
		current.Name = strings.TrimSpace(*body.Name)
	}
	if body.Description != nil {
		current.Description = trimOptionalPtr(body.Description)
	}
	if body.Features != nil {
		current.Features = body.Features
	}
	if body.IsActive != nil {
		current.IsActive = *body.IsActive
	}
	if body.SortOrder != nil {
		current.SortOrder = *body.SortOrder
	}
	updated, err := h.repo().UpdatePlan(c.Context(), id, current)
	if err != nil {
		return err
	}
	return dtos.OK(c, updated)
}

// DeletePlan soft-deletes a plan and its prices (super user only).
func (h *billingHandler) DeletePlan(c fiber.Ctx) error {
	id, err := pathID(c, "plan")
	if err != nil {
		return err
	}
	if err := h.repo().SoftDeletePlan(c.Context(), id); err != nil {
		return err
	}
	return dtos.Message(c, fiber.StatusOK, "plan deleted")
}

// ListPlanPrices lists all non-deleted plan prices (super user only).
func (h *billingHandler) ListPlanPrices(c fiber.Ctx) error {
	prices, err := h.repo().ListPlanPrices(c.Context())
	if err != nil {
		return err
	}
	return dtos.OK(c, prices)
}

// CreatePlanPrice adds a purchasable price option to a plan (super user only).
func (h *billingHandler) CreatePlanPrice(c fiber.Ctx) error {
	var body dtos.PlanPriceCreateBody
	if err := lib.ValidateRequestBody(c, &body); err != nil {
		return err
	}
	if body.CompareAtAmount != nil && *body.CompareAtAmount <= body.Amount {
		return apperr.New(apperr.KindBadRequest, "compare_at_amount must be greater than amount")
	}
	active := true
	if body.Active != nil {
		active = *body.Active
	}
	isPopular := false
	if body.IsPopular != nil {
		isPopular = *body.IsPopular
	}
	isSandbox := false
	if body.IsSandbox != nil {
		isSandbox = *body.IsSandbox
	}
	discountPct := 0
	if body.DiscountPercent != nil {
		discountPct = *body.DiscountPercent
	}

	created, err := h.repo().CreatePlanPrice(c.Context(), models.PlanPrice{
		PlanID:          body.PlanID,
		Code:            strings.TrimSpace(body.Code),
		Name:            strings.TrimSpace(body.Name),
		Description:     trimOptionalPtr(body.Description),
		Interval:        body.Interval,
		Amount:          body.Amount,
		CompareAtAmount: body.CompareAtAmount,
		DiscountPercent: discountPct,
		Currency:        strings.ToUpper(strings.TrimSpace(body.Currency)),
		Provider:        body.Provider,
		Active:          active,
		IsPopular:       isPopular,
		IsSandbox:       isSandbox,
		VariantID:       trimOptionalPtr(body.VariantID),
	})
	if err != nil {
		return err
	}
	return dtos.Created(c, created, "plan price created")
}

// UpdatePlanPrice updates an existing plan price (super user only).
func (h *billingHandler) UpdatePlanPrice(c fiber.Ctx) error {
	id, err := pathID(c, "plan price")
	if err != nil {
		return err
	}
	var body dtos.PlanPriceUpdateBody
	if err := lib.ValidateRequestBody(c, &body); err != nil {
		return err
	}
	current, err := h.repo().GetPlanPrice(c.Context(), id)
	if err != nil {
		return err
	}
	if body.PlanID != nil {
		current.PlanID = *body.PlanID
	}
	if body.Code != nil && strings.TrimSpace(*body.Code) != "" {
		current.Code = strings.TrimSpace(*body.Code)
	}
	if body.Name != nil && strings.TrimSpace(*body.Name) != "" {
		current.Name = strings.TrimSpace(*body.Name)
	}
	if body.Description != nil {
		current.Description = trimOptionalPtr(body.Description)
	}
	if body.Interval != nil {
		current.Interval = *body.Interval
	}
	if body.Provider != nil {
		current.Provider = *body.Provider
	}
	if body.Amount != nil {
		current.Amount = *body.Amount
	}
	if body.CompareAtAmount != nil {
		current.CompareAtAmount = body.CompareAtAmount
	}
	if body.DiscountPercent != nil {
		current.DiscountPercent = *body.DiscountPercent
	}
	if body.Currency != nil {
		current.Currency = strings.ToUpper(strings.TrimSpace(*body.Currency))
	}
	if body.VariantID != nil {
		current.VariantID = trimOptionalPtr(body.VariantID)
	}
	if body.Active != nil {
		current.Active = *body.Active
	}
	if body.IsPopular != nil {
		current.IsPopular = *body.IsPopular
	}
	if body.IsSandbox != nil {
		current.IsSandbox = *body.IsSandbox
	}
	if current.CompareAtAmount != nil && *current.CompareAtAmount <= current.Amount {
		return apperr.New(apperr.KindBadRequest, "compare_at_amount must be greater than amount")
	}
	updated, err := h.repo().UpdatePlanPrice(c.Context(), id, current)
	if err != nil {
		return err
	}
	return dtos.OK(c, updated)
}

// DeletePlanPrice soft-deletes a plan price (super user only).
func (h *billingHandler) DeletePlanPrice(c fiber.Ctx) error {
	id, err := pathID(c, "plan price")
	if err != nil {
		return err
	}
	if err := h.repo().SoftDeletePlanPrice(c.Context(), id); err != nil {
		return err
	}
	return dtos.Message(c, fiber.StatusOK, "plan price deleted")
}

func trimOptionalPtr(s *string) *string {
	if s == nil {
		return nil
	}
	trimmed := strings.TrimSpace(*s)
	if trimmed == "" {
		return nil
	}
	return &trimmed
}

// Stats answers the counts of a super user's overview.
func (h *billingHandler) Stats(c fiber.Ctx) error {
	stats, err := h.repo().Stats(c.Context())
	if err != nil {
		return err
	}
	return dtos.OK(c, stats)
}

// ListCustomers answers one page of the customer accounts, for a super user.
func (h *billingHandler) ListCustomers(c fiber.Ctx) error {
	var q dtos.CustomerListQuery
	if err := lib.ValidateRequestQuery(c, &q); err != nil {
		return err
	}
	q.Clamp()

	p := repositories.ListParams{Offset: q.Offset, Limit: q.Limit, Search: q.Search}
	customers, err := h.repo().ListCustomers(c.Context(), p)
	if err != nil {
		return err
	}
	total, err := h.repo().CountCustomers(c.Context(), p)
	if err != nil {
		return err
	}
	return dtos.List(c, customers, dtos.ListMeta(int(total), q.Offset, q.Limit))
}

// SyncPlans reads the Lemon Squeezy catalog now and answers every plan.
func (h *billingHandler) SyncPlans(c fiber.Ctx) error {
	if h.app.Payments == nil {
		return errPaymentsOff
	}
	if err := SyncCatalog(c.Context(), h.app); err != nil {
		h.app.Logger.Error("sync lemon squeezy catalog", "error", err)
		return errCatalog
	}
	return h.ListAllPlans(c)
}

// SyncCatalog syncs the Lemon Squeezy store's variants into plan_prices while
// leaving BorderPay and USDC Solana prices untouched.
func SyncCatalog(ctx context.Context, app *app.Application) error {
	variants, err := app.Payments.Catalog(ctx)
	if err != nil {
		return err
	}

	now := time.Now()
	discounts, err := app.Payments.Discounts(ctx, func(d lemonsqueezy.Discount) bool {
		return strings.Contains(strings.ToLower(d.Name), publicDiscount) && d.Live(now)
	})
	if err != nil {
		return err
	}

	prices := make([]models.PlanPrice, 0, len(variants))
	for _, v := range variants {
		price, reason := planPriceFromVariant(v, app.Payments.Currency)
		if reason != "" {
			app.Logger.Warn("lemon squeezy variant not sold", "variant", v.ID, "product", v.ProductName, "reason", reason)
			continue
		}
		applyDiscount(&price, discounts)
		prices = append(prices, price)
	}

	changedKind, err := app.Repositories.Billing.SyncPlanPrices(ctx, prices)
	if err != nil {
		return err
	}
	for _, code := range changedKind {
		app.Logger.Warn("lemon squeezy variant changed kind: its price is off sale, sell the new kind as a new variant", "price", code)
	}
	app.Logger.Info("lemon squeezy catalog synced", "prices", len(prices)-len(changedKind))
	return nil
}

const publicDiscount = "[public]"

// applyDiscount gives price the public discount that takes the most off its first payment.
func applyDiscount(price *models.PlanPrice, discounts []lemonsqueezy.Discount) {
	for _, d := range discounts {
		if d.Variants != nil && !slices.Contains(d.Variants, *price.VariantID) {
			continue
		}
		off := d.Amount
		if d.AmountType == "percent" {
			off = price.Amount * d.Amount / 100
		}
		off = min(off, price.Amount)
		if off <= 0 || (price.DiscountAmount != nil && off <= *price.DiscountAmount) {
			continue
		}
		code := d.Code
		price.DiscountCode, price.DiscountAmount, price.DiscountEndsAt = &code, &off, d.ExpiresAt
		price.DiscountPayments = discountPayments(*price, d)
	}
}

func discountPayments(price models.PlanPrice, d lemonsqueezy.Discount) *int {
	if price.Billing != models.PlanRecurring {
		return nil
	}
	var n int
	switch d.Duration {
	case "once":
		n = 1
	case "repeating":
		months := 1
		if price.BillingInterval != nil && *price.BillingInterval == "year" {
			months = 12
		}
		n = (max(d.DurationInMonths, 1) + months - 1) / months
	default:
		return nil
	}
	return &n
}

const (
	maxPlanName = 100
	maxPlanDesc = 2000
)

var (
	htmlTag      = regexp.MustCompile(`<[^>]*>`)
	sandboxTail  = regexp.MustCompile(`(?i)\s+-\s+sandbox$`)
	brandLeading = regexp.MustCompile(`(?i)^montara pass\s+`)
)

func normalizedProductName(productName string) string {
	s := strings.TrimSpace(productName)
	s = brandLeading.ReplaceAllString(s, "")
	s = sandboxTail.ReplaceAllString(s, "")
	s = strings.TrimSpace(s)
	if s == "" {
		return "Pro"
	}
	return truncate(s, maxPlanName)
}

// planPriceFromVariant converts a Lemon Squeezy variant into a PlanPrice.
func planPriceFromVariant(v lemonsqueezy.Variant, currency string) (models.PlanPrice, string) {
	price := v.Price
	switch {
	case price == nil:
		return models.PlanPrice{}, "it has no price"
	case price.Scheme != "standard" || price.UnitPrice == nil:
		return models.PlanPrice{}, "its price is not a standard one"
	}

	id := v.ID
	pp := models.PlanPrice{
		PlanName:  normalizedProductName(v.ProductName),
		Code:      "ls-" + v.ID,
		Name:      v.ProductName,
		Amount:    *price.UnitPrice,
		Currency:  currency,
		Provider:  models.PlanLemonSqueezy,
		Active:    v.Published,
		IsSandbox: sandboxTail.MatchString(v.ProductName) || sandboxTail.MatchString(v.Name),
		VariantID: &id,
	}
	if v.Name != "" && !strings.EqualFold(v.Name, "Default") {
		pp.Name += " " + v.Name
	}
	pp.Name = truncate(strings.TrimSpace(pp.Name), maxPlanName)
	if pp.Name == "" {
		return models.PlanPrice{}, "it has no name"
	}
	if sandboxTail.MatchString(pp.Name) {
		pp.IsSandbox = true
	}
	if text := truncate(htmlText(v.Description), maxPlanDesc); text != "" {
		pp.Description = &text
	}

	switch price.Category {
	case "one_time":
		pp.Billing = models.PlanOneTime
		pp.Interval = models.IntervalOneTime
	case "subscription":
		unit := ""
		if price.RenewalIntervalUnit != nil {
			unit = *price.RenewalIntervalUnit
		}
		if (unit != "month" && unit != "year") || price.RenewalIntervalQuantity == nil || *price.RenewalIntervalQuantity != 1 {
			return models.PlanPrice{}, "it renews other than every month or year"
		}
		pp.Billing = models.PlanRecurring
		pp.BillingInterval = &unit
		if unit == "year" {
			pp.Interval = models.IntervalYearly
		} else {
			pp.Interval = models.IntervalMonthly
		}
	default:
		return models.PlanPrice{}, "it is " + price.Category + ", not one_time or subscription"
	}
	return pp, ""
}

func htmlText(s string) string {
	return strings.Join(strings.Fields(html.UnescapeString(htmlTag.ReplaceAllString(s, " "))), " ")
}

func truncate(s string, n int) string {
	if r := []rune(s); len(r) > n {
		return strings.TrimSpace(string(r[:n]))
	}
	return s
}

// EnsureCustomer saves the user as a Lemon Squeezy customer unless they already are one.
func EnsureCustomer(ctx context.Context, app *app.Application, user models.User) error {
	repo := &app.Repositories.Billing
	if _, err := repo.CustomerID(ctx, user.ID); !errors.Is(err, apperr.ErrNotFound) {
		return err
	}
	name := user.Name
	if name == "" {
		name = user.Email
	}
	id, err := app.Payments.Customer(ctx, name, user.Email)
	if err != nil {
		return err
	}
	return repo.SetCustomerID(ctx, user.ID, id)
}

func billingListParams(c fiber.Ctx) (repositories.ListParams, dtos.BillingListQuery, error) {
	var q dtos.BillingListQuery
	if err := lib.ValidateRequestQuery(c, &q); err != nil {
		return repositories.ListParams{}, q, err
	}
	q.Clamp()
	return repositories.ListParams{Offset: q.Offset, Limit: q.Limit, Search: q.Search, Sorted: q.Sorted}, q, nil
}

// ListSubscriptions answers every customer's subscriptions, for a super user.
func (h *billingHandler) ListSubscriptions(c fiber.Ctx) error {
	p, q, err := billingListParams(c)
	if err != nil {
		return err
	}
	if err := h.repo().ExpireEnded(c.Context(), nil); err != nil {
		return err
	}

	subscriptions, err := h.repo().ListSubscriptions(c.Context(), p, q.Status, q.Mode)
	if err != nil {
		return err
	}
	total, err := h.repo().CountSubscriptions(c.Context(), p, q.Status, q.Mode)
	if err != nil {
		return err
	}
	return dtos.List(c, subscriptions, dtos.ListMeta(int(total), q.Offset, q.Limit))
}

// SyncSubscriptions syncs linked Lemon Squeezy subscriptions.
func (h *billingHandler) SyncSubscriptions(c fiber.Ctx) error {
	if h.app.Payments == nil {
		return errPaymentsOff
	}
	remote, err := h.app.Payments.Subscriptions(c.Context())
	if err != nil {
		h.app.Logger.Error("sync lemon squeezy subscriptions", "error", err)
		return errSyncSubs
	}
	local, err := h.repo().LinkedSubscriptions(c.Context())
	if err != nil {
		return err
	}

	updated := 0
	for _, r := range remote {
		s, ok := local[r.ID]
		if !ok {
			continue
		}
		if !sameVariant(s.Plan, r.Attributes) {
			h.app.Logger.Warn("lemon squeezy subscription on another variant", "subscription", r.ID)
			continue
		}
		changed, err := h.repo().ApplySubscription(c.Context(), s.ID, r.ID, subscriptionStatus(r.Attributes), r.Attributes.PeriodEnd(), r.Attributes.Cancelled, r.Attributes.UpdatedAt)
		if errors.Is(err, apperr.New(apperr.KindConflict, "")) {
			h.app.Logger.Warn("lemon squeezy subscription not applied", "subscription", r.ID, "error", err)
			continue
		}
		if err != nil {
			return err
		}
		if changed {
			updated++
		}
	}
	return dtos.OK(c, fiber.Map{"updated": updated})
}

func subscriptionStatus(a lemonsqueezy.Attributes) string {
	if a.Live() {
		return models.SubscriptionActive
	}
	return models.SubscriptionExpired
}

// ListPurchases answers every customer's purchases, for a super user.
func (h *billingHandler) ListPurchases(c fiber.Ctx) error {
	p, q, err := billingListParams(c)
	if err != nil {
		return err
	}

	if err := h.repo().ExpireEnded(c.Context(), nil); err != nil {
		return err
	}

	purchases, err := h.repo().ListAllPurchases(c.Context(), p, q.Status, q.Mode)
	if err != nil {
		return err
	}
	total, err := h.repo().CountAllPurchases(c.Context(), p, q.Status, q.Mode)
	if err != nil {
		return err
	}
	return dtos.List(c, purchases, dtos.ListMeta(int(total), q.Offset, q.Limit))
}

// Overview answers the signed-in user's live subscription and purchases.
func (h *billingHandler) Overview(c fiber.Ctx) error {
	uid, err := currentUser(c)
	if err != nil {
		return err
	}

	if err := h.repo().ExpireEnded(c.Context(), &uid); err != nil {
		return err
	}
	var subscription *models.Subscription
	s, err := h.repo().LiveSubscription(c.Context(), uid)
	switch {
	case err == nil:
		subscription = &s
	case !errors.Is(err, apperr.ErrNotFound):
		return err
	}

	purchases, err := h.repo().ListPurchases(c.Context(), uid)
	if err != nil {
		return err
	}
	return dtos.OK(c, fiber.Map{"subscription": subscription, "purchases": purchases})
}

func (h *billingHandler) customer(c fiber.Ctx, kind string) (models.User, models.PlanPrice, error) {
	uid, err := currentUser(c)
	if err != nil {
		return models.User{}, models.PlanPrice{}, err
	}
	var body dtos.CheckoutBody
	if err := lib.ValidateRequestBody(c, &body); err != nil {
		return models.User{}, models.PlanPrice{}, err
	}

	user, err := h.app.Repositories.User.Get(c.Context(), uid)
	if err != nil {
		return models.User{}, models.PlanPrice{}, err
	}
	if user.Role != constant.RoleUser {
		return models.User{}, models.PlanPrice{}, errOnlyUsers
	}

	price, parentActive, err := h.repo().GetPlanPriceWithPlan(c.Context(), body.TargetID())
	if errors.Is(err, apperr.ErrNotFound) || (err == nil && (!parentActive || !price.Active || price.Billing != kind)) {
		return models.User{}, models.PlanPrice{}, apperr.New(apperr.KindNotFound, "no such plan on offer")
	}
	if err != nil {
		return models.User{}, models.PlanPrice{}, err
	}

	switch price.Provider {
	case models.PlanBorderPay:
		if h.app.BorderPay == nil {
			return models.User{}, models.PlanPrice{}, errIDROff
		}
	case models.PlanSolanaUSDC:
		return models.User{}, models.PlanPrice{}, errSolanaSoon
	default:
		if h.app.Payments == nil {
			return models.User{}, models.PlanPrice{}, errPaymentsOff
		}
		if price.VariantID == nil {
			return models.User{}, models.PlanPrice{}, apperr.New(apperr.KindConflict, "this plan is not sold through Lemon Squeezy")
		}
		if price.Currency != h.app.Payments.Currency {
			return models.User{}, models.PlanPrice{}, apperr.New(apperr.KindConflict, "this plan is priced in %s; payments are taken in %s", price.Currency, h.app.Payments.Currency)
		}
	}
	return user, price, nil
}

func startCheckout[T any](
	h *billingHandler, c fiber.Ctx, user models.User, price models.PlanPrice, order, table string,
	insert func(context.Context, uuid.UUID, uuid.UUID, models.PlanPrice, int64, string) error,
	get func(context.Context, uuid.UUID) (T, error),
	message string,
) error {
	id, err := uuid.NewV7()
	if err != nil {
		return err
	}
	orderID := order + "-" + id.String()
	discount, amount := price.Discount(time.Now())
	if err := insert(c.Context(), id, user.ID, price, amount, orderID); err != nil {
		return err
	}

	url, settled, err := h.planCheckout(c.Context(), user, price, orderID, discount, amount)
	if err != nil {
		h.app.Logger.Error("checkout failed", "order_id", orderID, "provider", price.Provider, "error", err)
		if derr := h.repo().DeletePending(c.Context(), table, id); derr != nil {
			h.app.Logger.Error("drop order without checkout", "order_id", orderID, "error", derr)
		}
		return errCheckout
	}
	if settled != amount {
		if _, aerr := h.repo().SetAmount(c.Context(), table, id, settled); aerr != nil {
			return aerr
		}
	}
	if err := h.repo().SetCheckout(c.Context(), table, id, url); err != nil {
		return err
	}

	row, err := get(c.Context(), id)
	if err != nil {
		return err
	}
	return dtos.Created(c, row, message)
}

func (h *billingHandler) planCheckout(ctx context.Context, user models.User, price models.PlanPrice, orderID, discount string, amount int64) (url string, settled int64, err error) {
	settled = amount
	if price.Provider == models.PlanBorderPay {
		pay, err := h.app.BorderPay.Create(ctx, borderpay.CreatePayment{
			Amount:      amount,
			Method:      borderpay.MethodQRIS,
			ReferenceID: orderID,
			ReturnURL:   h.app.Config.Billing.BorderPayReturnURL,
		})
		if err != nil {
			return "", amount, err
		}
		return pay.PayURL, amount, nil
	}

	if err := EnsureCustomer(ctx, h.app, user); err != nil {
		h.app.Logger.Error("save lemon squeezy customer", "user", user.ID, "error", err)
		return "", amount, errCheckout
	}
	checkout := lemonsqueezy.Checkout{
		VariantID:    *price.VariantID,
		Email:        user.Email,
		Name:         user.Name,
		OrderID:      orderID,
		RedirectURL:  h.app.Config.Auth.BaseURL + "/billing?checkout=done",
		DiscountCode: discount,
	}
	url, err = h.app.Payments.Checkout(ctx, checkout)
	if discount != "" && lemonsqueezy.RefusedDiscount(err) {
		h.app.Logger.Warn("lemon squeezy checkout with a discount failed, trying without it", "order_id", orderID, "code", discount, "error", err)
		checkout.DiscountCode = ""
		url, err = h.app.Payments.Checkout(ctx, checkout)
		if err == nil {
			settled = price.Amount
		}
	}
	return url, settled, err
}

// Subscribe starts a subscription to a recurring plan price.
func (h *billingHandler) Subscribe(c fiber.Ctx) error {
	user, price, err := h.customer(c, models.PlanRecurring)
	if err != nil {
		return err
	}

	if err := h.repo().ExpireEnded(c.Context(), &user.ID); err != nil {
		return err
	}
	live, err := h.repo().LiveSubscription(c.Context(), user.ID)
	switch {
	case err == nil && live.Status == models.SubscriptionPending && live.PlanPriceID == price.ID && live.CheckoutURL != nil:
		return dtos.OK(c, live)
	case err == nil && live.Status == models.SubscriptionPending:
		return apperr.New(apperr.KindConflict, "another payment is pending: finish it, or wait for it to expire")
	case err == nil:
		return apperr.New(apperr.KindConflict, "you already have a subscription until %s", live.CurrentPeriodEnd.Format("2 January 2006"))
	case !errors.Is(err, apperr.ErrNotFound):
		return err
	}

	return startCheckout(h, c, user, price, orderSubscription, "subscriptions",
		h.repo().InsertSubscription, h.repo().GetSubscription, "subscription started: complete the payment")
}

// Buy starts the purchase of a one-time plan price.
func (h *billingHandler) Buy(c fiber.Ctx) error {
	user, price, err := h.customer(c, models.PlanOneTime)
	if err != nil {
		return err
	}

	if err := h.repo().ExpireEnded(c.Context(), &user.ID); err != nil {
		return err
	}
	live, err := h.repo().LivePurchase(c.Context(), user.ID, price.ID)
	switch {
	case err == nil && live.Status == models.PurchasePending && live.CheckoutURL != nil:
		return dtos.OK(c, live)
	case err == nil:
		return apperr.New(apperr.KindConflict, "you already bought this plan")
	case !errors.Is(err, apperr.ErrNotFound):
		return err
	}

	return startCheckout(h, c, user, price, orderPurchase, "purchases",
		h.repo().InsertPurchase, h.repo().GetPurchase, "purchase started: complete the payment")
}

// Portal answers a freshly signed link to the Lemon Squeezy customer portal.
func (h *billingHandler) Portal(c fiber.Ctx) error {
	if h.app.Payments == nil {
		return errPaymentsOff
	}
	uid, err := currentUser(c)
	if err != nil {
		return err
	}

	providerID, err := h.repo().ProviderSubscriptionID(c.Context(), uid)
	if errors.Is(err, apperr.ErrNotFound) {
		return apperr.New(apperr.KindNotFound, "you have no subscription to manage")
	}
	if err != nil {
		return err
	}
	url, err := h.app.Payments.PortalURL(c.Context(), providerID)
	if err != nil {
		h.app.Logger.Error("lemon squeezy customer portal failed", "subscription", providerID, "error", err)
		return errPortal
	}
	return dtos.OK(c, fiber.Map{"url": url})
}

const (
	orderPaid       = "paid"
	orderFailed     = "failed"
	orderFraudulent = "fraudulent"
)

// LemonSqueezyWebhook handles Lemon Squeezy webhooks.
func (h *billingHandler) LemonSqueezyWebhook(c fiber.Ctx) error {
	if h.app.Payments == nil {
		return errPaymentsOff
	}
	if !h.app.Payments.Verify(c.Body(), c.Get("X-Signature")) {
		return apperr.New(apperr.KindForbidden, "invalid signature")
	}
	var e lemonsqueezy.Event
	if err := json.Unmarshal(c.Body(), &e); err != nil {
		return apperr.New(apperr.KindBadRequest, "invalid JSON body")
	}

	event, orderID, a := e.Meta.EventName, e.Meta.CustomData.OrderID, e.Data.Attributes
	kind, rawID, _ := strings.Cut(orderID, "-")
	id, err := uuid.Parse(rawID)
	if err != nil {
		h.app.Logger.Info("lemon squeezy webhook ignored: not a billing order", "event", event, "order_id", orderID)
		return dtos.Message(c, fiber.StatusOK, "webhook ignored")
	}

	var changed bool
	switch {
	case kind == orderSubscription && (event == "subscription_created" || event == "subscription_updated"):
		s, err := h.repo().GetSubscription(c.Context(), id)
		if err != nil {
			return err
		}
		if !sameVariant(s.Plan, a) {
			return apperr.New(apperr.KindBadRequest, "variant does not match the order")
		}
		changed, err = h.repo().ApplySubscription(c.Context(), id, e.Data.ID, subscriptionStatus(a), a.PeriodEnd(), a.Cancelled, a.UpdatedAt)
		if errors.Is(err, apperr.New(apperr.KindConflict, "")) {
			h.app.Logger.Warn("lemon squeezy subscription not applied", "order_id", orderID, "subscription", e.Data.ID, "error", err)
			break
		}
		if err != nil {
			return err
		}

	case kind == orderSubscription && event == "order_created" && a.Status == orderPaid && a.Paid() != nil:
		s, err := h.repo().GetSubscription(c.Context(), id)
		if err != nil {
			return err
		}
		if !sameVariant(s.Plan, a) {
			return apperr.New(apperr.KindBadRequest, "variant does not match the order")
		}
		if changed, err = h.repo().SetAmount(c.Context(), "subscriptions", id, *a.Paid()); err != nil {
			return err
		}

	case kind == orderPurchase && (event == "order_created" || event == "order_refunded"):
		b, err := h.repo().GetPurchase(c.Context(), id)
		if err != nil {
			return err
		}
		if !sameVariant(b.Plan, a) {
			return apperr.New(apperr.KindBadRequest, "variant does not match the order")
		}
		switch {
		case event == "order_refunded" && a.Refunded:
			changed, err = h.repo().MovePurchase(c.Context(), id, models.PurchasePaid, models.PurchaseRefunded, nil)
		case event == "order_created" && a.Status == orderPaid:
			changed, err = h.repo().MovePurchase(c.Context(), id, models.PurchasePending, models.PurchasePaid, a.Paid())
			if err == nil && !changed {
				h.app.Logger.Warn("lemon squeezy payment for an order that is not pending", "order_id", orderID)
			}
		case event == "order_created" && (a.Status == orderFailed || a.Status == orderFraudulent):
			changed, err = h.repo().MovePurchase(c.Context(), id, models.PurchasePending, models.PurchaseFailed, nil)
		}
		if err != nil {
			return err
		}
	}

	h.app.Logger.Info("lemon squeezy webhook", "event", event, "order_id", orderID, "status", a.Status, "changed", changed)
	return dtos.Message(c, fiber.StatusOK, "webhook received")
}

func sameVariant(price models.PlanPrice, a lemonsqueezy.Attributes) bool {
	return price.VariantID != nil && *price.VariantID == a.VariantID()
}

// BorderPayWebhook handles BorderPay payment webhooks.
func (h *billingHandler) BorderPayWebhook(c fiber.Ctx) error {
	if h.app.BorderPay == nil {
		return errIDROff
	}
	if !h.app.BorderPay.Verify(c.Get("X-Borderpay-Token")) {
		return apperr.New(apperr.KindForbidden, "invalid token")
	}
	var e borderpay.Event
	if err := json.Unmarshal(c.Body(), &e); err != nil {
		return apperr.New(apperr.KindBadRequest, "invalid JSON body")
	}

	orderID := e.Data.ReferenceID
	kind, rawID, _ := strings.Cut(orderID, "-")
	id, err := uuid.Parse(rawID)
	if err != nil {
		h.app.Logger.Info("borderpay webhook ignored: not a billing order", "event", e.Event, "reference_id", orderID)
		return dtos.Message(c, fiber.StatusOK, "webhook ignored")
	}

	var changed bool
	switch e.Event {
	case borderpay.EventPaid:
		pay, err := h.app.BorderPay.Get(c.Context(), orderID)
		if err != nil {
			return err
		}
		if pay.Status != borderpay.StatusPaid {
			h.app.Logger.Info("borderpay webhook set aside: the payment is not paid", "reference_id", orderID, "status", pay.Status)
			break
		}
		switch kind {
		case orderSubscription:
			s, err := h.repo().GetSubscription(c.Context(), id)
			if err != nil {
				return err
			}
			changed, err = h.repo().ApplyBorderPaySubscription(c.Context(), id, borderpayPeriodEnd(s.Plan, time.Now()), s.Status)
			if errors.Is(err, apperr.New(apperr.KindConflict, "")) {
				h.app.Logger.Warn("borderpay subscription not applied", "reference_id", orderID, "error", err)
				err = nil
			}
			if err != nil {
				return err
			}
		case orderPurchase:
			changed, err = h.repo().MovePurchase(c.Context(), id, models.PurchasePending, models.PurchasePaid, nil)
			if err == nil && !changed {
				changed, err = h.repo().MovePurchase(c.Context(), id, models.PurchaseFailed, models.PurchasePaid, nil)
			}
			if err == nil && !changed {
				h.app.Logger.Warn("borderpay payment for an order that is not pending", "reference_id", orderID)
			}
		}

	case borderpay.EventExpired, borderpay.EventFailed:
		switch kind {
		case orderSubscription:
			changed, err = h.repo().ExpirePendingSubscription(c.Context(), id)
		case orderPurchase:
			changed, err = h.repo().MovePurchase(c.Context(), id, models.PurchasePending, models.PurchaseFailed, nil)
		}
	}

	if err != nil {
		return err
	}
	h.app.Logger.Info("borderpay webhook", "event", e.Event, "reference_id", orderID, "changed", changed)
	return dtos.Message(c, fiber.StatusOK, "webhook received")
}

func borderpayPeriodEnd(price models.PlanPrice, now time.Time) time.Time {
	if price.BillingInterval != nil && *price.BillingInterval == "year" {
		return now.AddDate(1, 0, 0)
	}
	return now.AddDate(0, 1, 0)
}
