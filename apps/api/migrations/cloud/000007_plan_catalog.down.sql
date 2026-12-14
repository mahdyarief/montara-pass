-- Revert the two-level plans + plan_prices catalog back to the flat plans table.
DROP INDEX IF EXISTS idx_plan_prices_plan_id;
DROP INDEX IF EXISTS idx_plan_prices_unique_slot;
DROP INDEX IF EXISTS idx_plan_prices_variant_id;
DROP INDEX IF EXISTS idx_plan_prices_code;

DELETE FROM plan_prices pp
WHERE (pp.deleted_at IS NOT NULL OR pp.provider = 'solana_usdc')
  AND NOT EXISTS (SELECT 1 FROM subscriptions s WHERE s.plan_price_id = pp.id)
  AND NOT EXISTS (SELECT 1 FROM purchases b WHERE b.plan_price_id = pp.id);

UPDATE plan_prices SET active = false WHERE deleted_at IS NOT NULL OR provider = 'solana_usdc';

ALTER TABLE plan_prices DROP CONSTRAINT IF EXISTS plan_prices_provider_check;
ALTER TABLE plan_prices DROP CONSTRAINT IF EXISTS plan_prices_currency_check;
ALTER TABLE plan_prices DROP CONSTRAINT IF EXISTS plan_prices_plan_id_fkey;

ALTER TABLE plan_prices
  DROP COLUMN IF EXISTS deleted_at,
  DROP COLUMN IF EXISTS is_sandbox,
  DROP COLUMN IF EXISTS is_popular,
  DROP COLUMN IF EXISTS discount_percent,
  DROP COLUMN IF EXISTS interval,
  DROP COLUMN IF EXISTS plan_id;

ALTER TABLE plan_prices
  ADD CONSTRAINT plans_currency_check CHECK (currency ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT plans_provider_check CHECK (provider IN ('lemonsqueezy', 'borderpay')),
  ADD CONSTRAINT plans_code_key UNIQUE (code),
  ADD CONSTRAINT plans_variant_id_key UNIQUE (variant_id);

DROP TABLE IF EXISTS plans;

ALTER INDEX idx_purchases_one_per_plan_price RENAME TO idx_purchases_one_per_plan;
ALTER INDEX idx_purchases_plan_price_id RENAME TO idx_purchases_plan_id;
ALTER INDEX idx_subscriptions_plan_price_id RENAME TO idx_subscriptions_plan_id;

ALTER TABLE purchases RENAME COLUMN plan_price_id TO plan_id;
ALTER TABLE subscriptions RENAME COLUMN plan_price_id TO plan_id;

ALTER TABLE plan_prices RENAME TO plans;
