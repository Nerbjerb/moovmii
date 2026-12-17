-- Edit on phone: settings that used to live only on the tablet (dimming,
-- brightness, travel time, Citi Bike parking, driving places) are stored as one
-- JSON value per device, and a tablet can hand a phone a temporary edit pass.
-- Additive and idempotent; the server also runs this at startup.
ALTER TABLE device_settings ADD COLUMN IF NOT EXISTS extra jsonb;
CREATE TABLE IF NOT EXISTS device_edit_sessions (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  device_id varchar NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  code varchar NOT NULL UNIQUE,
  code_expires_at timestamptz NOT NULL,
  token_hash text UNIQUE,
  token_expires_at timestamptz,
  last_seen_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS device_edit_sessions_device_idx ON device_edit_sessions (device_id);
