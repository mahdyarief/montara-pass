-- Evolve flat plans into a two-level catalog:
--   1. `plans`: customer-facing tiers (name, description, feature bullets, active flag).
--   2. `plan_prices`: purchasable price options per (plan, interval, provider, is_sandbox),
--      supporting BorderPay (QRIS / IDR), Lemon Squeezy (USD + variant sync), and
--      USDC Solana (slot ready for future enablement).
--
-- Existing rows in `plans` are renamed to `plan_prices` in-place so every UUID
-- referenced by `subscriptions` and `purchases` stays intact.

ALTER TABLE plans RENAME TO plan_prices;

ALTER TABLE subscriptions RENAME COLUMN plan_id TO plan_price_id;
ALTER TABLE purchases RENAME COLUMN plan_id TO plan_price_id;

ALTER INDEX idx_subscriptions_plan_id RENAME TO idx_subscriptions_plan_price_id;
ALTER INDEX idx_purchases_plan_id RENAME TO idx_purchases_plan_price_id;
ALTER INDEX idx_purchases_one_per_plan RENAME TO idx_purchases_one_per_plan_price;

CREATE TABLE plans (
  id          uuid PRIMARY KEY DEFAULT uuidv7(),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz,
  code        text NOT NULL CHECK (code ~ '^[a-z0-9][a-z0-9_-]{0,63}$'),
  name        text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  description text CHECK (length(description) <= 2000),
  features    jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_active   boolean NOT NULL DEFAULT true,
  sort_order  integer NOT NULL DEFAULT 0
);

CREATE UNIQUE INDEX idx_plans_code ON plans (code) WHERE deleted_at IS NULL;
CREATE INDEX idx_plans_active ON plans (is_active, sort_order, created_at) WHERE deleted_at IS NULL;

-- Replace table-level unique constraints on plan_prices with soft-delete-aware partial indexes.
ALTER TABLE plan_prices DROP CONSTRAINT IF EXISTS plans_code_key;
ALTER TABLE plan_prices DROP CONSTRAINT IF EXISTS plans_variant_id_key;
ALTER TABLE plan_prices DROP CONSTRAINT IF EXISTS plans_currency_check;
ALTER TABLE plan_prices DROP CONSTRAINT IF EXISTS plans_provider_check;

ALTER TABLE plan_prices
  ADD COLUMN plan_id          uuid REFERENCES plans (id) ON DELETE CASCADE,
  ADD COLUMN interval         text CHECK (interval IN ('monthly', 'yearly', 'one_time')),
  ADD COLUMN discount_percent integer NOT NULL DEFAULT 0 CHECK (discount_percent BETWEEN 0 AND 100),
  ADD COLUMN is_popular       boolean NOT NULL DEFAULT false,
  ADD COLUMN is_sandbox       boolean NOT NULL DEFAULT false,
  ADD COLUMN deleted_at       timestamptz,
  ADD CONSTRAINT plan_prices_currency_check CHECK (currency ~ '^[A-Z]{3,6}$'),
  ADD CONSTRAINT plan_prices_provider_check CHECK (provider IN ('lemonsqueezy', 'borderpay', 'solana_usdc'));

UPDATE plan_prices
SET interval = CASE
      WHEN billing = 'one_time' THEN 'one_time'
      WHEN billing_interval = 'year' THEN 'yearly'
      ELSE 'monthly'
    END,
    is_sandbox = (name ~* '\s+-\s+sandbox$'),
    is_popular = (billing = 'recurring' AND billing_interval = 'year');

-- Backfill a parent Pro plan when any seeded or synced prices already exist.
INSERT INTO plans (code, name, description, features, is_active, sort_order)
SELECT
  'pro',
  'Pro',
  'All Montara Pass Pro features across every device.',
  '["Unlimited devices","Share items with other people, as editor or viewer","Logins, secure notes, cards, contacts and passkeys","Fill and save logins in Chrome and Firefox","Activity log of sign-ins and changes to shared items","Encrypted on your device; the server never reads your vault"]'::jsonb,
  true,
  0
WHERE EXISTS (SELECT 1 FROM plan_prices)
  AND NOT EXISTS (SELECT 1 FROM plans WHERE code = 'pro' AND deleted_at IS NULL);

UPDATE plan_prices
SET plan_id = (SELECT id FROM plans WHERE code = 'pro' AND deleted_at IS NULL LIMIT 1)
WHERE plan_id IS NULL;

ALTER TABLE plan_prices
  ALTER COLUMN plan_id SET NOT NULL,
  ALTER COLUMN interval SET NOT NULL;

CREATE UNIQUE INDEX idx_plan_prices_code ON plan_prices (code) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX idx_plan_prices_variant_id ON plan_prices (variant_id) WHERE deleted_at IS NULL AND variant_id IS NOT NULL;
CREATE UNIQUE INDEX idx_plan_prices_unique_slot ON plan_prices (plan_id, interval, provider, is_sandbox) WHERE deleted_at IS NULL AND variant_id IS NULL;
CREATE INDEX idx_plan_prices_plan_id ON plan_prices (plan_id, active) WHERE deleted_at IS NULL;
