-- ============================================================================
-- Migration 003: confirmed USDT financial settings + exchange-rate display metadata
-- Additive and idempotent. Run AFTER 002. Never deletes or rewrites history.
--   * Column types are only WIDENED (NUMERIC(12,2) -> NUMERIC(18,6)): lossless.
--   * Seed values only fill NULLs, so an admin-edited value is never overwritten.
-- ============================================================================

-- ---- 1. Widen money columns to USDT precision (6 decimals) ----------------
ALTER TABLE users               ALTER COLUMN wallet_balance   TYPE NUMERIC(18, 6);
ALTER TABLE users               ALTER COLUMN total_earned     TYPE NUMERIC(18, 6);
ALTER TABLE users               ALTER COLUMN total_withdrawn  TYPE NUMERIC(18, 6);
ALTER TABLE referrals           ALTER COLUMN commission_amount TYPE NUMERIC(18, 6);
ALTER TABLE transactions        ALTER COLUMN amount           TYPE NUMERIC(18, 6);
ALTER TABLE wallet_transactions ALTER COLUMN amount           TYPE NUMERIC(18, 6);
ALTER TABLE wallet_transactions ALTER COLUMN balance_after    TYPE NUMERIC(18, 6);
ALTER TABLE withdrawals         ALTER COLUMN amount           TYPE NUMERIC(18, 6);
ALTER TABLE withdrawals         ALTER COLUMN source_referral_amount TYPE NUMERIC(18, 6);
ALTER TABLE withdrawals         ALTER COLUMN source_company_amount  TYPE NUMERIC(18, 6);

-- The legacy hard-coded "amount >= 100.00" was a KES minimum. The real minimum is the
-- configurable system_settings.usdt_min_withdrawal, enforced in application code.
ALTER TABLE withdrawals DROP CONSTRAINT IF EXISTS withdrawals_amount_check;
ALTER TABLE withdrawals DROP CONSTRAINT IF EXISTS withdrawals_amount_positive;
ALTER TABLE withdrawals ADD CONSTRAINT withdrawals_amount_positive CHECK (amount > 0);

-- ---- 2. system_settings: extend (no duplicate config table) ---------------
ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS accounting_currency VARCHAR(10) NOT NULL DEFAULT 'USDT';
ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS display_currency VARCHAR(10) NOT NULL DEFAULT 'KES';
ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS fx_provider VARCHAR(50) DEFAULT NULL;
ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS fx_rate_kes_per_usdt NUMERIC(18, 6) DEFAULT NULL;
ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS fx_rate_source VARCHAR(200) DEFAULT NULL;
ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS fx_rate_fetched_at TIMESTAMPTZ DEFAULT NULL;
ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS fx_rate_metadata JSONB DEFAULT NULL;
ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS fx_cache_ttl_seconds INTEGER NOT NULL DEFAULT 300;
ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS fx_max_stale_seconds INTEGER NOT NULL DEFAULT 86400;
-- Optional USDT withdrawal limits. NULL = not approved/not configured (never defaulted from KES values).
ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS usdt_withdrawal_fee NUMERIC(18, 6) DEFAULT NULL;
ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS usdt_min_withdrawal_balance NUMERIC(18, 6) DEFAULT NULL;
ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS usdt_max_daily_withdrawal NUMERIC(18, 6) DEFAULT NULL;

ALTER TABLE system_settings DROP CONSTRAINT IF EXISTS system_settings_usdt_values_check;
ALTER TABLE system_settings ADD CONSTRAINT system_settings_usdt_values_check CHECK (
    (usdt_entry_amount IS NULL OR usdt_entry_amount > 0)
    AND (usdt_level1_reward IS NULL OR usdt_level1_reward >= 0)
    AND (usdt_level2_reward IS NULL OR usdt_level2_reward >= 0)
    AND (usdt_min_withdrawal IS NULL OR usdt_min_withdrawal > 0)
    AND (usdt_withdrawal_fee IS NULL OR usdt_withdrawal_fee >= 0)
    AND (usdt_min_withdrawal_balance IS NULL OR usdt_min_withdrawal_balance >= 0)
    AND (usdt_max_daily_withdrawal IS NULL OR usdt_max_daily_withdrawal > 0)
    AND (fx_rate_kes_per_usdt IS NULL OR fx_rate_kes_per_usdt > 0)
);
ALTER TABLE system_settings DROP CONSTRAINT IF EXISTS system_settings_currency_check;
ALTER TABLE system_settings ADD CONSTRAINT system_settings_currency_check
    CHECK (accounting_currency = 'USDT' AND display_currency = 'KES');

-- Confirmed values (owner-approved). Only fills NULLs; never overwrites an existing value.
-- usdt_min_withdrawal is intentionally NOT seeded: it awaits owner approval.
UPDATE system_settings SET usdt_entry_amount  = 4.000000 WHERE usdt_entry_amount  IS NULL;
UPDATE system_settings SET usdt_level1_reward = 2.500000 WHERE usdt_level1_reward IS NULL;
UPDATE system_settings SET usdt_level2_reward = 1.000000 WHERE usdt_level2_reward IS NULL;

-- ---- 3. Payment session: FX display snapshot (display only) ---------------
ALTER TABLE crypto_payment_sessions ADD COLUMN IF NOT EXISTS token_contract VARCHAR(64) DEFAULT NULL;
ALTER TABLE crypto_payment_sessions ADD COLUMN IF NOT EXISTS simulated BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE crypto_payment_sessions ADD COLUMN IF NOT EXISTS quoted_kes_per_usdt NUMERIC(18, 6) DEFAULT NULL;
ALTER TABLE crypto_payment_sessions ADD COLUMN IF NOT EXISTS rate_source VARCHAR(200) DEFAULT NULL;
ALTER TABLE crypto_payment_sessions ADD COLUMN IF NOT EXISTS rate_quoted_at TIMESTAMPTZ DEFAULT NULL;

-- ---- 4. Legacy visibility (no data change) --------------------------------
-- Pre-migration balances/ledger rows were denominated in KES. They are intentionally NOT converted.
DO $$
DECLARE legacy_users INTEGER;
BEGIN
  SELECT COUNT(*) INTO legacy_users FROM users WHERE wallet_balance > 0 OR total_earned > 0;
  IF legacy_users > 0 THEN
    RAISE NOTICE 'WARNING: % user(s) hold non-zero wallet_balance/total_earned recorded in legacy KES. They were NOT converted. Review before enabling real flows.', legacy_users;
  END IF;
END $$;
