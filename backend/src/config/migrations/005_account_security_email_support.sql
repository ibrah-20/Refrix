-- ============================================================================
-- Migration 005: Account Security, Email Notification Outbox & Customer Support
-- Additive and idempotent. Run AFTER 004_payment_verification_and_withdrawals.sql.
-- Safe for both direct PostgreSQL (applyCryptoMigration.js) and Supabase SQL Editor.
-- Never deletes or alters existing financial records or user balances.
-- ============================================================================

-- ---- 1. users: email verification & password rotation tracking -------------
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMPTZ DEFAULT NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_changed_at TIMESTAMPTZ DEFAULT NULL;

-- ---- 2. auth_tokens: server-only hashed single-use security tokens ---------
CREATE TABLE IF NOT EXISTS auth_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    purpose VARCHAR(30) NOT NULL CHECK (purpose IN ('password_reset', 'email_verification')),
    token_hash VARCHAR(64) NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ DEFAULT NULL,
    requested_ip VARCHAR(45) DEFAULT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_auth_tokens_user_purpose
    ON auth_tokens (user_id, purpose, used_at);

CREATE INDEX IF NOT EXISTS idx_auth_tokens_expires
    ON auth_tokens (expires_at);

ALTER TABLE auth_tokens ENABLE ROW LEVEL SECURITY;

-- ---- 3. email_notifications: transactional email outbox & audit log --------
CREATE TABLE IF NOT EXISTS email_notifications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID DEFAULT NULL REFERENCES users(id) ON DELETE SET NULL,
    recipient_email VARCHAR(255) NOT NULL,
    notification_type VARCHAR(60) NOT NULL CHECK (
        notification_type IN (
            'account_created',
            'email_verification',
            'welcome',
            'password_reset',
            'password_changed',
            'payment_submitted',
            'payment_resubmitted',
            'payment_verified',
            'payment_rejected',
            'withdrawal_submitted',
            'withdrawal_approved',
            'withdrawal_processing',
            'withdrawal_rejected',
            'withdrawal_completed',
            'support_ticket_company',
            'support_ticket_confirmation'
        )
    ),
    subject VARCHAR(255) NOT NULL,
    reference_id VARCHAR(128) DEFAULT NULL,
    idempotency_key VARCHAR(255) NOT NULL UNIQUE,
    template_data JSONB NOT NULL DEFAULT '{}'::jsonb,
    reply_to VARCHAR(255) DEFAULT NULL,
    can_retry BOOLEAN NOT NULL DEFAULT true,
    status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed')),
    provider VARCHAR(30) NOT NULL DEFAULT 'resend',
    provider_message_id VARCHAR(128) DEFAULT NULL,
    error_message TEXT DEFAULT NULL,
    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    last_attempt_at TIMESTAMPTZ DEFAULT NULL,
    sent_at TIMESTAMPTZ DEFAULT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS update_email_notifications_updated_at ON email_notifications;
CREATE TRIGGER update_email_notifications_updated_at
    BEFORE UPDATE ON email_notifications
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE INDEX IF NOT EXISTS idx_email_notifications_user_created
    ON email_notifications (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_email_notifications_status_created
    ON email_notifications (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_email_notifications_type_created
    ON email_notifications (notification_type, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_email_notifications_reference
    ON email_notifications (reference_id)
    WHERE reference_id IS NOT NULL;

ALTER TABLE email_notifications ENABLE ROW LEVEL SECURITY;

-- ---- 4. support_tickets: customer support inquiries & admin triage ---------
CREATE TABLE IF NOT EXISTS support_tickets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ticket_number VARCHAR(40) NOT NULL UNIQUE,
    user_id UUID DEFAULT NULL REFERENCES users(id) ON DELETE SET NULL,
    name VARCHAR(120) NOT NULL,
    email VARCHAR(255) NOT NULL,
    category VARCHAR(60) NOT NULL CHECK (
        category IN (
            'account_access',
            'registration_payment',
            'payment_verification',
            'withdrawal',
            'wallet_balance',
            'referral_commissions',
            'technical_problem',
            'other_inquiry'
        )
    ),
    subject VARCHAR(200) NOT NULL,
    message TEXT NOT NULL,
    transaction_reference VARCHAR(128) DEFAULT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'resolved', 'closed')),
    admin_notes TEXT DEFAULT NULL,
    assigned_admin_id UUID DEFAULT NULL REFERENCES users(id) ON DELETE SET NULL,
    resolved_at TIMESTAMPTZ DEFAULT NULL,
    submitted_ip VARCHAR(45) DEFAULT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS update_support_tickets_updated_at ON support_tickets;
CREATE TRIGGER update_support_tickets_updated_at
    BEFORE UPDATE ON support_tickets
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE INDEX IF NOT EXISTS idx_support_tickets_user_created
    ON support_tickets (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_support_tickets_status_created
    ON support_tickets (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_support_tickets_email
    ON support_tickets (email);

CREATE INDEX IF NOT EXISTS idx_support_tickets_created
    ON support_tickets (created_at DESC);

ALTER TABLE support_tickets ENABLE ROW LEVEL SECURITY;

-- ---- 5. notifications: extend allowed in-app notification types (non-narrowing)
DO $$
DECLARE
    constraint_def TEXT;
    required_types TEXT[] := ARRAY[
        'registration_success',
        'phone_verified',
        'email_verified',
        'password_changed',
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
        'support_ticket_created',
        'support_ticket_updated',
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
                'email_verified',
                'password_changed',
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
                'support_ticket_created',
                'support_ticket_updated',
                'account_warning',
                'security_event'
            ));
    END IF;
END $$;

-- ---- 6. Least-privilege Supabase RLS SELECT policies -----------------------
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        DROP POLICY IF EXISTS email_notifications_select_own ON email_notifications;
        CREATE POLICY email_notifications_select_own ON email_notifications
            FOR SELECT TO authenticated
            USING (auth.uid() = user_id);

        DROP POLICY IF EXISTS support_tickets_select_own ON support_tickets;
        CREATE POLICY support_tickets_select_own ON support_tickets
            FOR SELECT TO authenticated
            USING (auth.uid() = user_id);
    END IF;
END $$;
