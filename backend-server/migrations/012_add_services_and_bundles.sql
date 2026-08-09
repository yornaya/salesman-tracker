-- 012_add_services_and_bundles.sql
--
-- The catalogue was parts-only. A computer shop sells three different things:
-- parts held in stock, labour that has no stock at all (repair, assembly), and
-- bundles that combine them at a discount.
--
-- Rather than three parallel order tables, an order line now names exactly one
-- of a product, a service or a bundle, with `item_kind` saying which. Stock
-- movement is what differs: a product line deducts itself, a service line
-- deducts nothing, and a bundle line deducts each of its component products.

-- ─── Services ──────────────────────────────────────────────────────────
-- No quantity_available: labour is not stock. Availability is a matter of
-- whether the merchant still offers it, which is what is_active records.
CREATE TABLE IF NOT EXISTS services (
  service_id       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id      UUID NOT NULL REFERENCES merchants(merchant_id) ON DELETE CASCADE,
  service_name     VARCHAR(255) NOT NULL,
  category         VARCHAR(100),
  description      TEXT,
  price            DECIMAL(12,2) NOT NULL CHECK (price >= 0),
  -- Indicative labour time, shown to the salesman when quoting. Optional.
  duration_minutes INT CHECK (duration_minutes IS NULL OR duration_minutes > 0),
  is_active        BOOLEAN NOT NULL DEFAULT TRUE,
  created_at       TIMESTAMPTZ DEFAULT NOW(),
  last_updated     TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_services_merchant ON services(merchant_id);

-- ─── Bundles ───────────────────────────────────────────────────────────
-- Pricing is per bundle, because both shapes are wanted: "10% off this combo"
-- and "this build is 47,000, never mind what the parts add up to".
CREATE TABLE IF NOT EXISTS bundles (
  bundle_id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id      UUID NOT NULL REFERENCES merchants(merchant_id) ON DELETE CASCADE,
  bundle_name      VARCHAR(255) NOT NULL,
  category         VARCHAR(100),
  description      TEXT,
  pricing_mode     VARCHAR(20) NOT NULL DEFAULT 'discount_percent'
    CHECK (pricing_mode IN ('discount_percent', 'discount_flat', 'fixed_price')),
  discount_percent DECIMAL(5,2)  CHECK (discount_percent IS NULL OR (discount_percent >= 0 AND discount_percent <= 100)),
  discount_flat    DECIMAL(12,2) CHECK (discount_flat IS NULL OR discount_flat >= 0),
  fixed_price      DECIMAL(12,2) CHECK (fixed_price IS NULL OR fixed_price >= 0),
  is_active        BOOLEAN NOT NULL DEFAULT TRUE,
  created_at       TIMESTAMPTZ DEFAULT NOW(),
  last_updated     TIMESTAMPTZ DEFAULT NOW(),

  -- A mode without its number would price the bundle at NULL, so the two are
  -- kept consistent here rather than trusted to the application.
  CONSTRAINT bundle_pricing_complete CHECK (
    (pricing_mode = 'discount_percent' AND discount_percent IS NOT NULL) OR
    (pricing_mode = 'discount_flat'    AND discount_flat    IS NOT NULL) OR
    (pricing_mode = 'fixed_price'      AND fixed_price      IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_bundles_merchant ON bundles(merchant_id);

-- ─── What is in a bundle ───────────────────────────────────────────────
-- A component is one product or one service, never both.
--
-- The FKs cascade rather than RESTRICT. "You cannot delete a part that is in a
-- bundle" is a real rule, but it belongs in the controller, which can answer
-- with a 409 naming the bundles and offer to archive instead — the same shape
-- as deleting a client who has orders. Enforcing it here instead would also
-- block the merchant cascade: deleting a merchant would fail partway through
-- because their own bundles still referenced their own parts.
CREATE TABLE IF NOT EXISTS bundle_components (
  bundle_component_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bundle_id  UUID NOT NULL REFERENCES bundles(bundle_id) ON DELETE CASCADE,
  item_kind  VARCHAR(10) NOT NULL CHECK (item_kind IN ('product', 'service')),
  product_id UUID REFERENCES inventory(product_id) ON DELETE CASCADE,
  service_id UUID REFERENCES services(service_id)  ON DELETE CASCADE,
  quantity   INT NOT NULL DEFAULT 1 CHECK (quantity > 0),

  CONSTRAINT bundle_component_one_target CHECK (
    (item_kind = 'product' AND product_id IS NOT NULL AND service_id IS NULL) OR
    (item_kind = 'service' AND service_id IS NOT NULL AND product_id IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_bundle_components_bundle ON bundle_components(bundle_id);
-- Deleting a product has to check whether any bundle still holds it.
CREATE INDEX IF NOT EXISTS idx_bundle_components_product ON bundle_components(product_id);
CREATE INDEX IF NOT EXISTS idx_bundle_components_service ON bundle_components(service_id);

-- The same thing twice in one bundle should be one line with quantity 2.
CREATE UNIQUE INDEX IF NOT EXISTS idx_bundle_components_unique_product
  ON bundle_components(bundle_id, product_id) WHERE product_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_bundle_components_unique_service
  ON bundle_components(bundle_id, service_id) WHERE service_id IS NOT NULL;

-- ─── Order lines can now name any of the three ─────────────────────────
-- Existing rows are all products, which is what the default records.
ALTER TABLE order_items
  ADD COLUMN IF NOT EXISTS item_kind VARCHAR(10) NOT NULL DEFAULT 'product';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'order_items_item_kind_check'
  ) THEN
    ALTER TABLE order_items
      ADD CONSTRAINT order_items_item_kind_check
      CHECK (item_kind IN ('product', 'service', 'bundle'));
  END IF;
END $$;

-- SET NULL, matching product_id (migration 005): deleting a service must not
-- take the order history with it, and the name is snapshotted below.
ALTER TABLE order_items
  ADD COLUMN IF NOT EXISTS service_id UUID REFERENCES services(service_id) ON DELETE SET NULL;
ALTER TABLE order_items
  ADD COLUMN IF NOT EXISTS bundle_id UUID REFERENCES bundles(bundle_id) ON DELETE SET NULL;

-- What the line would have cost without the bundle discount, so a saving can
-- be shown on the order long after the bundle's pricing has been edited.
ALTER TABLE order_items
  ADD COLUMN IF NOT EXISTS list_price DECIMAL(12,2);

-- product_name now snapshots any of the three kinds, so it earns a truer name.
-- Guarded on both sides to stay idempotent.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'order_items' AND column_name = 'product_name'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'order_items' AND column_name = 'item_name'
  ) THEN
    ALTER TABLE order_items RENAME COLUMN product_name TO item_name;
  END IF;
END $$;

-- A bundle line records what it contained at the time of sale. The bundle can
-- be re-priced or have parts swapped later; the order must not change with it.
CREATE TABLE IF NOT EXISTS order_item_components (
  order_item_component_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_item_id UUID NOT NULL REFERENCES order_items(order_item_id) ON DELETE CASCADE,
  item_kind     VARCHAR(10) NOT NULL CHECK (item_kind IN ('product', 'service')),
  product_id    UUID REFERENCES inventory(product_id) ON DELETE SET NULL,
  service_id    UUID REFERENCES services(service_id)  ON DELETE SET NULL,
  item_name     VARCHAR(255) NOT NULL,
  quantity      INT NOT NULL CHECK (quantity > 0),
  unit_price    DECIMAL(12,2) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_order_item_components_item
  ON order_item_components(order_item_id);
