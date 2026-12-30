// Published timetables, used to fill in departure times the live feeds do not
// carry. Each agency's GTFS schedule file is downloaded once a day, cut down to
// the next few days of service, and kept in memory.
//
// A lookup never waits for a download: until the first load finishes it just
// returns nothing, and the display shows live times only.

export type ScheduleSystem = "lirr" | "mnr" | "njt";

const SOURCES: Record<ScheduleSystem, string> = {
  lirr: "https://rrgtfsfeeds.s3.amazonaws.com/gtfslirr.zip",
  mnr: "https://rrgtfsfeeds.s3.amazonaws.com/gtfsmnr.zip",
  njt: "https://www.njtransit.com/rail_data.zip",
};

export interface ScheduledDeparture {
  /** Departure, seconds after midnight of the service day (can pass 24h). */
  t: number;
  service: string;
  route: string;
  direction: number;
  /** stop_id where the trip ends. */
  last: string;
}

export interface UpcomingDeparture extends ScheduledDeparture {
  minutes: number;
  /** Departure as epoch seconds. */
  at: number;
}

interface Loaded {
  byStop: Map<string, ScheduledDeparture[]>;
  /** YYYYMMDD → services running that day. */
  servicesOn: Map<string, Set<string>>;
  /** stop_id → [lat, lon], when the file has stops.txt. */
  stops: Map<string, [number, number]>;
  /** route_id → route_short_name, when the file has routes.txt. */
  routeNames: Map<string, string>;
  loadedAt: number;
}

const DAYS_KEPT = 4; // yesterday (after-midnight trips) through two days ahead
const REFRESH_MS = 24 * 3600_000;
const RETRY_MS = 30 * 60_000;

const loaded = new Map<ScheduleSystem, Loaded>();
const loading = new Map<ScheduleSystem, Promise<void>>();
const lastFailure = new Map<ScheduleSystem, number>();

/** Split one CSV line, honoring double quotes. */
export function splitCsv(line: string): string[] {
  if (line.indexOf('"') === -1) return line.split(",");
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++; } else quoted = false;
      } else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { out.push(cur); cur = ""; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}

/** Walk a CSV file row by row without building an array of every line. */
function eachRow(text: string, fn: (get: (col: string) => string) => void) {
  let pos = 0;
  let header: Record<string, number> | null = null;
  let cells: string[] = [];
  const get = (col: string) => {
    const i = header![col];
    return i === undefined ? "" : (cells[i] ?? "").trim();
  };
  while (pos < text.length) {
    let end = text.indexOf("\n", pos);
    if (end === -1) end = text.length;
    let line = text.slice(pos, end);
    pos = end + 1;
    if (line.endsWith("\r")) line = line.slice(0, -1);
    if (!line) continue;
    if (!header) {
      header = {};
      splitCsv(line.replace(/^\uFEFF/, "")).forEach((h, i) => { header![h.trim()] = i; });
      continue;
    }
    cells = splitCsv(line);
    fn(get);
  }
}

const etParts = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});

/** New York calendar date (YYYYMMDD) and seconds after midnight for an instant. */
export function easternClock(at: Date): { date: string; seconds: number } {
  const p: Record<string, string> = {};
  for (const part of etParts.formatToParts(at)) p[part.type] = part.value;
  return { date: `${p.year}${p.month}${p.day}`, seconds: +p.hour * 3600 + +p.minute * 60 + +p.second };
}

export function shiftDate(date: string, days: number): string {
  const d = new Date(Date.UTC(+date.slice(0, 4), +date.slice(4, 6) - 1, +date.slice(6, 8) + days));
  return `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}${String(d.getUTCDate()).padStart(2, "0")}`;
}

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

/** Build the in-memory timetable from the text of the GTFS files. */
export function buildSchedule(files: { trips: string; stopTimes: string; calendar?: string; calendarDates?: string; stops?: string; routes?: string }, today: string): Loaded {
  const dates = Array.from({ length: DAYS_KEPT }, (_, i) => shiftDate(today, i - 1));
  const servicesOn = new Map<string, Set<string>>(dates.map((d) => [d, new Set<string>()]));

  if (files.calendar) {
    eachRow(files.calendar, (get) => {
      for (const d of dates) {
        if (d < get("start_date") || d > get("end_date")) continue;
        const dow = new Date(Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8))).getUTCDay();
        if (get(WEEKDAYS[dow]) === "1") servicesOn.get(d)!.add(get("service_id"));
      }
    });
  }
  if (files.calendarDates) {
    eachRow(files.calendarDates, (get) => {
      const set = servicesOn.get(get("date"));
      if (!set) return;
      if (get("exception_type") === "1") set.add(get("service_id"));
      else if (get("exception_type") === "2") set.delete(get("service_id"));
    });
  }
  const wanted = new Set<string>();
  servicesOn.forEach((set) => set.forEach((s) => wanted.add(s)));

  const trips = new Map<string, { service: string; route: string; direction: number }>();
  eachRow(files.trips, (get) => {
    const service = get("service_id");
    if (!wanted.has(service)) return;
    trips.set(get("trip_id"), { service, route: get("route_id"), direction: parseInt(get("direction_id") || "0", 10) });
  });

  // Rows of one trip sit together and in stop order in these files, but the
  // last stop is tracked by stop_sequence so the result does not depend on it.
  const byStop = new Map<string, ScheduledDeparture[]>();
  const perTrip = new Map<string, { deps: ScheduledDeparture[]; lastSeq: number; last: string }>();
  eachRow(files.stopTimes, (get) => {
    const tripId = get("trip_id");
    const trip = trips.get(tripId);
    if (!trip) return;
    const stop = get("stop_id");
    const seq = parseInt(get("stop_sequence") || "0", 10);
    const time = get("departure_time") || get("arrival_time");
    const [h, m, s] = time.split(":").map(Number);
    if (!stop || !Number.isFinite(h) || !Number.isFinite(m)) return;
    let entry = perTrip.get(tripId);
    if (!entry) { entry = { deps: [], lastSeq: -1, last: "" }; perTrip.set(tripId, entry); }
    if (seq > entry.lastSeq) { entry.lastSeq = seq; entry.last = stop; }
    if (get("pickup_type") === "1") return; // drop-off only: nobody boards here
    const dep: ScheduledDeparture = { t: h * 3600 + m * 60 + (s || 0), service: trip.service, route: trip.route, direction: trip.direction, last: "" };
    entry.deps.push(dep);
    let list = byStop.get(stop);
    if (!list) { list = []; byStop.set(stop, list); }
    list.push(dep);
  });
  perTrip.forEach((entry) => { for (const d of entry.deps) d.last = entry.last; });
  byStop.forEach((list) => list.sort((a, b) => a.t - b.t));

  const stops = new Map<string, [number, number]>();
  if (files.stops) eachRow(files.stops, (get) => {
    const lat = parseFloat(get("stop_lat")), lon = parseFloat(get("stop_lon"));
    if (get("stop_id") && Number.isFinite(lat) && Number.isFinite(lon)) stops.set(get("stop_id"), [lat, lon]);
  });
  const routeNames = new Map<string, string>();
  if (files.routes) eachRow(files.routes, (get) => { routeNames.set(get("route_id"), get("route_short_name")); });

  return { byStop, servicesOn, stops, routeNames, loadedAt: Date.now() };
}

async function load(system: ScheduleSystem): Promise<void> {
  const AdmZip = (await import("adm-zip")).default;
  const res = await fetch(SOURCES[system], { redirect: "follow" });
  if (!res.ok) throw new Error(`${system} schedule download failed: ${res.status}`);
  const zip = new AdmZip(Buffer.from(await res.arrayBuffer()));
  const text = (name: string) => zip.getEntry(name)?.getData().toString("utf8");
  const trips = text("trips.txt");
  const stopTimes = text("stop_times.txt");
  if (!trips || !stopTimes) throw new Error(`${system} schedule file is missing trips or stop times`);
  const built = buildSchedule(
    { trips, stopTimes, calendar: text("calendar.txt"), calendarDates: text("calendar_dates.txt"), stops: text("stops.txt"), routes: text("routes.txt") },
    easternClock(new Date()).date,
  );
  loaded.set(system, built);
  let rows = 0;
  built.byStop.forEach((l) => { rows += l.length; });
  console.log(`[schedules] ${system}: ${rows} departures at ${built.byStop.size} stops`);
}

/** Start a download if the timetable is missing or a day old. Never throws. */
export function ensureSchedule(system: ScheduleSystem): void {
  const have = loaded.get(system);
  if (have && Date.now() - have.loadedAt < REFRESH_MS) return;
  if (loading.has(system)) return;
  if (Date.now() - (lastFailure.get(system) ?? 0) < RETRY_MS) return;
  const p = load(system)
    .catch((e) => {
      lastFailure.set(system, Date.now());
      console.warn(`[schedules] ${system}: ${(e as Error).message}`);
    })
    .finally(() => { loading.delete(system); });
  loading.set(system, p);
}

/** For tests and scripts: wait for the current download. */
export async function scheduleReady(system: ScheduleSystem): Promise<boolean> {
  ensureSchedule(system);
  await loading.get(system);
  return loaded.has(system);
}

/** Departures from one timetable, soonest first. Pure: used by the tests. */
export function upcomingFrom(
  data: Pick<Loaded, "byStop" | "servicesOn">,
  stopId: string,
  at: Date,
  keep: (d: ScheduledDeparture) => boolean,
  opts: { limit?: number; horizonMinutes?: number } = {},
): UpcomingDeparture[] {
  const list = data.byStop.get(stopId);
  if (!list) return [];
  const { limit = 12, horizonMinutes = 360 } = opts;
  const { date, seconds } = easternClock(at);
  const out: UpcomingDeparture[] = [];
  // Yesterday's service day covers trips after midnight; tomorrow's covers
  // the early trains when it is late at night.
  for (const offset of [-1, 0, 1]) {
    const services = data.servicesOn.get(shiftDate(date, offset));
    if (!services || services.size === 0) continue;
    const base = offset * 86400;
    for (const d of list) {
      const delta = d.t + base - seconds;
      if (delta < 0) continue;
      if (delta > horizonMinutes * 60) break;
      if (!services.has(d.service) || !keep(d)) continue;
      out.push({ ...d, minutes: Math.floor(delta / 60), at: Math.floor(at.getTime() / 1000) + delta });
    }
  }
  out.sort((a, b) => a.minutes - b.minutes);
  return out.slice(0, limit);
}

/** The timetable's stops and route names, once loaded. */
export function scheduleInfo(system: ScheduleSystem): Pick<Loaded, "stops" | "routeNames"> | null {
  ensureSchedule(system);
  return loaded.get(system) ?? null;
}

/** The stop with departures nearest to a point, within about 400 m. Null if none or not loaded. */
export function nearestScheduleStop(system: ScheduleSystem, lat: number, lon: number): string | null {
  ensureSchedule(system);
  const data = loaded.get(system);
  if (!data) return null;
  let best: string | null = null;
  let bestD = 0.004 ** 2;
  data.stops.forEach(([la, lo], id) => {
    if (!data.byStop.has(id)) return;
    const d = (la - lat) ** 2 + ((lo - lon) * 0.76) ** 2;
    if (d < bestD) { bestD = d; best = id; }
  });
  return best;
}

/** Upcoming scheduled departures at a stop; empty until the timetable loads. */
export function upcomingScheduled(
  system: ScheduleSystem,
  stopId: string,
  keep: (d: ScheduledDeparture) => boolean,
  opts: { limit?: number; horizonMinutes?: number; at?: Date } = {},
): UpcomingDeparture[] {
  ensureSchedule(system);
  const data = loaded.get(system);
  if (!data) return [];
  return upcomingFrom(data, stopId, opts.at ?? new Date(), keep, opts);
}

/**
 * Add scheduled times after the live ones. A scheduled time is only added when
 * it falls later than every live time (plus a gap), so a train the feed already
 * reports is not shown twice.
 */
export function mergeScheduled<T extends { minutes: number }>(
  live: T[],
  scheduled: T[],
  gapMinutes = 4,
): Array<T & { scheduled: boolean }> {
  const lastLive = live.length ? Math.max(...live.map((a) => a.minutes)) : -Infinity;
  return [
    ...live.map((a) => ({ ...a, scheduled: false })),
    ...scheduled.filter((s) => s.minutes > lastLive + gapMinutes).map((s) => ({ ...s, scheduled: true })),
  ].sort((a, b) => a.minutes - b.minutes);
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/**
 * Read a New York wall-clock time such as "30-Dec-2026 01:32:00 PM" as an
 * instant, whatever time zone the server itself runs in. Null if unreadable.
 */
export function parseEasternTime(text: string): Date | null {
  const m = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AP]M)?$/i.exec((text || "").trim());
  if (!m) return null;
  const month = MONTHS.indexOf(m[2].toLowerCase());
  if (month < 0) return null;
  let hour = +m[4];
  if (m[7]) hour = (hour % 12) + (m[7].toUpperCase() === "PM" ? 12 : 0);
  const wall = Date.UTC(+m[3], month, +m[1], hour, +m[5], +(m[6] || 0));
  // Find the instant whose New York clock reads `wall`: guess, measure, correct.
  let guess = wall;
  for (let i = 0; i < 2; i++) {
    const c = easternClock(new Date(guess));
    const shown = Date.UTC(+c.date.slice(0, 4), +c.date.slice(4, 6) - 1, +c.date.slice(6, 8)) + c.seconds * 1000;
    guess += wall - shown;
  }
  return new Date(guess);
}
