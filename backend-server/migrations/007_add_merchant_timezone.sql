-- 007_add_merchant_timezone.sql
-- login_start_time was compared against the *container's* clock (UTC in Docker),
-- so an 08:00 IST restriction actually gated at 08:00 UTC = 13:30 IST.
-- Store the merchant's IANA timezone so the comparison can be done in their
-- local wall-clock time.

ALTER TABLE merchants
  ADD COLUMN IF NOT EXISTS timezone VARCHAR(64) NOT NULL DEFAULT 'UTC';
