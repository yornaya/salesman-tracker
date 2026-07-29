-- 005_fix_order_items_product_fk.sql
-- Fixes the mutually exclusive constraint pair on order_items.product_id:
-- it was NOT NULL *and* ON DELETE SET NULL, so deleting a referenced product
-- always raised a not-null violation. The workaround in Inventory.delete()
-- manually cascaded and destroyed historical orders.
--
-- Resolution: make product_id nullable so ON DELETE SET NULL can actually fire,
-- and snapshot the product name alongside the existing unit_price snapshot so
-- order history stays readable after a product is deleted.

ALTER TABLE order_items
  ALTER COLUMN product_id DROP NOT NULL;

ALTER TABLE order_items
  ADD COLUMN IF NOT EXISTS product_name VARCHAR(255);

-- Backfill the snapshot for existing rows
UPDATE order_items oi
SET product_name = inv.product_name
FROM inventory inv
WHERE oi.product_id = inv.product_id
  AND oi.product_name IS NULL;

-- Recreate the FK explicitly so the ON DELETE action is unambiguous.
ALTER TABLE order_items
  DROP CONSTRAINT IF EXISTS order_items_product_id_fkey;

ALTER TABLE order_items
  ADD CONSTRAINT order_items_product_id_fkey
  FOREIGN KEY (product_id) REFERENCES inventory(product_id) ON DELETE SET NULL;
