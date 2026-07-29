-- 006_scope_employee_phone_to_merchant.sql
-- employees.phone_number was globally UNIQUE, which meant:
--   1. Two merchants could never employ the same person.
--   2. Merchant A got a 409 when creating an employee whose phone belongs to
--      merchant B — a cross-tenant existence oracle.
--
-- Scope uniqueness to the owning merchant instead. Login resolves an ambiguous
-- phone number using the employee_code (which stays globally unique).

ALTER TABLE employees
  DROP CONSTRAINT IF EXISTS employees_phone_number_key;

ALTER TABLE employees
  ADD CONSTRAINT employees_merchant_phone_key UNIQUE (merchant_id, phone_number);

CREATE INDEX IF NOT EXISTS idx_employees_phone ON employees(phone_number);
