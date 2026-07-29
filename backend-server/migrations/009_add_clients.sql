-- 009_add_clients.sql
-- Merchants maintain a vetted list of clients; salesmen may only place orders
-- against that list, never by typing client details themselves.
--
-- ⚠️ DESTRUCTIVE: this drops orders.client_name / client_contact / client_address.
-- Orders reference a client by ID only, so those columns would otherwise
-- disagree with the client record the moment a merchant edits one.
--
-- Before applying to an environment that already has orders, check:
--     SELECT COUNT(*) FROM orders;
-- Anything other than 0 means client details will be lost — export them first:
--     SELECT order_id, client_name, client_contact, client_address FROM orders;

CREATE TABLE IF NOT EXISTS clients (
  client_id     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id   UUID NOT NULL REFERENCES merchants(merchant_id) ON DELETE CASCADE,
  business_name VARCHAR(255) NOT NULL,
  -- E.164, composed from the merchant's dial_code like every other number.
  phone_number  VARCHAR(20) NOT NULL,
  latitude      DECIMAL(10,7) NOT NULL,
  longitude     DECIMAL(10,7) NOT NULL,
  -- Free-text label for the pin (street address, landmark) — optional.
  address       VARCHAR(500),
  -- Relative path under the uploads directory, e.g. "clients/<random>.jpg".
  -- NULL until a storefront photo is uploaded.
  image_path    VARCHAR(255),
  -- Archived clients stay linked to their historical orders but are hidden
  -- from the salesman's picker. This is the answer to "delete" for a client
  -- that has already been ordered from — see the FK below.
  is_active     BOOLEAN NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Same reasoning as employees (migration 006): a phone number is unique within
-- one merchant's book, not globally. Two merchants may serve the same shop.
ALTER TABLE clients
  DROP CONSTRAINT IF EXISTS clients_merchant_phone_key;
ALTER TABLE clients
  ADD CONSTRAINT clients_merchant_phone_key UNIQUE (merchant_id, phone_number);

CREATE INDEX IF NOT EXISTS idx_clients_merchant ON clients(merchant_id);
CREATE INDEX IF NOT EXISTS idx_clients_merchant_active ON clients(merchant_id, is_active);

-- ─── orders now reference a client ──────────────────────────────────────
ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS client_id UUID REFERENCES clients(client_id) ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS idx_orders_client ON orders(client_id);

ALTER TABLE orders DROP COLUMN IF EXISTS client_name;
ALTER TABLE orders DROP COLUMN IF EXISTS client_contact;
ALTER TABLE orders DROP COLUMN IF EXISTS client_address;

-- Every new order must name a client. Only enforceable when no legacy rows
-- are left without one; otherwise the column stays nullable and those rows
-- need assigning to a client by hand before the constraint can be added:
--     ALTER TABLE orders ALTER COLUMN client_id SET NOT NULL;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM orders WHERE client_id IS NULL) THEN
    ALTER TABLE orders ALTER COLUMN client_id SET NOT NULL;
  ELSE
    RAISE WARNING 'orders.client_id left nullable: % row(s) predate the clients table',
      (SELECT COUNT(*) FROM orders WHERE client_id IS NULL);
  END IF;
END $$;
