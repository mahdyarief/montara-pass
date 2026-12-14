package handlers

import (
	"testing"

	"github.com/google/uuid"

	"montara-pass/api/internal/dtos"
	"montara-pass/api/internal/models"
)

func TestBillingShapeFromInterval(t *testing.T) {
	b, iv := models.BillingShapeFromInterval(models.IntervalMonthly)
	if b != models.PlanRecurring || iv == nil || *iv != "month" {
		t.Fatalf("monthly = (%q, %v)", b, iv)
	}
	b, iv = models.BillingShapeFromInterval(models.IntervalYearly)
	if b != models.PlanRecurring || iv == nil || *iv != "year" {
		t.Fatalf("yearly = (%q, %v)", b, iv)
	}
	b, iv = models.BillingShapeFromInterval(models.IntervalOneTime)
	if b != models.PlanOneTime || iv != nil {
		t.Fatalf("one_time = (%q, %v)", b, iv)
	}
}

func TestCheckoutBodyTargetID(t *testing.T) {
	priceID := uuid.New()
	legacyID := uuid.New()

	if got := (dtos.CheckoutBody{PlanPriceID: &priceID, PlanID: &legacyID}).TargetID(); got != priceID {
		t.Fatalf("prefer plan_price_id: got %v, want %v", got, priceID)
	}
	if got := (dtos.CheckoutBody{PlanID: &legacyID}).TargetID(); got != legacyID {
		t.Fatalf("fallback plan_id: got %v, want %v", got, legacyID)
	}
}
