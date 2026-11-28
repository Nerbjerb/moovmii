// Resolve the weather location for the device making the request (identified by
// its device token). Any problem falls back to the default location.
import { eq } from "drizzle-orm";
import { db } from "./db";
import { devices, deviceOnboarding, deviceTiles, deviceFavorites, devicePreferences } from "@shared/authSchema";
import {
  weatherLocation, citibikeStationId, DEFAULT_WEATHER_LOCATION, type LatLon,
} from "@shared/weatherLocation";

let citibikeCoords: Record<string, LatLon> | null = null;

async function loadCitibikeCoords(): Promise<Record<string, LatLon>> {
  if (citibikeCoords) return citibikeCoords;
  const r = await fetch("https://gbfs.lyft.com/gbfs/2.3/bkn/en/station_information.json");
  if (!r.ok) return {};
  const data = (await r.json()) as any;
  citibikeCoords = Object.fromEntries(data.data.stations.map((s: any) => [s.station_id, { lat: s.lat, lon: s.lon }]));
  return citibikeCoords!;
}

export async function deviceWeatherLocation(token: string | undefined): Promise<LatLon> {
  if (!token) return DEFAULT_WEATHER_LOCATION;
  try {
    const [dev] = await db.select({ id: devices.id }).from(devices).where(eq(devices.deviceToken, token)).limit(1);
    if (!dev) return DEFAULT_WEATHER_LOCATION;
    const [address] = await db
      .select({ lat: deviceOnboarding.lat, lon: deviceOnboarding.lon })
      .from(deviceOnboarding).where(eq(deviceOnboarding.deviceId, dev.id)).limit(1);
    if (address?.lat != null && address?.lon != null) return weatherLocation(address, []);

    // No address: use the first stop shown, in tile, favorite, then row order.
    const tiles = await db.select().from(deviceTiles).where(eq(deviceTiles.deviceId, dev.id)).orderBy(deviceTiles.position);
    const favs = await db.select().from(deviceFavorites).where(eq(deviceFavorites.deviceId, dev.id)).orderBy(deviceFavorites.position);
    const prefs = await db.select().from(devicePreferences).where(eq(devicePreferences.deviceId, dev.id)).orderBy(devicePreferences.row);
    const stops = [...tiles, ...favs, ...prefs];
    const coords = stops.some((s) => citibikeStationId(s)) ? await loadCitibikeCoords() : {};
    return weatherLocation(null, stops, coords);
  } catch (e) {
    console.error("[weather] location lookup failed:", e);
    return DEFAULT_WEATHER_LOCATION;
  }
}
