-- ============================================================================
-- Migration 004: Registration Payment Verification & USDT Withdrawal Lifecycle
-- Additive and idempotent. Run AFTER 003_usdt_financial_settings.sql.
-- Safe for both direct PostgreSQL (applyCryptoMigration.js) and Supabase SQL Editor.
-- Never deletes or resets existing user balances or legacy rows.
-- ============================================================================

-- ---- 1. users: account_status & activation timestamp ----------------------
ALTER TABLE users ADD COLUMN IF NOT EXISTS account_status VARCHAR(30) NOT NULL DEFAULT 'pending_payment';
ALTER TABLE users ADD COLUMN IF NOT EXISTS activated_at TIMESTAMPTZ DEFAULT NULL;

ALTER TABLE users DROP CONSTRAINT IF EXISTS users_account_status_check;
ALTER TABLE users ADD CONSTRAINT users_account_status_check
  CHECK (account_status IN ('pending_payment', 'active', 'suspended', 'banned'));

-- Safe backfill preserving existing accounts and balances:
UPDATE users
SET account_status = 'banned'
WHERE is_banned = true
  AND account_status IS DISTINCT FROM 'banned';

UPDATE users
SET account_status = 'active',
    activated_at = COALESCE(activated_at, updated_at, created_at)
WHERE (role = 'admin' OR is_paid = true)
  AND is_banned = false
  AND account_status IS DISTINCT FROM 'active';

UPDATE users
SET account_status = 'pending_payment'
WHERE role = 'user'
  AND is_paid = false
  AND is_banned = false
  AND account_status IS DISTINCT FROM 'pending_payment';

CREATE INDEX IF NOT EXISTS idx_users_account_status ON users(account_status);

-- ---- 2. system_settings: platform deposit address, contract, instructions, $15 min ----
ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS platform_deposit_address VARCHAR(64) DEFAULT NULL;
ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS usdt_token_contract VARCHAR(64) NOT NULL DEFAULT 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';
ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS payment_instructions TEXT DEFAULT NULL;

UPDATE system_settings
SET usdt_min_withdrawal = 15.000000
WHERE usdt_min_withdrawal IS NULL OR usdt_min_withdrawal < 15.000000;

UPDATE system_settings
SET platform_deposit_address = 'TDfrDcDQ9jYhJLDM6BKqypeJohnQyRfY26'
WHERE platform_deposit_address IS NULL;

ALTER TABLE system_settings DROP CONSTRAINT IF EXISTS system_settings_usdt_values_check;
ALTER TABLE system_settings ADD CONSTRAINT system_settings_usdt_values_check CHECK (
    (usdt_entry_amount IS NULL OR usdt_entry_amount > 0)
    AND (usdt_level1_reward IS NULL OR usdt_level1_reward >= 0)
    AND (usdt_level2_reward IS NULL OR usdt_level2_reward >= 0)
    AND (usdt_min_withdrawal IS NULL OR usdt_min_withdrawal >= 15.000000)
    AND (usdt_withdrawal_fee IS NULL OR usdt_withdrawal_fee >= 0)
    AND (usdt_min_withdrawal_balance IS NULL OR usdt_min_withdrawal_balance >= 0)
    AND (usdt_max_daily_withdrawal IS NULL OR usdt_max_daily_withdrawal > 0)
    AND (fx_rate_kes_per_usdt IS NULL OR fx_rate_kes_per_usdt > 0)
);

-- ---- 3. registration_payments: manual/on-chain verified registration submissions ----
CREATE TABLE IF NOT EXISTS registration_payments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    transaction_id UUID DEFAULT NULL REFERENCES transactions(id) ON DELETE SET NULL,
    amount NUMERIC(18, 6) NOT NULL CHECK (amount > 0),
    currency VARCHAR(10) NOT NULL DEFAULT 'USDT' CHECK (currency = 'USDT'),
    network VARCHAR(20) NOT NULL DEFAULT 'TRC20' CHECK (network = 'TRC20'),
    deposit_address VARCHAR(64) NOT NULL,
    token_contract VARCHAR(64) NOT NULL DEFAULT 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t',
    tx_hash VARCHAR(128) NOT NULL,
    evidence_storage_provider VARCHAR(30) NOT NULL DEFAULT 'supabase'
      CHECK (evidence_storage_provider IN ('supabase', 'local')),
    evidence_path TEXT NOT NULL,
    evidence_mime_type VARCHAR(50) NOT NULL,
    evidence_size_bytes INTEGER NOT NULL CHECK (evidence_size_bytes > 0),
    evidence_sha256 VARCHAR(64) DEFAULT NULL,
    status VARCHAR(30) NOT NULL DEFAULT 'pending_review'
      CHECK (status IN ('pending_review', 'approved', 'rejected', 'resubmission_requested')),
    verification_method VARCHAR(30) NOT NULL DEFAULT 'manual'
      CHECK (verification_method IN ('manual', 'automated_tron')),
    verification_checklist JSONB DEFAULT NULL,
    onchain_verification_data JSONB DEFAULT NULL,
    admin_note TEXT DEFAULT NULL,
    rejection_reason TEXT DEFAULT NULL,
    reviewed_by_id UUID DEFAULT NULL REFERENCES users(id) ON DELETE SET NULL,
    reviewed_at TIMESTAMPTZ DEFAULT NULL,
    idempotency_key VARCHAR(128) DEFAULT NULL,
    ip_address VARCHAR(45) DEFAULT NULL,
    device_fingerprint TEXT DEFAULT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS update_registration_payments_updated_at ON registration_payments;
CREATE TRIGGER update_registration_payments_updated_at
    BEFORE UPDATE ON registration_payments
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE UNIQUE INDEX IF NOT EXISTS idx_registration_payments_tx_hash_unique
    ON registration_payments (LOWER(tx_hash));

CREATE UNIQUE INDEX IF NOT EXISTS idx_registration_payments_one_pending_per_user
    ON registration_payments (user_id)
    WHERE status = 'pending_review';

CREATE UNIQUE INDEX IF NOT EXISTS idx_registration_payments_one_approved_per_user
    ON registration_payments (user_id)
    WHERE status = 'approved';

CREATE UNIQUE INDEX IF NOT EXISTS idx_registration_payments_idempotency
    ON registration_payments (user_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_registration_payments_user_created
    ON registration_payments (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_registration_payments_status_created
    ON registration_payments (status, created_at DESC);

-- ---- 4. transactions: tx_hash column & unique completed index -------------
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS tx_hash VARCHAR(128) DEFAULT NULL;
DO $$
BEGIN
    CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_completed_tx_hash
        ON transactions (LOWER(tx_hash))
        WHERE tx_hash IS NOT NULL AND status = 'completed';
EXCEPTION WHEN unique_violation THEN
    RAISE NOTICE 'Skipped idx_unique_completed_tx_hash due to existing duplicate rows.';
END $$;

-- ---- 5. withdrawals: lifecycle statuses, timestamps, $15 floor, concurrency guard ----
ALTER TABLE withdrawals DROP CONSTRAINT IF EXISTS withdrawals_status_check;
ALTER TABLE withdrawals ADD CONSTRAINT withdrawals_status_check
    CHECK (status IN ('pending', 'approved', 'processing', 'paid', 'rejected', 'processed'));

ALTER TABLE withdrawals ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ DEFAULT NULL;
ALTER TABLE withdrawals ADD COLUMN IF NOT EXISTS processing_at TIMESTAMPTZ DEFAULT NULL;
ALTER TABLE withdrawals ADD COLUMN IF NOT EXISTS paid_at TIMESTAMPTZ DEFAULT NULL;
ALTER TABLE withdrawals ADD COLUMN IF NOT EXISTS rejected_at TIMESTAMPTZ DEFAULT NULL;
ALTER TABLE withdrawals ADD COLUMN IF NOT EXISTS rejection_reason TEXT DEFAULT NULL;
ALTER TABLE withdrawals ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(128) DEFAULT NULL;

-- Align any legacy approved USDT withdrawals that already have a payout tx_hash
UPDATE withdrawals
SET status = 'paid',
    paid_at = COALESCE(processed_at, updated_at, NOW())
WHERE status = 'approved'
  AND tx_hash IS NOT NULL;

ALTER TABLE withdrawals DROP CONSTRAINT IF EXISTS withdrawals_usdt_min_amount;
ALTER TABLE withdrawals ADD CONSTRAINT withdrawals_usdt_min_amount
    CHECK (currency != 'USDT' OR amount >= 15.000000) NOT VALID;

DO $$
BEGIN
    CREATE UNIQUE INDEX IF NOT EXISTS idx_withdrawals_one_active_per_user
        ON withdrawals (user_id)
        WHERE status IN ('pending', 'approved', 'processing');
EXCEPTION WHEN unique_violation THEN
    RAISE NOTICE 'Skipped idx_withdrawals_one_active_per_user due to existing active withdrawals.';
END $$;

DO $$
BEGIN
    CREATE UNIQUE INDEX IF NOT EXISTS idx_withdrawals_idempotency
        ON withdrawals (user_id, idempotency_key)
        WHERE idempotency_key IS NOT NULL;
EXCEPTION WHEN unique_violation THEN
    RAISE NOTICE 'Skipped idx_withdrawals_idempotency due to existing duplicate keys.';
END $$;

DO $$
BEGIN
    CREATE UNIQUE INDEX IF NOT EXISTS idx_withdrawals_tx_hash_lower_unique
        ON withdrawals (LOWER(tx_hash))
        WHERE tx_hash IS NOT NULL;
EXCEPTION WHEN unique_violation THEN
    RAISE NOTICE 'Skipped idx_withdrawals_tx_hash_lower_unique due to existing duplicate tx_hash rows.';
END $$;

-- ---- 6. notifications: new payment & withdrawal lifecycle types (non-narrowing)
DO $$
DECLARE
    constraint_def TEXT;
    required_types TEXT[] := ARRAY[
        'registration_success',
        'phone_verified',
        'payment_submitted',
        'payment_success',
        'payment_failed',
        'payment_resubmission_requested',
        'referral_qualified',
        'reward_credited',
        'withdrawal_requested',
        'withdrawal_approved',
        'withdrawal_processing',
        'withdrawal_paid',
        'withdrawal_rejected',
        'withdrawal_completed',
        'withdrawal_failed',
        'account_warning',
        'security_event'
    ];
    missing_type BOOLEAN := false;
    t TEXT;
BEGIN
    SELECT pg_get_constraintdef(c.oid)
    INTO constraint_def
    FROM pg_constraint c
    JOIN pg_class r ON r.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = r.relnamespace
    WHERE n.nspname = current_schema()
      AND r.relname = 'notifications'
      AND c.conname = 'notifications_type_check'
    LIMIT 1;

    IF constraint_def IS NULL THEN
        missing_type := true;
    ELSE
        FOREACH t IN ARRAY required_types LOOP
            IF position('''' || t || '''' IN constraint_def) = 0 THEN
                missing_type := true;
                EXIT;
            END IF;
        END LOOP;
    END IF;

    IF missing_type THEN
        ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
        ALTER TABLE notifications ADD CONSTRAINT notifications_type_check
            CHECK (type IN (
                'registration_success',
                'phone_verified',
                'payment_submitted',
                'payment_success',
                'payment_failed',
                'payment_resubmission_requested',
                'referral_qualified',
                'reward_credited',
                'withdrawal_requested',
                'withdrawal_approved',
                'withdrawal_processing',
                'withdrawal_paid',
                'withdrawal_rejected',
                'withdrawal_completed',
                'withdrawal_failed',
                'account_warning',
                'security_event'
            ));
    END IF;
END $$;

-- ---- 7. admin_logs: target_payment_id -------------------------------------
ALTER TABLE admin_logs ADD COLUMN IF NOT EXISTS target_payment_id UUID DEFAULT NULL REFERENCES registration_payments(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_admin_logs_target_payment ON admin_logs(target_payment_id) WHERE target_payment_id IS NOT NULL;

-- ---- 8. Supabase Row Level Security (RLS) across all 14 tables ------------
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE system_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE referrals ENABLE ROW LEVEL SECURITY;
ALTER TABLE transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE withdrawals ENABLE ROW LEVEL SECURITY;
ALTER TABLE wallet_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE fraud_flags ENABLE ROW LEVEL SECURITY;
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE otp_verifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE payout_address_changes ENABLE ROW LEVEL SECURITY;
ALTER TABLE crypto_payment_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE crypto_transfers ENABLE ROW LEVEL SECURITY;
ALTER TABLE registration_payments ENABLE ROW LEVEL SECURITY;

-- Least-privilege authenticated SELECT policies (no client-side INSERT/UPDATE/DELETE)
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        DROP POLICY IF EXISTS users_select_own ON users;
        CREATE POLICY users_select_own ON users
            FOR SELECT TO authenticated
            USING (auth.uid() = id);

        DROP POLICY IF EXISTS referrals_select_own ON referrals;
        CREATE POLICY referrals_select_own ON referrals
            FOR SELECT TO authenticated
            USING (auth.uid() = referrer_id OR auth.uid() = referee_id);

        DROP POLICY IF EXISTS transactions_select_own ON transactions;
        CREATE POLICY transactions_select_own ON transactions
            FOR SELECT TO authenticated
            USING (auth.uid() = user_id);

        DROP POLICY IF EXISTS withdrawals_select_own ON withdrawals;
        CREATE POLICY withdrawals_select_own ON withdrawals
            FOR SELECT TO authenticated
            USING (auth.uid() = user_id);

        DROP POLICY IF EXISTS wallet_transactions_select_own ON wallet_transactions;
        CREATE POLICY wallet_transactions_select_own ON wallet_transactions
            FOR SELECT TO authenticated
            USING (auth.uid() = user_id);

        DROP POLICY IF EXISTS notifications_select_own ON notifications;
        CREATE POLICY notifications_select_own ON notifications
            FOR SELECT TO authenticated
            USING (auth.uid() = user_id);

        DROP POLICY IF EXISTS payout_address_changes_select_own ON payout_address_changes;
        CREATE POLICY payout_address_changes_select_own ON payout_address_changes
            FOR SELECT TO authenticated
            USING (auth.uid() = user_id);

        DROP POLICY IF EXISTS crypto_payment_sessions_select_own ON crypto_payment_sessions;
        CREATE POLICY crypto_payment_sessions_select_own ON crypto_payment_sessions
            FOR SELECT TO authenticated
            USING (auth.uid() = user_id);

        DROP POLICY IF EXISTS registration_payments_select_own ON registration_payments;
        CREATE POLICY registration_payments_select_own ON registration_payments
            FOR SELECT TO authenticated
            USING (auth.uid() = user_id);
    END IF;
END $$;

-- ---- 9. Supabase Private Storage Bucket for Payment Evidence --------------
DO $$
BEGIN
    IF to_regclass('storage.buckets') IS NOT NULL THEN
        BEGIN
            INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
            VALUES (
                'payment-evidence',
                'payment-evidence',
                false,
                5242880,
                ARRAY['image/png', 'image/jpeg', 'image/webp']
            )
            ON CONFLICT (id) DO UPDATE
            SET public = false,
                file_size_limit = 5242880,
                allowed_mime_types = ARRAY['image/png', 'image/jpeg', 'image/webp'];
        EXCEPTION WHEN insufficient_privilege THEN
            RAISE NOTICE 'Skipped storage.buckets insert due to insufficient_privilege; backend Storage REST client will ensure bucket.';
        END;
    END IF;
END $$;
