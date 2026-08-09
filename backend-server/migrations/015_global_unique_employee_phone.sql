-- One phone number, one salesman — across the whole platform.
--
-- Migration 006 relaxed this to UNIQUE (merchant_id, phone_number) so the same
-- person could work for two merchants. That was defensible in the abstract,
-- but it made a phone number an ambiguous login identifier: the server had to
-- ask for an employee code to tell two rows apart, and the app grew a
-- "forgot your code?" lookup to recover from that.
--
-- The ambiguity is the root of both. Making the number unique again removes
-- it: a phone number now identifies exactly one salesman, so login can resolve
-- from the number alone and the recovery path has nothing to recover.
--
-- The trade is deliberate and narrow: one person can no longer be employed by
-- two merchants under the same number. They would need a second number.
--
-- Nothing enforces this at the application layer alone — the constraint is
-- what makes it true even for two requests racing to create the same number.

-- Fails loudly rather than silently dropping rows if a duplicate somehow
-- exists. Resolve it by hand, then re-run.
DO $$
DECLARE
  duplicate_count INTEGER;
BEGIN
  SELECT COUNT(*) INTO duplicate_count
  FROM (
    SELECT phone_number FROM employees GROUP BY phone_number HAVING COUNT(*) > 1
  ) AS duplicates;

  IF duplicate_count > 0 THEN
    RAISE EXCEPTION
      'Cannot make employees.phone_number unique: % number(s) are shared by more than one salesman. Reassign them first.',
      duplicate_count;
  END IF;
END $$;

ALTER TABLE employees
  DROP CONSTRAINT IF EXISTS employees_merchant_phone_key;

ALTER TABLE employees
  ADD CONSTRAINT employees_phone_number_key UNIQUE (phone_number);
