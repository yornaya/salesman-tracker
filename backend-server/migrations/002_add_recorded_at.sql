-- 002_add_recorded_at.sql
-- Adds a recorded_at column to preserve the client-side timestamp
-- from offline location batches, so the actual time of recording is preserved
-- instead of being overwritten by the server's NOW() on batch sync.

ALTER TABLE location_logs
  ADD COLUMN IF NOT EXISTS recorded_at TIMESTAMPTZ;
