package dtos

import (
	"math"
	"strings"

	"github.com/google/uuid"

	"montara-pass/api/internal/lib/validator"
)

// BillingListQuery pages the super user's lists of subscriptions and
// purchases. Search matches the customer's name or email and the plan's name
// or code; status is one of the listed resource's statuses; mode is the
// store's, "live" or "test".
type BillingListQuery struct {
	Offset int    `query:"offset"`
	Limit  int    `query:"limit"`
	Search string `query:"search"`
	Sorted string `query:"sorted"`
	Status string `query:"status"`
	Mode   string `query:"mode"`
}

func (dto BillingListQuery) Validate(v *validator.MapValidator) {
	listRules(v)
	v.Field("status").Regex(`^(pending|active|canceled|expired|paid|failed|refunded)$`)
	v.Field("mode").Regex(`^(live|test)$`)
}

// Clamp applies the shared pagination bounds.
func (dto *BillingListQuery) Clamp() {
	dto.Offset, dto.Limit = clampPage(dto.Offset, dto.Limit)
}

// CheckoutBody names the plan price to subscribe to or buy. Accepts
// plan_price_id (preferred) or legacy plan_id.
type CheckoutBody struct {
	PlanPriceID *uuid.UUID `json:"plan_price_id"`
	PlanID      *uuid.UUID `json:"plan_id"`
}

func (dto CheckoutBody) Validate(v *validator.MapValidator) {
	v.Field("plan_price_id").UUID()
	v.Field("plan_id").UUID()
	v.Check("plan_price_id", func(dict map[string]interface{}) (string, bool) {
		if dict["plan_price_id"] == nil && dict["plan_id"] == nil {
			return "plan_price_id is required", false
		}
		return "", true
	})
}

// TargetID returns the requested plan price UUID.
func (dto CheckoutBody) TargetID() uuid.UUID {
	if dto.PlanPriceID != nil {
		return *dto.PlanPriceID
	}
	if dto.PlanID != nil {
		return *dto.PlanID
	}
	return uuid.Nil
}

func validateStringSliceField(dict map[string]interface{}, key string) (string, bool) {
	raw, exists := dict[key]
	if !exists || raw == nil {
		return "", true
	}
	arr, ok := raw.([]interface{})
	if !ok {
		return key + " must be an array of strings", false
	}
	if len(arr) > 50 {
		return key + " must have at most 50 items", false
	}
	for _, item := range arr {
		s, ok := item.(string)
		if !ok {
			return key + " must contain only strings", false
		}
		if len(strings.TrimSpace(s)) > 200 {
			return key + " items must be at most 200 characters", false
		}
	}
	return "", true
}

func validateNonNegativeInt64(dict map[string]interface{}, key string) (string, bool) {
	raw, exists := dict[key]
	if !exists || raw == nil {
		return "", true
	}
	n, ok := raw.(float64)
	if !ok || n != math.Trunc(n) || n < 0 || n > 1_000_000_000_000 {
		return key + " must be a non-negative integer", false
	}
	return "", true
}

// PlanCreateBody creates a customer-facing plan tier.
type PlanCreateBody struct {
	Code        string   `json:"code"`
	Name        string   `json:"name"`
	Description *string  `json:"description"`
	Features    []string `json:"features"`
	IsActive    *bool    `json:"is_active"`
	SortOrder   *int     `json:"sort_order"`
}

func (dto PlanCreateBody) Validate(v *validator.MapValidator) {
	v.Field("code").Regex(`^[a-z0-9][a-z0-9_-]{0,63}$`)
	v.Field("name").Required().String().MaxLen(100)
	v.Field("description").String().MaxLen(2000)
	v.Field("is_active").Bool()
	v.Field("sort_order").Int(0, 10000)
	v.Check("features", func(dict map[string]interface{}) (string, bool) {
		return validateStringSliceField(dict, "features")
	})
}

// PlanUpdateBody updates a customer-facing plan tier.
type PlanUpdateBody struct {
	Code        *string  `json:"code"`
	Name        *string  `json:"name"`
	Description *string  `json:"description"`
	Features    []string `json:"features"`
	IsActive    *bool    `json:"is_active"`
	SortOrder   *int     `json:"sort_order"`
}

func (dto PlanUpdateBody) Validate(v *validator.MapValidator) {
	v.Field("code").Regex(`^[a-z0-9][a-z0-9_-]{0,63}$`)
	v.Field("name").String().MaxLen(100)
	v.Field("description").String().MaxLen(2000)
	v.Field("is_active").Bool()
	v.Field("sort_order").Int(0, 10000)
	v.Check("name", func(dict map[string]interface{}) (string, bool) {
		if s, ok := dict["name"].(string); ok && strings.TrimSpace(s) == "" {
			return "name cannot be blank", false
		}
		return "", true
	})
	v.Check("features", func(dict map[string]interface{}) (string, bool) {
		return validateStringSliceField(dict, "features")
	})
}

// PlanPriceCreateBody adds one purchasable price option to a plan.
type PlanPriceCreateBody struct {
	PlanID          uuid.UUID `json:"plan_id"`
	Code            string    `json:"code"`
	Name            string    `json:"name"`
	Description     *string   `json:"description"`
	Interval        string    `json:"interval"`
	Provider        string    `json:"provider"`
	Amount          int64     `json:"amount"`
	CompareAtAmount *int64    `json:"compare_at_amount"`
	DiscountPercent *int      `json:"discount_percent"`
	Currency        string    `json:"currency"`
	VariantID       *string   `json:"variant_id"`
	Active          *bool     `json:"active"`
	IsPopular       *bool     `json:"is_popular"`
	IsSandbox       *bool     `json:"is_sandbox"`
}

func (dto PlanPriceCreateBody) Validate(v *validator.MapValidator) {
	v.Field("plan_id").Required().UUID()
	v.Field("code").Regex(`^[a-z0-9][a-z0-9_-]{0,63}$`)
	v.Field("name").String().MaxLen(100)
	v.Field("description").String().MaxLen(2000)
	v.Field("interval").Required().Regex(`^(monthly|yearly|one_time)$`)
	v.Field("provider").Required().Regex(`^(borderpay|lemonsqueezy|solana_usdc)$`)
	v.Field("discount_percent").Int(0, 100)
	v.Field("currency").Required().Regex(`^[A-Z]{3,6}$`)
	v.Field("variant_id").Regex(`^[0-9]{1,20}$`)
	v.Field("active").Bool()
	v.Field("is_popular").Bool()
	v.Field("is_sandbox").Bool()
	v.Check("amount", func(dict map[string]interface{}) (string, bool) {
		if dict["amount"] == nil {
			return "amount is required", false
		}
		return validateNonNegativeInt64(dict, "amount")
	})
	v.Check("compare_at_amount", func(dict map[string]interface{}) (string, bool) {
		return validateNonNegativeInt64(dict, "compare_at_amount")
	})
}

// PlanPriceUpdateBody updates an existing plan price option.
type PlanPriceUpdateBody struct {
	PlanID          *uuid.UUID `json:"plan_id"`
	Code            *string    `json:"code"`
	Name            *string    `json:"name"`
	Description     *string    `json:"description"`
	Interval        *string    `json:"interval"`
	Provider        *string    `json:"provider"`
	Amount          *int64     `json:"amount"`
	CompareAtAmount *int64     `json:"compare_at_amount"`
	DiscountPercent *int       `json:"discount_percent"`
	Currency        *string    `json:"currency"`
	VariantID       *string    `json:"variant_id"`
	Active          *bool      `json:"active"`
	IsPopular       *bool      `json:"is_popular"`
	IsSandbox       *bool      `json:"is_sandbox"`
}

func (dto PlanPriceUpdateBody) Validate(v *validator.MapValidator) {
	v.Field("plan_id").UUID()
	v.Field("code").Regex(`^[a-z0-9][a-z0-9_-]{0,63}$`)
	v.Field("name").String().MaxLen(100)
	v.Field("description").String().MaxLen(2000)
	v.Field("interval").Regex(`^(monthly|yearly|one_time)$`)
	v.Field("provider").Regex(`^(borderpay|lemonsqueezy|solana_usdc)$`)
	v.Field("discount_percent").Int(0, 100)
	v.Field("currency").Regex(`^[A-Z]{3,6}$`)
	v.Field("variant_id").Regex(`^[0-9]{1,20}$`)
	v.Field("active").Bool()
	v.Field("is_popular").Bool()
	v.Field("is_sandbox").Bool()
	v.Check("amount", func(dict map[string]interface{}) (string, bool) {
		return validateNonNegativeInt64(dict, "amount")
	})
	v.Check("compare_at_amount", func(dict map[string]interface{}) (string, bool) {
		return validateNonNegativeInt64(dict, "compare_at_amount")
	})
}

// CustomerListQuery pages the super user's list of accounts. Search matches
// the account's name or email.
type CustomerListQuery struct {
	Offset int    `query:"offset"`
	Limit  int    `query:"limit"`
	Search string `query:"search"`
}

func (dto CustomerListQuery) Validate(v *validator.MapValidator) {
	listRules(v)
}

// Clamp applies the shared pagination bounds.
func (dto *CustomerListQuery) Clamp() {
	dto.Offset, dto.Limit = clampPage(dto.Offset, dto.Limit)
}
