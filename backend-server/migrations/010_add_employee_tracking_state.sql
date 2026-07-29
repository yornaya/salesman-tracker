-- 010_add_employee_tracking_state.sql
-- The merchant map showed the last known position of every active employee
-- forever, so a salesman who stopped tracking — or logged out entirely — kept
-- a pin sitting on the map with no way to tell it was stale.
--
-- The app now reports when it starts and stops tracking, and the map only
-- renders employees who are actually tracking AND have pinged recently.

ALTER TABLE employees
  ADD COLUMN IF NOT EXISTS is_tracking BOOLEAN NOT NULL DEFAULT FALSE;

-- When the flag last changed, so a stuck 'true' is visible when debugging.
ALTER TABLE employees
  ADD COLUMN IF NOT EXISTS tracking_updated_at TIMESTAMPTZ;

-- Existing rows default to not tracking: an employee who has never reported
-- since this deployed should not appear live on the map until their app says so.
CREATE INDEX IF NOT EXISTS idx_employees_tracking
  ON employees(merchant_id, is_tracking);
