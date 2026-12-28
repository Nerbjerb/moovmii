// Device settings that have no database column of their own. Stored as one JSON
// value per device (device_settings.extra) and mirrored into the tablet's
// localStorage keys. Everything here can arrive from a phone holding only a
// temporary edit pass, so sanitizeExtra accepts known keys and sane values only.

export type ExtraScreenDim = { enabled: boolean; start: string; end: string; brightness: number; nightBrightness: number };
export type ExtraDrivingLocation = { id: string; name: string; address: string };
export type DeviceExtra = {
  screenDim?: ExtraScreenDim;
  commuteMinutes?: number;          // travel time to station; 0 = show every train
  citibikeShowParking?: boolean;
  drivingLocations?: ExtraDrivingLocation[];
  // Tile display: sizes the user pinned, keyed by "line|stop|direction" (items
  // not listed are Auto Size), and the clock's minimum size (0 = automatic).
  tileSizes?: Record<string, 1 | 2 | 3>;
  clockSize?: 0 | 1 | 2 | 3 | 6;
  // Items the user chose to hide (same keys): off the screen, reached by swiping.
  hiddenTiles?: string[];
  // Reported by the tablet, read-only for phones: what this tablet can do.
  device?: { controls: boolean; app: string };
};

export const COMMUTE_OPTIONS = [0, 5, 10, 15, 20, 30];
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const clamp = (n: unknown, lo: number, hi: number, fallback: number) => {
  const v = Number(n);
  return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;
};
const text = (v: unknown, max: number) => String(v ?? "").slice(0, max);

// Returns only the valid keys present in `input`. `fromTablet` also allows the
// tablet-reported `device` block.
export function sanitizeExtra(input: unknown, fromTablet = false): DeviceExtra {
  const out: DeviceExtra = {};
  if (!input || typeof input !== "object") return out;
  const x = input as Record<string, any>;
  if (x.screenDim && typeof x.screenDim === "object") {
    const d = x.screenDim;
    out.screenDim = {
      enabled: !!d.enabled,
      start: HHMM.test(d.start) ? d.start : "23:00",
      end: HHMM.test(d.end) ? d.end : "07:00",
      brightness: clamp(d.brightness, 0.05, 1, 1),
      nightBrightness: clamp(d.nightBrightness, 0.01, 1, 0.15),
    };
  }
  if (x.commuteMinutes !== undefined) out.commuteMinutes = Math.round(clamp(x.commuteMinutes, 0, 60, 0));
  if (x.citibikeShowParking !== undefined) out.citibikeShowParking = !!x.citibikeShowParking;
  if (Array.isArray(x.drivingLocations)) {
    out.drivingLocations = x.drivingLocations.slice(0, 20)
      .filter((l: any) => l && typeof l === "object" && String(l.address ?? "").trim())
      .map((l: any) => ({ id: text(l.id, 60) || `loc-${Math.random().toString(36).slice(2, 9)}`, name: text(l.name, 40).trim() || text(l.address, 40), address: text(l.address, 200).trim() }));
  }
  if (x.tileSizes && typeof x.tileSizes === "object" && !Array.isArray(x.tileSizes)) {
    out.tileSizes = {};
    for (const [k, v] of Object.entries(x.tileSizes).slice(0, 40)) {
      if (k.length <= 1100 && (v === 1 || v === 2 || v === 3)) out.tileSizes[k] = v;
    }
  }
  if (x.clockSize !== undefined) out.clockSize = [1, 2, 3, 6].includes(Number(x.clockSize)) ? (Number(x.clockSize) as 1 | 2 | 3 | 6) : 0;
  if (Array.isArray(x.hiddenTiles)) {
    out.hiddenTiles = Array.from(new Set(x.hiddenTiles.filter((k: unknown) => typeof k === "string" && k.length > 0 && k.length <= 1100) as string[])).slice(0, 40);
  }
  if (fromTablet && x.device && typeof x.device === "object") {
    out.device = { controls: !!x.device.controls, app: text(x.device.app, 20) };
  }
  return out;
}
