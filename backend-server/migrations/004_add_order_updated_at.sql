-- 004_add_order_updated_at.sql
-- Adds an updated_at column to the orders table so the UI can show
-- when the order was last modified (status change or client detail edit).

ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ;

-- Initialize updated_at to created_at for existing rows
UPDATE orders SET updated_at = created_at WHERE updated_at IS NULL;
