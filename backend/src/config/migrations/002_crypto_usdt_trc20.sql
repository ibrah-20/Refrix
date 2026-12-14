-- ============================================================================
-- Migration 002: crypto-only rail (USDT on TRON / TRC20)
-- Additive and idempotent. Never deletes or rewrites legacy rows.
-- USDT uses 6 decimals -> NUMERIC(18,6). No floats for money.
-- ============================================================================

-- ---- users: payout address (where the USER receives withdrawals) ----------
ALTER TABLE users ADD COLUMN IF NOT EXISTS payout_address VARCHAR(64) DEFAULT NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS payout_address_network VARCHAR(20) DEFAULT 'TRC20';
ALTER TABLE users ADD COLUMN IF NOT EXISTS payout_address_verified_at TIMESTAMPTZ DEFAULT NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS payout_address_updated_at TIMESTAMPTZ DEFAULT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_payout_address_unique
  ON users(payout_address) WHERE payout_address IS NOT NULL;

-- ---- payout_address_changes: audit trail ----------------------------------
CREATE TABLE IF NOT EXISTS payout_address_changes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    old_address VARCHAR(64) DEFAULT NULL,
    new_address VARCHAR(64) NOT NULL,
    otp_verification_id UUID DEFAULT NULL REFERENCES otp_verifications(id) ON DELETE SET NULL,
    ip_address VARCHAR(45) DEFAULT NULL,
    cooldown_until TIMESTAMPTZ DEFAULT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_payout_address_changes_user ON payout_address_changes(user_id, created_at DESC);

-- ---- otp_verifications.purpose: allow 'payout_address_change' -------------
ALTER TABLE otp_verifications DROP CONSTRAINT IF EXISTS otp_verifications_purpose_check;
ALTER TABLE otp_verifications ADD CONSTRAINT otp_verifications_purpose_check
  CHECK (purpose IN ('registration', 'password_reset', 'phone_change', 'payout_address_change'));

-- ---- crypto_payment_sessions ----------------------------------------------
CREATE TABLE IF NOT EXISTS crypto_payment_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    transaction_id UUID DEFAULT NULL REFERENCES transactions(id) ON DELETE SET NULL,
    reference VARCHAR(100) NOT NULL UNIQUE,
    network VARCHAR(20) NOT NULL DEFAULT 'TRC20',
    deposit_address VARCHAR(64) NOT NULL,
    expected_amount NUMERIC(18, 6) NOT NULL CHECK (expected_amount > 0),
    received_amount NUMERIC(18, 6) DEFAULT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'pending'
      CHECK (status IN ('pending','detected','confirming','completed','underpaid','overpaid','expired','failed','suspicious','refunded')),
    provider VARCHAR(50) DEFAULT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
DROP TRIGGER IF EXISTS update_crypto_payment_sessions_updated_at ON crypto_payment_sessions;
CREATE TRIGGER update_crypto_payment_sessions_updated_at
    BEFORE UPDATE ON crypto_payment_sessions
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE INDEX IF NOT EXISTS idx_crypto_sessions_user ON crypto_payment_sessions(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_crypto_sessions_status ON crypto_payment_sessions(status, expires_at);
CREATE INDEX IF NOT EXISTS idx_crypto_sessions_transaction ON crypto_payment_sessions(transaction_id) WHERE transaction_id IS NOT NULL;

-- ---- crypto_transfers: tx_hash UNIQUE is the idempotency guard ------------
CREATE TABLE IF NOT EXISTS crypto_transfers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id UUID DEFAULT NULL REFERENCES crypto_payment_sessions(id) ON DELETE SET NULL,
    tx_hash VARCHAR(128) NOT NULL UNIQUE,
    from_address VARCHAR(64) DEFAULT NULL,
    to_address VARCHAR(64) DEFAULT NULL,
    token_contract VARCHAR(64) DEFAULT NULL,
    amount NUMERIC(18, 6) NOT NULL,
    confirmations INTEGER NOT NULL DEFAULT 0,
    block_number BIGINT DEFAULT NULL,
    raw_payload JSONB DEFAULT NULL,
    matched_at TIMESTAMPTZ DEFAULT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_crypto_transfers_to_created ON crypto_transfers(to_address, created_at);
CREATE INDEX IF NOT EXISTS idx_crypto_transfers_session ON crypto_transfers(session_id);

-- ---- transactions.rail ('mpesa' is kept only so legacy rows stay valid) ---
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS rail VARCHAR(20) DEFAULT NULL;
ALTER TABLE transactions DROP CONSTRAINT IF EXISTS transactions_rail_check;
ALTER TABLE transactions ADD CONSTRAINT transactions_rail_check CHECK (rail IS NULL OR rail IN ('mpesa', 'usdt_trc20'));

-- ---- wallet_transactions.currency (new rows are written as 'USDT') --------
ALTER TABLE wallet_transactions ADD COLUMN IF NOT EXISTS currency VARCHAR(10) DEFAULT 'KES';
ALTER TABLE wallet_transactions DROP CONSTRAINT IF EXISTS wallet_transactions_currency_check;
ALTER TABLE wallet_transactions ADD CONSTRAINT wallet_transactions_currency_check CHECK (currency IN ('KES', 'USDT'));

-- ---- withdrawals ----------------------------------------------------------
ALTER TABLE withdrawals ADD COLUMN IF NOT EXISTS rail VARCHAR(20) DEFAULT 'mpesa';
ALTER TABLE withdrawals ADD COLUMN IF NOT EXISTS currency VARCHAR(10) DEFAULT 'KES';
ALTER TABLE withdrawals ADD COLUMN IF NOT EXISTS payout_address_snapshot VARCHAR(64) DEFAULT NULL;
ALTER TABLE withdrawals ADD COLUMN IF NOT EXISTS tx_hash VARCHAR(128) DEFAULT NULL;
ALTER TABLE withdrawals ADD COLUMN IF NOT EXISTS network_fee NUMERIC(18, 6) DEFAULT NULL;
ALTER TABLE withdrawals ALTER COLUMN phone_number DROP NOT NULL;

ALTER TABLE withdrawals DROP CONSTRAINT IF EXISTS withdrawals_rail_check;
ALTER TABLE withdrawals ADD CONSTRAINT withdrawals_rail_check CHECK (rail IN ('mpesa', 'usdt_trc20'));
ALTER TABLE withdrawals DROP CONSTRAINT IF EXISTS withdrawals_currency_check;
ALTER TABLE withdrawals ADD CONSTRAINT withdrawals_currency_check CHECK (currency IN ('KES', 'USDT'));
ALTER TABLE withdrawals DROP CONSTRAINT IF EXISTS withdrawals_destination_required;
ALTER TABLE withdrawals ADD CONSTRAINT withdrawals_destination_required CHECK (
    (rail = 'mpesa' AND phone_number IS NOT NULL)
    OR (rail = 'usdt_trc20' AND payout_address_snapshot IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_withdrawals_tx_hash_unique ON withdrawals(tx_hash) WHERE tx_hash IS NOT NULL;

-- ---- system_settings: USDT values are NULL on purpose (owner approval) ----
ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS usdt_entry_amount NUMERIC(18, 6) DEFAULT NULL;
ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS usdt_level1_reward NUMERIC(18, 6) DEFAULT NULL;
ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS usdt_level2_reward NUMERIC(18, 6) DEFAULT NULL;
ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS usdt_min_withdrawal NUMERIC(18, 6) DEFAULT NULL;
ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS crypto_payment_expiry_minutes INTEGER DEFAULT 30;
ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS crypto_confirmation_requirement INTEGER DEFAULT 19;
