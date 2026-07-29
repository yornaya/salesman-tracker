-- 003_add_order_status_log.sql
-- Creates a table to track order status changes with timestamps,
-- enabling a status history timeline view on the order detail page.

CREATE TABLE IF NOT EXISTS order_status_log (
  log_id      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id    UUID NOT NULL REFERENCES orders(order_id) ON DELETE CASCADE,
  old_status  VARCHAR(20),
  new_status  VARCHAR(20) NOT NULL,
  changed_by  VARCHAR(50) DEFAULT 'merchant',
  created_at  TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_order_status_log_order ON order_status_log(order_id, created_at);
