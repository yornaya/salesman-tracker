-- 013_add_employee_geofence.sql
--
-- A merchant can pin a salesman to a working area: a centre and a radius. If a
-- ping lands outside it while that salesman is tracking, both sides are told.
--
-- All three columns are nullable together — most salesmen have no fence, and
-- NULL means "unfenced" rather than "a fence of radius zero".

ALTER TABLE employees
  ADD COLUMN IF NOT EXISTS geofence_latitude  DECIMAL(10,7);
ALTER TABLE employees
  ADD COLUMN IF NOT EXISTS geofence_longitude DECIMAL(10,7);
-- Metres. INT is ample: the practical ceiling is a city, not a continent.
ALTER TABLE employees
  ADD COLUMN IF NOT EXISTS geofence_radius_m  INT
    CHECK (geofence_radius_m IS NULL OR geofence_radius_m > 0);

-- A half-set fence would be evaluated against a NULL centre and silently never
-- fire, which is worse than having no fence at all.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'employees_geofence_complete'
  ) THEN
    ALTER TABLE employees
      ADD CONSTRAINT employees_geofence_complete CHECK (
        (geofence_latitude IS NULL AND geofence_longitude IS NULL AND geofence_radius_m IS NULL)
        OR
        (geofence_latitude IS NOT NULL AND geofence_longitude IS NOT NULL AND geofence_radius_m IS NOT NULL)
      );
  END IF;
END $$;

-- Whether the salesman was outside at the last ping. This is what makes the
-- alert fire on the *crossing* rather than on every ping while they are away —
-- at a 30s cadence that would be 120 alerts an hour.
ALTER TABLE employees
  ADD COLUMN IF NOT EXISTS is_outside_geofence BOOLEAN NOT NULL DEFAULT FALSE;
-- When the merchant was last told, so a salesman parked outside can be
-- re-alerted occasionally without being re-alerted constantly.
ALTER TABLE employees
  ADD COLUMN IF NOT EXISTS geofence_alerted_at TIMESTAMPTZ;

-- ─── Breach history ────────────────────────────────────────────────────
-- One row per crossing, closed off when the salesman comes back. Gives the
-- merchant an answer to "how often does this happen" rather than only a toast
-- that vanishes.
CREATE TABLE IF NOT EXISTS geofence_events (
  event_id     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id  UUID NOT NULL REFERENCES employees(employee_id) ON DELETE CASCADE,
  latitude     DECIMAL(10,7) NOT NULL,
  longitude    DECIMAL(10,7) NOT NULL,
  -- How far outside the boundary they were when it tripped.
  distance_m   INT NOT NULL,
  radius_m     INT NOT NULL,
  started_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- NULL while they are still outside.
  returned_at  TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_geofence_events_employee
  ON geofence_events(employee_id, started_at DESC);

-- Finding the open breach for a salesman is the hot path on every ping.
CREATE INDEX IF NOT EXISTS idx_geofence_events_open
  ON geofence_events(employee_id) WHERE returned_at IS NULL;
