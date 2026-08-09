-- Token revocation, login throttling, and an audit trail.
--
-- These three arrive together because they share one idea: an account needs
-- state of its own, not just a signed token asserting things about it.

-- ─── Token revocation ─────────────────────────────────────────────────
--
-- Tokens last 7 days and nothing could cut one short. Suspending a salesman
-- worked (status is checked per request) but a password change left every
-- previously issued token valid for up to a week — including one taken by
-- whoever prompted the change.
--
-- The version is embedded in the token and compared on every request. That
-- costs nothing extra: authMiddleware already loads the account row to check
-- it exists and is active, so this is one more column on a row already read.
-- Bumping it invalidates every token issued before the bump.

ALTER TABLE merchants
  ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 0;

ALTER TABLE employees
  ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 0;

-- ─── Login throttling ─────────────────────────────────────────────────
--
-- The rate limiter buckets by address, so an attacker spreading attempts
-- across addresses could grind a single account indefinitely.
--
-- This is a soft lockout: the delay grows with consecutive failures and
-- clears on success. A hard lock would hand anyone who knows a merchant's
-- email a way to keep them out of their own business.

ALTER TABLE merchants
  ADD COLUMN IF NOT EXISTS failed_login_attempts INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS locked_until TIMESTAMPTZ;

ALTER TABLE employees
  ADD COLUMN IF NOT EXISTS failed_login_attempts INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS locked_until TIMESTAMPTZ;

-- ─── Audit trail ──────────────────────────────────────────────────────
--
-- order_status_log and geofence_events cover orders and movement; everything
-- else a merchant does left no trace at all. Deleting a product, resetting a
-- salesman's password and archiving a client were all unanswerable after the
-- fact, in a system where the merchant account is the single point of trust.
--
-- Written inside the same transaction as the action it records, so the log
-- cannot claim something the database did not do.

CREATE TABLE IF NOT EXISTS audit_log (
  audit_id      UUID PRIMARY KEY DEFAULT gen_random_uuid(),

  -- Who. Kept as a plain id with no foreign key on purpose: the trail has to
  -- outlive the account, and ON DELETE SET NULL would erase exactly the row
  -- worth keeping.
  actor_id      UUID,
  actor_role    TEXT NOT NULL CHECK (actor_role IN ('merchant', 'employee', 'system')),
  actor_label   TEXT,

  -- The merchant whose data was touched, so a tenant's history is one query.
  merchant_id   UUID REFERENCES merchants(merchant_id) ON DELETE CASCADE,

  -- What. e.g. 'product.delete', 'employee.reset_password', 'client.archive'.
  action        TEXT NOT NULL,
  entity_type   TEXT,
  entity_id     UUID,
  entity_label  TEXT,

  -- Anything else worth keeping. Never a password, hash or token.
  details       JSONB,

  ip_address    TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- The two ways this is read: one tenant's history, and one record's history.
CREATE INDEX IF NOT EXISTS idx_audit_log_merchant_time
  ON audit_log (merchant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_log_entity
  ON audit_log (entity_type, entity_id, created_at DESC);
