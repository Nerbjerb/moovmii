// Rain / snow badge for the tile display: "Rain starting at 2PM" before the
// first rain of the day, then "Rain ending at 8PM" (the end of the day's final
// rain) until it is over. Snow follows the same rules and takes the badge when
// both are forecast.
//
// The forecast comes in 3-hour samples. Each sample is treated as covering the
// 3 hours ending at its timestamp, so a start time is the beginning of the
// first wet block and an end time is the end of the last one (conservative on
// both sides).

export type ForecastSample = { dt: number; weatherId: number | null | undefined }; // dt in seconds (UTC)
export type PrecipKind = "rain" | "snow";
export type PrecipBadge = { kind: PrecipKind; phase: "starting" | "ending"; at: number; text: string };

const BLOCK_MS = 3 * 60 * 60 * 1000;
const TZ = "America/New_York";

const isKind = (id: number | null | undefined, kind: PrecipKind) =>
  id != null && (kind === "snow" ? id >= 600 && id < 700 : id < 600); // 2xx/3xx/5xx = rain

function nyParts(ms: number) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: TZ, hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
  }).formatToParts(new Date(ms));
  const get = (t: string) => parseInt(parts.find((p) => p.type === t)?.value ?? "0", 10);
  return { hour: get("hour") % 24, minute: get("minute"), second: get("second") };
}

// Milliseconds timestamp of the next New York midnight after `ms`.
export function nextNyMidnight(ms: number): number {
  const { hour, minute, second } = nyParts(ms);
  const elapsed = ((hour * 60 + minute) * 60 + second) * 1000 + (ms % 1000);
  return ms - elapsed + 24 * 60 * 60 * 1000;
}

export function formatNyTime(ms: number): string {
  const { hour, minute } = nyParts(ms);
  const h12 = hour % 12 || 12;
  const ampm = hour >= 12 ? "PM" : "AM";
  return minute ? `${h12}:${String(minute).padStart(2, "0")}${ampm}` : `${h12}${ampm}`;
}

function badgeFor(kind: PrecipKind, samples: ForecastSample[], now: number, startedEarlier: boolean): PrecipBadge | null {
  const blocks = [...samples]
    .sort((a, b) => a.dt - b.dt)
    .map((s) => ({ start: s.dt * 1000 - BLOCK_MS, end: s.dt * 1000, wet: isKind(s.weatherId, kind) }))
    .filter((b) => b.end > now);
  const midnight = nextNyMidnight(now);

  const firstIdx = blocks.findIndex((b) => b.wet && b.start < midnight);
  if (firstIdx === -1) return null; // nothing left today

  // Last wet block that begins today, then follow it past midnight while the
  // precipitation keeps going without a dry block in between.
  let lastIdx = firstIdx;
  for (let i = firstIdx; i < blocks.length && blocks[i].start < midnight; i++) if (blocks[i].wet) lastIdx = i;
  while (lastIdx + 1 < blocks.length && blocks[lastIdx + 1].wet) lastIdx++;

  const label = kind === "snow" ? "Snow" : "Rain";
  if (!startedEarlier && blocks[firstIdx].start > now) {
    const at = blocks[firstIdx].start;
    return { kind, phase: "starting", at, text: `${label} starting at ${formatNyTime(at)}` };
  }
  const at = blocks[lastIdx].end;
  return { kind, phase: "ending", at, text: `${label} ending at ${formatNyTime(at)}` };
}

// `started` says whether rain / snow already began earlier today (the forecast
// only lists future blocks, so the caller has to remember that).
export function precipBadge(
  samples: ForecastSample[],
  now: number,
  started: { rain?: boolean; snow?: boolean } = {},
): PrecipBadge | null {
  return badgeFor("snow", samples, now, !!started.snow) ?? badgeFor("rain", samples, now, !!started.rain);
}
