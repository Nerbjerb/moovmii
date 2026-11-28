-- Tile display: ordered items for the 4x3 tile grid. Additive and idempotent;
-- existing row/favorite tables are untouched. A device with no rows here keeps
-- the row display.
CREATE TABLE IF NOT EXISTS device_tiles (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  device_id varchar NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  position integer NOT NULL,
  line text NOT NULL,
  stop text NOT NULL,
  direction text NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS device_tiles_position_unique ON device_tiles (device_id, position);
