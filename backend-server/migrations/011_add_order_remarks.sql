-- 011_add_order_remarks.sql
-- Salesmen had no way to record anything about an order beyond the client and
-- the item list — "shop was shut, left with the neighbour", "asked for delivery
-- after 6pm", "prices queried". That context was being passed on by phone, or
-- lost.
--
-- Optional free text, written once by the salesman when placing the order and
-- editable by the merchant afterwards. TEXT rather than VARCHAR(n) because
-- Postgres stores them identically and the length limit belongs in the
-- validator, where it can produce a useful error message.

ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS remarks TEXT;
