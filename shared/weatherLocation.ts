// Where to look up weather for a device: its setup address, else the first
// transit stop it shows, else the original default. Rounded to roughly a mile
// so exact addresses never reach the weather service and neighbors share one
// lookup.
import { getStopId, pathStationCoords } from "./stopMetadata";
import { subwayStopCoords } from "./subwayStopCoords";

export type LatLon = { lat: number; lon: number };
export type StopRef = { line: string; stop: string };

export const DEFAULT_WEATHER_LOCATION: LatLon = { lat: 40.7614, lon: -73.9176 }; // Astoria

export const roundLocation = (l: LatLon): LatLon => ({
  lat: Math.round(l.lat * 100) / 100,
  lon: Math.round(l.lon * 100) / 100,
});

// Citibike items keep their station ids as JSON in `stop` ({slots:[{id}]} or {id}).
export function citibikeStationId(item: StopRef): string | null {
  if (item.line !== "CITIBIKE") return null;
  try {
    const v = JSON.parse(item.stop);
    return v?.id ?? v?.slots?.find((s: any) => s?.id)?.id ?? null;
  } catch {
    return null;
  }
}

export function stopLocation(item: StopRef, citibike: Record<string, LatLon> = {}): LatLon | null {
  const cb = citibikeStationId(item);
  if (cb) return citibike[cb] ?? null;
  if (item.line === "CITIBIKE" || item.line === "DRIVING") return null;
  if (item.line.startsWith("PATH")) {
    const c = pathStationCoords[item.stop];
    return c ? { lat: c[0], lon: c[1] } : null;
  }
  const id = getStopId(item.stop, item.line);
  const c = id ? subwayStopCoords[id] : undefined;
  return c ? { lat: c[0], lon: c[1] } : null;
}

export function weatherLocation(
  address: { lat?: number | null; lon?: number | null } | null | undefined,
  stops: StopRef[],
  citibike: Record<string, LatLon> = {},
): LatLon {
  if (address?.lat != null && address?.lon != null) return roundLocation({ lat: address.lat, lon: address.lon });
  for (const s of stops) {
    const l = stopLocation(s, citibike);
    if (l) return roundLocation(l);
  }
  return DEFAULT_WEATHER_LOCATION;
}
