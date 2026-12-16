-- ============================================================================
-- Migration 006: Migrate Active Crypto Rail from TRON (TRC20) to BNB Smart Chain (BEP20)
-- Additive and idempotent. Run AFTER 005_account_security_email_support.sql.
-- Safe for both Supabase SQL Editor and backend startup ensureMigrations.js.
-- Preserves ALL historical TRC20 transactions, balances, referrals, and audit logs.
-- ============================================================================

-- ---- 0. Fail-fast pre-check: abort if crypto_transfers has duplicate tx_hash (case-insensitive)
DO $$
DECLARE
    dup_groups INTEGER;
BEGIN
    SELECT COUNT(*) INTO dup_groups
    FROM (
        SELECT LOWER(tx_hash)
        FROM crypto_transfers
        WHERE tx_hash IS NOT NULL
        GROUP BY LOWER(tx_hash)
        HAVING COUNT(*) > 1
    ) duplicates;

    IF dup_groups > 0 THEN
        RAISE EXCEPTION 'Migration 006 aborted: found % duplicate LOWER(tx_hash) group(s) in crypto_transfers. Inspect duplicates before retrying.', dup_groups;
    END IF;
END $$;

-- ---- 1. users: default payout network to BEP20 while preserving TRC20 history
ALTER TABLE users ALTER COLUMN payout_address_network SET DEFAULT 'BEP20';
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_payout_address_network_check;
ALTER TABLE users ADD CONSTRAINT users_payout_address_network_check
    CHECK (payout_address_network IS NULL OR payout_address_network IN ('BEP20', 'TRC20'));

-- ---- 2. system_settings: BNB Smart Chain (BEP20) configuration ------------
ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS active_network VARCHAR(20) NOT NULL DEFAULT 'BEP20';
ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS bsc_chain_id INTEGER NOT NULL DEFAULT 56;
ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS bsc_token_decimals INTEGER NOT NULL DEFAULT 18;
ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS bsc_usdt_contract VARCHAR(64) NOT NULL DEFAULT '0x55d398326f99059fF775485246999027B3197955';
ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS bsc_deposit_address VARCHAR(64) DEFAULT NULL;
ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS bsc_confirmation_requirement INTEGER NOT NULL DEFAULT 15;

UPDATE system_settings
SET active_network = 'BEP20'
WHERE active_network IS DISTINCT FROM 'BEP20';

ALTER TABLE system_settings DROP CONSTRAINT IF EXISTS system_settings_active_network_check;
ALTER TABLE system_settings ADD CONSTRAINT system_settings_active_network_check
    CHECK (active_network = 'BEP20');

ALTER TABLE system_settings DROP CONSTRAINT IF EXISTS system_settings_bsc_confirmations_check;
ALTER TABLE system_settings ADD CONSTRAINT system_settings_bsc_confirmations_check
    CHECK (bsc_confirmation_requirement >= 1);

UPDATE system_settings
SET bsc_deposit_address = '0xc118DF41d3091CE5080D9824A00CE93F10d7f9D9'
WHERE bsc_deposit_address IS NULL;

UPDATE system_settings
SET platform_deposit_address = '0xc118DF41d3091CE5080D9824A00CE93F10d7f9D9'
WHERE platform_deposit_address IS NULL
   OR platform_deposit_address = 'TDfrDcDQ9jYhJLDM6BKqypeJohnQyRfY26';

UPDATE system_settings
SET usdt_token_contract = '0x55d398326f99059fF775485246999027B3197955'
WHERE usdt_token_contract IS NULL
   OR usdt_token_contract = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';

-- ---- 3. registration_payments: allow BEP20 & preserve historical TRC20 -----
ALTER TABLE registration_payments ALTER COLUMN network SET DEFAULT 'BEP20';
ALTER TABLE registration_payments ALTER COLUMN token_contract SET DEFAULT '0x55d398326f99059fF775485246999027B3197955';
ALTER TABLE registration_payments ADD COLUMN IF NOT EXISTS chain_id INTEGER DEFAULT NULL;
ALTER TABLE registration_payments ADD COLUMN IF NOT EXISTS token_decimals INTEGER DEFAULT NULL;

ALTER TABLE registration_payments DROP CONSTRAINT IF EXISTS registration_payments_network_check;
ALTER TABLE registration_payments ADD CONSTRAINT registration_payments_network_check
    CHECK (network IN ('BEP20', 'TRC20'));

ALTER TABLE registration_payments DROP CONSTRAINT IF EXISTS registration_payments_verification_method_check;
ALTER TABLE registration_payments ADD CONSTRAINT registration_payments_verification_method_check
    CHECK (verification_method IN ('manual', 'automated_tron', 'automated_bsc'));

-- ---- 4. transactions: support usdt_bep20 while preserving usdt_trc20 & mpesa
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS network VARCHAR(20) DEFAULT NULL;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS token_contract VARCHAR(64) DEFAULT NULL;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS chain_id INTEGER DEFAULT NULL;

ALTER TABLE transactions DROP CONSTRAINT IF EXISTS transactions_rail_check;
ALTER TABLE transactions ADD CONSTRAINT transactions_rail_check
    CHECK (rail IS NULL OR rail IN ('mpesa', 'usdt_trc20', 'usdt_bep20'));

ALTER TABLE transactions DROP CONSTRAINT IF EXISTS transactions_network_check;
ALTER TABLE transactions ADD CONSTRAINT transactions_network_check
    CHECK (network IS NULL OR network IN ('BEP20', 'TRC20'));

UPDATE transactions
SET network = 'TRC20'
WHERE rail = 'usdt_trc20'
  AND network IS NULL;

-- ---- 5. withdrawals: support usdt_bep20 while preserving usdt_trc20 & mpesa -
ALTER TABLE withdrawals ADD COLUMN IF NOT EXISTS network VARCHAR(20) DEFAULT NULL;
ALTER TABLE withdrawals ADD COLUMN IF NOT EXISTS token_contract VARCHAR(64) DEFAULT NULL;
ALTER TABLE withdrawals ADD COLUMN IF NOT EXISTS chain_id INTEGER DEFAULT NULL;
ALTER TABLE withdrawals ADD COLUMN IF NOT EXISTS onchain_verification_data JSONB DEFAULT NULL;

ALTER TABLE withdrawals DROP CONSTRAINT IF EXISTS withdrawals_rail_check;
ALTER TABLE withdrawals ADD CONSTRAINT withdrawals_rail_check
    CHECK (rail IN ('mpesa', 'usdt_trc20', 'usdt_bep20'));

ALTER TABLE withdrawals DROP CONSTRAINT IF EXISTS withdrawals_network_check;
ALTER TABLE withdrawals ADD CONSTRAINT withdrawals_network_check
    CHECK (network IS NULL OR network IN ('BEP20', 'TRC20'));

ALTER TABLE withdrawals DROP CONSTRAINT IF EXISTS withdrawals_destination_required;
ALTER TABLE withdrawals ADD CONSTRAINT withdrawals_destination_required CHECK (
    (rail = 'mpesa' AND phone_number IS NOT NULL)
    OR (rail IN ('usdt_trc20', 'usdt_bep20') AND payout_address_snapshot IS NOT NULL)
) NOT VALID;

UPDATE withdrawals
SET network = 'TRC20'
WHERE rail = 'usdt_trc20'
  AND (network IS NULL OR network = 'BEP20');

UPDATE withdrawals
SET network = NULL
WHERE rail = 'mpesa'
  AND network IS NOT NULL;

ALTER TABLE withdrawals DROP CONSTRAINT IF EXISTS withdrawals_network_rail_check;
ALTER TABLE withdrawals ADD CONSTRAINT withdrawals_network_rail_check CHECK (
    (rail = 'mpesa' AND network IS NULL)
    OR (rail = 'usdt_trc20' AND network = 'TRC20')
    OR (rail = 'usdt_bep20' AND network = 'BEP20')
);

ALTER TABLE withdrawals ALTER COLUMN rail SET DEFAULT 'usdt_bep20';
ALTER TABLE withdrawals ALTER COLUMN network SET DEFAULT NULL;

-- ---- 6. crypto_payment_sessions & crypto_transfers: BEP20 metadata & replay guard
ALTER TABLE crypto_payment_sessions ALTER COLUMN network SET DEFAULT 'BEP20';
ALTER TABLE crypto_payment_sessions ADD COLUMN IF NOT EXISTS chain_id INTEGER DEFAULT NULL;

ALTER TABLE crypto_payment_sessions DROP CONSTRAINT IF EXISTS crypto_payment_sessions_network_check;
ALTER TABLE crypto_payment_sessions ADD CONSTRAINT crypto_payment_sessions_network_check
    CHECK (network IN ('BEP20', 'TRC20'));

ALTER TABLE crypto_transfers ADD COLUMN IF NOT EXISTS network VARCHAR(20) DEFAULT NULL;
ALTER TABLE crypto_transfers ADD COLUMN IF NOT EXISTS chain_id INTEGER DEFAULT NULL;
ALTER TABLE crypto_transfers ADD COLUMN IF NOT EXISTS raw_amount_wei TEXT DEFAULT NULL;
ALTER TABLE crypto_transfers ADD COLUMN IF NOT EXISTS token_decimals INTEGER DEFAULT NULL;

ALTER TABLE crypto_transfers DROP CONSTRAINT IF EXISTS crypto_transfers_network_check;
ALTER TABLE crypto_transfers ADD CONSTRAINT crypto_transfers_network_check
    CHECK (network IS NULL OR network IN ('BEP20', 'TRC20'));

CREATE UNIQUE INDEX IF NOT EXISTS idx_crypto_transfers_tx_hash_lower_unique
    ON crypto_transfers (LOWER(tx_hash));

DO $$
DECLARE
    idx_is_unique BOOLEAN;
    idx_def TEXT;
BEGIN
    SELECT i.indisunique, pg_get_indexdef(i.indexrelid)
    INTO idx_is_unique, idx_def
    FROM pg_index i
    JOIN pg_class c ON c.oid = i.indexrelid
    WHERE i.indrelid = 'crypto_transfers'::regclass
      AND c.relname = 'idx_crypto_transfers_tx_hash_lower_unique';

    IF idx_def IS NULL THEN
        RAISE EXCEPTION 'Migration 006 aborted: idx_crypto_transfers_tx_hash_lower_unique does not exist after creation attempt.';
    END IF;

    IF idx_is_unique IS NOT TRUE THEN
        RAISE EXCEPTION 'Migration 006 aborted: idx_crypto_transfers_tx_hash_lower_unique is not a UNIQUE index (%).', idx_def;
    END IF;

    IF LOWER(idx_def) NOT LIKE '%lower((tx_hash)::text)%' AND LOWER(idx_def) NOT LIKE '%lower(tx_hash)%' THEN
        RAISE EXCEPTION 'Migration 006 aborted: idx_crypto_transfers_tx_hash_lower_unique has unexpected definition: %', idx_def;
    END IF;
END $$;

-- ---- 7. Block NEW TRC20 inserts while preserving historical TRC20 rows ------
CREATE OR REPLACE FUNCTION reject_new_trc20_records()
RETURNS TRIGGER AS $$
DECLARE
    rec_json JSONB;
BEGIN
    rec_json := to_jsonb(NEW);
    IF UPPER(COALESCE(rec_json->>'network', '')) = 'TRC20'
       OR LOWER(COALESCE(rec_json->>'rail', '')) = 'usdt_trc20' THEN
        RAISE EXCEPTION 'TRON (TRC20) has been retired. New records must use BNB Smart Chain (BEP20).'
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_registration_payments_no_new_trc20 ON registration_payments;
CREATE TRIGGER trg_registration_payments_no_new_trc20
    BEFORE INSERT ON registration_payments
    FOR EACH ROW EXECUTE FUNCTION reject_new_trc20_records();

DROP TRIGGER IF EXISTS trg_crypto_payment_sessions_no_new_trc20 ON crypto_payment_sessions;
CREATE TRIGGER trg_crypto_payment_sessions_no_new_trc20
    BEFORE INSERT ON crypto_payment_sessions
    FOR EACH ROW EXECUTE FUNCTION reject_new_trc20_records();

DROP TRIGGER IF EXISTS trg_crypto_transfers_no_new_trc20 ON crypto_transfers;
CREATE TRIGGER trg_crypto_transfers_no_new_trc20
    BEFORE INSERT ON crypto_transfers
    FOR EACH ROW EXECUTE FUNCTION reject_new_trc20_records();

DROP TRIGGER IF EXISTS trg_withdrawals_no_new_trc20 ON withdrawals;
CREATE TRIGGER trg_withdrawals_no_new_trc20
    BEFORE INSERT ON withdrawals
    FOR EACH ROW EXECUTE FUNCTION reject_new_trc20_records();

DROP TRIGGER IF EXISTS trg_transactions_no_new_trc20 ON transactions;
CREATE TRIGGER trg_transactions_no_new_trc20
    BEFORE INSERT ON transactions
    FOR EACH ROW EXECUTE FUNCTION reject_new_trc20_records();

-- ---- 8. Sync schema_migrations tracking if already initialized -------------
DO $$
BEGIN
    IF to_regclass('schema_migrations') IS NOT NULL THEN
        INSERT INTO schema_migrations (filename)
        VALUES ('006_migrate_trc20_to_bep20.sql')
        ON CONFLICT (filename) DO NOTHING;
    END IF;
END $$;
