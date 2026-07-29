-- 008_add_merchant_country.sql
-- Merchants pick the country they operate in at registration. Every phone
-- number stored under that merchant is then composed as
-- <dial_code><national number>, so no client has to hardcode a "+91" prefix.
--
-- Existing rows are backfilled to India, which is what the hardcoded prefix
-- assumed everywhere before this change — so no stored number changes meaning.

ALTER TABLE merchants
  ADD COLUMN IF NOT EXISTS country_code VARCHAR(2) NOT NULL DEFAULT 'IN';

-- Denormalised on purpose: the dial code is what phone composition actually
-- needs, and copying it here keeps that a single-row read.
ALTER TABLE merchants
  ADD COLUMN IF NOT EXISTS dial_code VARCHAR(6) NOT NULL DEFAULT '+91';
