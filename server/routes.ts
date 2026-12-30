import type { Express } from "express";
import { precipBadge } from "@shared/precipBadge";
import { deviceWeatherLocation } from "./deviceWeatherLocation";
import { createServer, type Server } from "http";
import { storage } from "./storage";
import { pool } from "./db";
import { upcomingScheduled, mergeScheduled, parseEasternTime, easternClock, scheduleInfo, nearestScheduleStop } from "./schedules";
import { railStopCoords } from "@shared/railStopCoords";
import { mapOWMCodeToIcon } from "@shared/weatherIconMapper";
import GtfsRealtimeBindings from "gtfs-realtime-bindings";
import { feedUrls, lineToFeedGroup, getSameColorLines, getStopId, getFeedUrlsForLines, njtStationCodeMap } from "@shared/stopMetadata";
import { insertKioskPreferenceSchema, insertKioskSettingsSchema } from "@shared/schema";
import { registerAccountRoutes, ensurePhoneEditSchema } from "./accountsRoutes";

// Per weather location: whether today's rain / snow has already begun. In
// memory only, so it resets if the server restarts mid-day.
const precipMemory = new Map<string, { day: string; rain: boolean; snow: boolean }>();
// Forecasts are reused for 10 minutes so nearby devices share one lookup.
const forecastCache = new Map<string, { at: number; data: any }>();
const FORECAST_TTL_MS = 10 * 60 * 1000;

export async function registerRoutes(app: Express): Promise<Server> {
  // Account / device / pairing routes (phone + tablet)
  // Database additions for editing on a phone; failure only affects that feature
  await ensurePhoneEditSchema().catch((e) => console.error("[schema] phone edit setup failed:", e));
  registerAccountRoutes(app);

  // Weather API route - current conditions and 3-hour forecast for the calling
  // device's location (X-Device-Token), else the default location.
  app.get("/api/weather", async (req, res) => {
    try {
      const apiKey = process.env.OPENWEATHERMAP_API_KEY;
      if (!apiKey) {
        return res.status(500).json({ error: "OpenWeatherMap API key not configured" });
      }

      const { lat, lon } = await deviceWeatherLocation(req.header("x-device-token")?.trim());
      const locationKey = `${lat},${lon}`;

      let data = forecastCache.get(locationKey);
      if (!data || Date.now() - data.at > FORECAST_TTL_MS) {
        // Fetch 5-day/3-hour forecast from OpenWeatherMap
        const response = await fetch(
          `https://api.openweathermap.org/data/2.5/forecast?lat=${lat}&lon=${lon}&appid=${apiKey}&units=imperial`
        );

        if (!response.ok) {
          const errorText = await response.text();
          console.error(`OpenWeatherMap API error (${response.status}): ${errorText}`);
          throw new Error(`OpenWeatherMap API error: ${response.statusText}`);
        }

        data = { at: Date.now(), data: await response.json() };
        forecastCache.set(locationKey, data);
      }
      return sendWeather(res, data.data, locationKey);
    } catch (error) {
      console.error("Error fetching weather:", error);
      res.status(500).json({ error: "Failed to fetch weather data" });
    }
  });

  function sendWeather(res: any, data: any, locationKey: string) {
      // Helper to get all NYC date/time parts from UTC timestamp
      const getNYCParts = (utcTimestamp: number) => {
        const formatter = new Intl.DateTimeFormat("en-US", {
          timeZone: "America/New_York",
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          hour12: false,
        });
        const parts = formatter.formatToParts(new Date(utcTimestamp));
        const partsMap: Record<string, string> = {};
        parts.forEach(p => {
          if (p.type !== 'literal') partsMap[p.type] = p.value;
        });
        return {
          year: parseInt(partsMap.year),
          month: parseInt(partsMap.month),
          day: parseInt(partsMap.day),
          hour: parseInt(partsMap.hour),
          minute: parseInt(partsMap.minute),
        };
      };

      // Helper to determine if it's day time in NYC (6 AM - 6 PM)
      const isDayTime = (utcTimestamp: number): boolean => {
        const parts = getNYCParts(utcTimestamp * 1000);
        return parts.hour >= 6 && parts.hour < 18;
      };

      // Helper to format time in NYC timezone
      const formatNYCTime = (utcTimestamp: number): string => {
        const parts = getNYCParts(utcTimestamp * 1000);
        const hour12 = parts.hour % 12 || 12;
        const ampm = parts.hour >= 12 ? "PM" : "AM";
        return `${hour12} ${ampm}`;
      };

      // Get current time in UTC
      const nowUTC = Date.now();

      // Find the first forecast that is (1) in the future, and (2) at a round hour in NYC time
      let currentForecast = data.list[0];

      for (const item of data.list) {
        const forecastTime = item.dt * 1000; // Convert to milliseconds
        const forecastNYC = getNYCParts(forecastTime);
        
        // Check if this forecast is in the future and at a round hour (minute = 0)
        const isFuture = forecastTime > nowUTC;
        const isRoundHour = forecastNYC.minute === 0;
        
        if (isFuture && isRoundHour) {
          currentForecast = item;
          break; // Take the first matching forecast (earliest in the future)
        }
      }

      // Check if any remaining forecast today has rain/drizzle/thunderstorm
      const todayNYC = getNYCParts(nowUTC);
      const rainToday = data.list.some((item: any) => {
        try {
          const forecastNYC = getNYCParts(item.dt * 1000);
          const isToday = forecastNYC.day === todayNYC.day && forecastNYC.month === todayNYC.month;
          const isFuture = item.dt * 1000 >= nowUTC;
          const weatherId = item.weather?.[0]?.id;
          const isRainy = weatherId != null && weatherId < 600; // 2xx thunderstorm, 3xx drizzle, 5xx rain
          return isToday && isFuture && isRainy;
        } catch (_e) { return false; }
      });

      const snowToday = data.list.some((item: any) => {
        try {
          const forecastNYC = getNYCParts(item.dt * 1000);
          const isToday = forecastNYC.day === todayNYC.day && forecastNYC.month === todayNYC.month;
          const isFuture = item.dt * 1000 >= nowUTC;
          const weatherId = item.weather?.[0]?.id;
          const isSnowy = weatherId != null && weatherId >= 600 && weatherId < 700; // 6xx snow
          return isToday && isFuture && isSnowy;
        } catch (_e) { return false; }
      });

      // Tile display badge: "Rain starting at 2PM" / "Rain ending at 8PM" (snow
      // likewise). The forecast only lists future blocks, so remember per day
      // that rain/snow has already begun. Additive: the row display keeps
      // using rainToday / snowToday above.
      const dayKey = `${todayNYC.year}-${todayNYC.month}-${todayNYC.day}`;
      let started = precipMemory.get(locationKey);
      if (!started || started.day !== dayKey) {
        started = { day: dayKey, rain: false, snow: false };
        precipMemory.set(locationKey, started);
      }
      const badge = precipBadge(
        data.list.map((item: any) => ({ dt: item.dt, weatherId: item.weather?.[0]?.id })),
        nowUTC,
        started,
      );
      if (badge?.phase === "ending") started[badge.kind] = true;

      // Format weather data for frontend
      const weatherData = {
        icon: mapOWMCodeToIcon(currentForecast.weather[0].id, isDayTime(currentForecast.dt)),
        temperature: `${Math.round(currentForecast.main.temp)}°`,
        description: currentForecast.weather[0].main,
        rainToday,
        snowToday,
        precipBadge: badge ? { kind: badge.kind, phase: badge.phase, text: badge.text } : null,
      };

      res.json(weatherData);
  }

  // Subway API route - fetches real-time N/W train arrivals at Broadway-Astoria
  app.get("/api/subway", async (req, res) => {
    try {
      // Fetch GTFS-realtime feed for NQRW lines (no API key required)
      const response = await fetch(
        "https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/nyct%2Fgtfs-nqrw"
      );

      if (!response.ok) {
        const errorText = await response.text();
        console.error(`MTA API error (${response.status}): ${errorText}`);
        return res.status(502).json({ 
          error: "Failed to fetch MTA data", 
          details: `Upstream returned ${response.status}` 
        });
      }

      // Decode Protocol Buffer data
      const buffer = await response.arrayBuffer();
      const feed = GtfsRealtimeBindings.transit_realtime.FeedMessage.decode(
        new Uint8Array(buffer)
      );

      // Broadway-Astoria stop IDs (R05N = Northbound, R05S = Southbound)
      const BROADWAY_ASTORIA_NORTH = "R05N";
      const BROADWAY_ASTORIA_SOUTH = "R05S";

      // Track arrivals by direction (merge N and W trains)
      const northboundArrivals: { 
        line: string; 
        minutes: number; 
        headsign: string;
      }[] = [];
      const southboundArrivals: { 
        line: string; 
        minutes: number; 
        headsign: string;
      }[] = [];

      const now = Math.floor(Date.now() / 1000); // Current time in seconds

      // Process each entity in the feed
      for (const entity of feed.entity) {
        if (!entity.tripUpdate) continue;

        const trip = entity.tripUpdate.trip;
        const routeId = trip?.routeId;

        // Filter for N and W trains only
        if (routeId !== "N" && routeId !== "W") continue;

        // Get trip headsign if available (accessing as any since types may vary)
        const tripHeadsign = (trip as any)?.tripHeadsign || '';

        // Process stop time updates
        for (const stopTimeUpdate of entity.tripUpdate.stopTimeUpdate || []) {
          const stopId = stopTimeUpdate.stopId;
          const arrival = stopTimeUpdate.arrival;

          if (!arrival?.time) continue;

          const arrivalTime = typeof arrival.time === 'number' 
            ? arrival.time 
            : Number(arrival.time);
          const minutesUntil = Math.floor((arrivalTime - now) / 60);

          // Include trains arriving now (0 minutes) and future arrivals
          if (minutesUntil < 0) continue;

          // Categorize by direction, mixing N and W trains
          if (stopId === BROADWAY_ASTORIA_NORTH) {
            northboundArrivals.push({ 
              line: routeId, 
              minutes: minutesUntil,
              headsign: tripHeadsign,
            });
          } else if (stopId === BROADWAY_ASTORIA_SOUTH) {
            southboundArrivals.push({ 
              line: routeId, 
              minutes: minutesUntil,
              headsign: tripHeadsign,
            });
          }
        }
      }

      // Sort by arrival time and take first 3 trains per direction
      northboundArrivals.sort((a, b) => a.minutes - b.minutes);
      southboundArrivals.sort((a, b) => a.minutes - b.minutes);

      const uptownData = northboundArrivals.slice(0, 3);
      const downtownData = southboundArrivals.slice(0, 3);

      // Terminal info for N/W trains at Broadway-Astoria
      const getTerminalInfo = (data: typeof uptownData, direction: "Uptown" | "Downtown") => {
        const line = data[0]?.line || "N";
        if (direction === "Uptown") {
          return { borough: "Queens", station: "Astoria-Ditmars Blvd" };
        } else {
          // Downtown - N goes to Coney Island (Brooklyn), W goes to Whitehall (Manhattan)
          if (line === "W") {
            return { borough: "Manhattan", station: "Whitehall St-South Ferry" };
          }
          return { borough: "Brooklyn", station: "Coney Island-Stillwell Av" };
        }
      };

      // Format response matching SubwayArrival schema
      // Use the first train's line for the main display
      const uptownTerminal = getTerminalInfo(uptownData, "Uptown");
      const downtownTerminal = getTerminalInfo(downtownData, "Downtown");
      
      const subwayData = [
        {
          direction: "Uptown",
          line: uptownData[0]?.line || "N",
          destination: uptownTerminal.borough,
          subtitle: uptownTerminal.station,
          arrivalMinutes: uptownData.map(a => a.minutes),
          arrivalLines: uptownData.map(a => a.line),
        },
        {
          direction: "Downtown",
          line: downtownData[0]?.line || "N",
          destination: downtownTerminal.borough,
          subtitle: downtownTerminal.station,
          arrivalMinutes: downtownData.map(a => a.minutes),
          arrivalLines: downtownData.map(a => a.line),
        },
      ];

      res.json(subwayData);
    } catch (error) {
      console.error("Error fetching subway data:", error);
      const errorMessage = error instanceof Error ? error.message : "Unknown error";
      res.status(500).json({ 
        error: "Failed to fetch subway data",
        details: errorMessage
      });
    }
  });

  // Version endpoint for the kiosk auto-updater: devices poll this every
  // minute and reload when the served bundle changes (a deploy) or when the
  // FORCE_RELOAD env var is changed in Render (a manual fleet-wide refresh)
  let servedBundle = "";
  try {
    const fs = await import("fs");
    const path = await import("path");
    const idx = fs.readFileSync(path.resolve(import.meta.dirname, "public", "index.html"), "utf-8");
    servedBundle = idx.match(/\/assets\/index-[^"]+\.js/)?.[0] ?? "";
  } catch {} // dev mode has no built index.html
  app.get("/api/version", (_req, res) => {
    res.json({ bundle: servedBundle, epoch: process.env.FORCE_RELOAD || "" });
  });

  // Latest Android app release, for self-update. Each release carries a small
  // shell-version.json asset ({ versionCode, versionName, tag }); releases
  // without one (v1, v1.1) simply report "nothing newer".
  let shellLatest: { at: number; value: { versionCode: number; versionName: string; tag: string } } | null = null;
  app.get("/api/shell/latest", async (_req, res) => {
    const none = { versionCode: 0, versionName: "", tag: "" };
    // Local testing: SHELL_LATEST_JSON='{"versionCode":4,"versionName":"1.3","tag":"shell-test"}'
    if (process.env.SHELL_LATEST_JSON) return res.json(JSON.parse(process.env.SHELL_LATEST_JSON));
    try {
      if (!shellLatest || Date.now() - shellLatest.at > 10 * 60 * 1000) {
        const r = await fetch("https://github.com/Nerbjerb/moovmii/releases/latest/download/shell-version.json");
        const j = r.ok ? ((await r.json()) as any) : null;
        const ok = j && Number.isInteger(j.versionCode) && typeof j.tag === "string" && /^[A-Za-z0-9._-]{1,60}$/.test(j.tag);
        shellLatest = { at: Date.now(), value: ok ? { versionCode: j.versionCode, versionName: String(j.versionName ?? ""), tag: j.tag } : none };
      }
      res.json(shellLatest.value);
    } catch {
      res.json(shellLatest?.value ?? none);
    }
  });

  // APK downloads: redirect to GitHub Release assets — the shell APKs are too
  // large for the git repo (>100MB), so releases host the binaries and this
  // route keeps a stable app.moovmii.com/downloads/... URL for tablets/QR provisioning
  // The file is streamed through this server, not redirected: GitHub's
  // certificate chain (Let's Encrypt / ISRG roots since 2026-12-27) is not
  // trusted by the old Android on the tablets, so a redirect to github.com
  // ends in a certificate error there.
  app.get(["/downloads/:file", "/download/:file"], async (req, res) => {
    const file = req.params.file;
    if (!/^[A-Za-z0-9._-]{1,80}$/.test(file)) return res.status(400).send("Bad file name");
    const upstreamAbort = new AbortController();
    res.on("close", () => upstreamAbort.abort());
    try {
      const headers: Record<string, string> = {};
      if (typeof req.headers.range === "string") headers.Range = req.headers.range;
      const r = await fetch(`https://github.com/Nerbjerb/moovmii/releases/latest/download/${file}`, {
        headers,
        signal: upstreamAbort.signal,
      });
      if (!r.ok || !r.body) return res.status(r.status === 404 ? 404 : 502).send("Download not available");
      res.status(r.status);
      for (const h of ["content-length", "content-range", "accept-ranges", "etag", "last-modified"]) {
        const v = r.headers.get(h);
        if (v) res.setHeader(h, v);
      }
      res.setHeader("Content-Type", file.endsWith(".apk") ? "application/vnd.android.package-archive" : (r.headers.get("content-type") || "application/octet-stream"));
      res.setHeader("Content-Disposition", `attachment; filename="${file}"`);
      res.setHeader("Cache-Control", "no-store");
      const { Readable } = await import("stream");
      Readable.fromWeb(r.body as any).on("error", () => res.destroy()).pipe(res);
    } catch (err) {
      if (!res.headersSent) res.status(502).send("Download not available");
      else res.destroy();
    }
  });

  // Bare /downloads: a zero-JS listing page — must render on the ancient
  // stock browsers of the tablets being provisioned (GitHub's release page won't)
  app.get(["/downloads", "/download"], (_req, res) => {
    res.type("html").send(`<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>moovmii Downloads</title>
<style>body{font-family:Helvetica,Arial,sans-serif;background:#0b0b0b;color:#fff;margin:0;padding:32px}
h1{font-size:22px}a{display:block;background:#2D2C31;color:#FFD200;text-decoration:none;padding:16px;border-radius:8px;margin:10px 0;font-size:16px}
p{color:#888;font-size:13px}</style></head>
<body><h1>moovmii Kiosk Downloads</h1>
<a href="/downloads/app-armeabi-v7a-debug.apk">Kiosk shell &mdash; 32-bit ARM (armeabi-v7a)</a>
</body></html>`);
  });

  // Preferences API - Get all preferences for a kiosk
  app.get("/api/preferences", async (req, res) => {
    try {
      const kioskId = (req.query.kioskId as string) || "default";
      const preferences = await storage.getKioskPreferences(kioskId);
      res.json(preferences);
    } catch (error) {
      console.error("Error fetching preferences:", error);
      res.status(500).json({ error: "Failed to fetch preferences" });
    }
  });

  // Preferences API - Set a row preference
  app.post("/api/preferences", async (req, res) => {
    try {
      const parsed = insertKioskPreferenceSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: "Invalid preference data", details: parsed.error });
      }
      const preference = await storage.setKioskPreference(parsed.data);
      res.json(preference);
    } catch (error) {
      console.error("Error saving preference:", error);
      res.status(500).json({ error: "Failed to save preference" });
    }
  });

  // Preferences API - Delete a row preference
  app.delete("/api/preferences/:row", async (req, res) => {
    try {
      const kioskId = (req.query.kioskId as string) || "default";
      const row = parseInt(req.params.row, 10);
      await storage.deleteKioskPreference(kioskId, row);
      res.json({ success: true });
    } catch (error) {
      console.error("Error deleting preference:", error);
      res.status(500).json({ error: "Failed to delete preference" });
    }
  });

  // Favorites API - Get starred rows for a kiosk
  app.get("/api/favorites", async (req, res) => {
    try {
      const kioskId = (req.query.kioskId as string) || "default";
      const favorites = await storage.getKioskFavorites(kioskId);
      res.json(favorites);
    } catch (error) {
      console.error("Error fetching favorites:", error);
      res.status(500).json({ error: "Failed to fetch favorites" });
    }
  });

  // Favorites API - Toggle a saved row config in the favorites pool
  app.post("/api/favorites/toggle", async (req, res) => {
    try {
      const { kioskId, line, stop, direction } = req.body as {
        kioskId?: string; line?: string; stop?: string; direction?: string;
      };
      if (!line || !stop || !direction) {
        return res.status(400).json({ error: "line, stop and direction required" });
      }
      const result = await storage.toggleKioskFavorite(kioskId || "default", { line, stop, direction } as any);
      res.json(result);
    } catch (error) {
      console.error("Error toggling favorite:", error);
      res.status(500).json({ error: "Failed to toggle favorite" });
    }
  });

  // Settings API - Get kiosk settings
  app.get("/api/settings", async (req, res) => {
    try {
      const kioskId = (req.query.kioskId as string) || "default";
      const settings = await storage.getKioskSettings(kioskId);
      res.json(settings);
    } catch (error) {
      console.error("Error fetching settings:", error);
      res.status(500).json({ error: "Failed to fetch settings" });
    }
  });

  // Settings API - Update kiosk settings
  app.post("/api/settings", async (req, res) => {
    try {
      const parsed = insertKioskSettingsSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: "Invalid settings data", details: parsed.error });
      }
      const settings = await storage.setKioskSettings(parsed.data);
      res.json(settings);
    } catch (error) {
      console.error("Error saving settings:", error);
      res.status(500).json({ error: "Failed to save settings" });
    }
  });

  // Dynamic subway arrivals API - fetches arrivals for any station
  app.get("/api/subway/arrivals", async (req, res) => {
    try {
      const { stopId, direction, lines, line } = req.query;

      if (!stopId || !direction || !lines) {
        return res.status(400).json({ 
          error: "Missing required parameters: stopId, direction, lines" 
        });
      }

      const lineList = (lines as string).split(",");
      
      // Check if this is a commuter rail (LIRR or Metro-North)
      const isLIRR = lineList.some(l => l.startsWith("LIRR"));
      const isMNR = lineList.some(l => l.startsWith("MNR"));
      const isCommuterRail = isLIRR || isMNR;
      // Metro-North items store "Downtown" for trains toward Grand Central;
      // LIRR items store "Uptown" for trains toward Manhattan.
      const wantInbound = isMNR ? direction === "Downtown" : direction === "Uptown";
      
      // LIRR and Metro-North don't use N/S suffixes
      let fullStopId: string;
      if (isCommuterRail) {
        fullStopId = stopId as string;
      } else {
        const directionSuffix = direction === "Uptown" ? "N" : "S";
        fullStopId = `${stopId}${directionSuffix}`;
      }

      // Get all same-color lines for merging (don't merge LIRR/MNR branches)
      const allLines = new Set<string>();
      for (const line of lineList) {
        if (isCommuterRail) {
          // Don't merge LIRR/MNR branches - each is separate
          allLines.add(line);
        } else {
          const sameColorLines = getSameColorLines(line);
          sameColorLines.forEach(l => allLines.add(l));
        }
      }
      const linesToFetch = Array.from(allLines);

      // Determine which feeds to fetch
      const feedUrlsToFetch = getFeedUrlsForLines(linesToFetch);
      
      if (feedUrlsToFetch.length === 0) {
        return res.status(400).json({ error: "No feeds available for the specified lines" });
      }

      // Fetch all feeds in parallel
      const feedPromises = feedUrlsToFetch.map(async (url) => {
        try {
          const response = await fetch(url);
          if (!response.ok) {
            console.warn(`Failed to fetch feed ${url}: ${response.status}`);
            return null;
          }
          const buffer = await response.arrayBuffer();
          return GtfsRealtimeBindings.transit_realtime.FeedMessage.decode(
            new Uint8Array(buffer)
          );
        } catch (err) {
          console.warn(`Error fetching feed ${url}:`, err);
          return null;
        }
      });

      const feeds = (await Promise.all(feedPromises)).filter(Boolean);

      if (feeds.length === 0) {
        return res.status(502).json({ error: "Failed to fetch any MTA feeds" });
      }

      const now = Math.floor(Date.now() / 1000);

      // Check for stale feeds — LIRR GTFS-RT is known to go stale on weekends
      if (isCommuterRail) {
        for (const feed of feeds) {
          if (!feed) continue;
          const feedTimestamp = Number(feed.header?.timestamp);
          if (feedTimestamp && (now - feedTimestamp) > 1800) {
            const ageMinutes = Math.round((now - feedTimestamp) / 60);
            console.warn(`[Feed Warning] ${isLIRR ? 'LIRR' : 'MNR'} feed is stale: last updated ${ageMinutes} minutes ago (${new Date(feedTimestamp * 1000).toISOString()})`);
          }
        }
      }

      // Collect arrivals from all feeds
      const arrivals: {
        line: string;
        minutes: number;
        at?: number;
        headsign: string;
        terminal?: string;
      }[] = [];

      // Map internal branch IDs to GTFS route IDs for LIRR/MNR
      const branchToGtfsRoute: Record<string, string> = {
        "LIRR-1": "1", "LIRR-2": "2", "LIRR-3": "3", "LIRR-4": "4", "LIRR-5": "5",
        "LIRR-6": "6", "LIRR-7": "7", "LIRR-8": "8", "LIRR-9": "9", "LIRR-10": "10",
        "MNR-1": "1", "MNR-2": "2", "MNR-3": "3", "MNR-4": "4", "MNR-5": "5", "MNR-6": "6",
      };

      // For LIRR debug: collect a sample of what's in the feed
      if (isCommuterRail && isLIRR) {
        const sampleRouteIds = new Set<string>();
        const sampleDirIds = new Set<string>();
        for (const feed of feeds) {
          if (!feed) continue;
          for (const entity of feed.entity.slice(0, 30)) {
            if (!entity.tripUpdate) continue;
            const t = entity.tripUpdate.trip;
            if (t?.routeId) sampleRouteIds.add(t.routeId);
            const d = (t as any)?.directionId;
            if (d !== undefined) sampleDirIds.add(String(d));
            // Sample a stop ID from the first stop time update
            const stu = entity.tripUpdate.stopTimeUpdate?.[0];
            if (stu?.stopId && sampleRouteIds.size <= 3) {
              console.log(`[LIRR Debug] routeId=${t?.routeId} dirId=${d} firstStop=${stu.stopId}`);
            }
          }
          break;
        }
        console.log(`[LIRR Debug] routeIds in feed (first 30 entities): ${[...sampleRouteIds].join(',')}`);
        console.log(`[LIRR Debug] directionIds in feed: ${[...sampleDirIds].join(',')}`);
        console.log(`[LIRR Debug] Searching for routeId=${branchToGtfsRoute[linesToFetch[0]]} stopId=${fullStopId} direction=${direction} (requestedDirId=${direction === "Uptown" ? 1 : 0})`);
      }

      // For MNR debug: collect a sample of what's in the feed
      if (isCommuterRail && isMNR) {
        const sampleRouteIds = new Set<string>();
        const sampleDirIds = new Set<string>();
        for (const feed of feeds) {
          if (!feed) continue;
          for (const entity of feed.entity.slice(0, 50)) {
            if (!entity.tripUpdate) continue;
            const t = entity.tripUpdate.trip;
            if (t?.routeId) sampleRouteIds.add(t.routeId);
            const d = (t as any)?.directionId;
            if (d !== undefined) sampleDirIds.add(String(d));
            const stu = entity.tripUpdate.stopTimeUpdate?.[0];
            if (stu?.stopId && sampleRouteIds.size <= 5) {
              console.log(`[MNR Debug] routeId=${t?.routeId} dirId=${d} firstStop=${stu.stopId}`);
            }
          }
          break;
        }
        console.log(`[MNR Debug] routeIds in feed (first 50 entities): ${[...sampleRouteIds].join(',')}`);
        console.log(`[MNR Debug] directionIds in feed: ${[...sampleDirIds].join(',')}`);
        console.log(`[MNR Debug] Searching for routeId=${branchToGtfsRoute[linesToFetch[0]]} stopId=${fullStopId} direction=${direction} (requestedDirId=${direction === "Uptown" ? 1 : 0})`);
      }

      for (const feed of feeds) {
        if (!feed) continue;

        for (const entity of feed.entity) {
          if (!entity.tripUpdate) continue;

          const trip = entity.tripUpdate.trip;
          const routeId = trip?.routeId;

          if (!routeId) continue;

          // For commuter rail, map our branch IDs to GTFS route IDs
          let matchesLine = false;
          let matchedLine = "";

          if (isCommuterRail) {
            if (wantInbound) {
              // Inbound: merge every branch serving this stop — riders at a hub
              // like Jamaica want the next train into the city regardless of
              // branch. Reverse-map the GTFS route to our internal branch ID so
              // each arrival is labeled with its actual branch.
              const internalId = `${isLIRR ? "LIRR" : "MNR"}-${routeId}`;
              if (branchToGtfsRoute[internalId] === routeId) {
                matchesLine = true;
                matchedLine = internalId;
              }
            } else {
              // Outbound: branches diverge, keep only the selected branch
              for (const line of linesToFetch) {
                const gtfsRouteId = branchToGtfsRoute[line];
                if (gtfsRouteId && routeId === gtfsRouteId) {
                  matchesLine = true;
                  matchedLine = line; // Keep our internal ID (LIRR-1, MNR-1, etc.)
                  break;
                }
              }
            }
          } else {
            // Subway - direct match (SIR uses "SI" in GTFS)
            if (routeId === "SI" && linesToFetch.includes("SIR")) {
              matchesLine = true;
              matchedLine = "SIR";
            } else {
              matchesLine = linesToFetch.includes(routeId);
              matchedLine = routeId;
            }
          }

          if (!matchesLine) continue;

          const tripHeadsign = (trip as any)?.tripHeadsign || '';
          
          // For LIRR/MNR, filter by direction using GTFS direction_id
          // direction_id: 0 = Outbound (away from Manhattan), 1 = Inbound (to Manhattan)
          if (isCommuterRail) {
            if (isMNR) {
              // The Metro-North feed carries no direction_id, so work it out
              // from where the train ends: nearer Grand Central than this
              // station means it is heading in, farther means heading out.
              const stus = entity.tripUpdate.stopTimeUpdate || [];
              const lastStop = stus.length ? String(stus[stus.length - 1].stopId || "") : "";
              const here = railStopCoords.mnr[fullStopId];
              const end = railStopCoords.mnr[lastStop];
              const gct = railStopCoords.mnr["1"];
              if (!lastStop || lastStop === fullStopId) continue; // ends here: nobody boards
              if (here && end && gct) {
                const d2 = (p: [number, number]) => (p[0] - gct[0]) ** 2 + ((p[1] - gct[1]) * 0.76) ** 2;
                const tripInbound = d2(end) < d2(here);
                if (tripInbound !== wantInbound) continue;
              }
            } else {
              const tripDirectionId = (trip as any)?.directionId;
              const requestedDirectionId = wantInbound ? 1 : 0;
              if (tripDirectionId !== undefined && tripDirectionId !== requestedDirectionId) {
                continue;
              }
            }
          }

          // LIRR inbound: Manhattan-bound trains only — terminal must be Penn
          // Station (237) or Grand Central Madison (349); excludes Atlantic
          // Terminal (Brooklyn) trains
          let tripTerminal = "";
          if (isLIRR && direction === "Uptown") {
            const stus = entity.tripUpdate.stopTimeUpdate || [];
            tripTerminal = stus.length ? String(stus[stus.length - 1].stopId || "") : "";
            // Trains on the branch the rider picked are kept wherever they
            // end (Oyster Bay and West Hempstead trains mostly end at Jamaica
            // or Atlantic Terminal); other branches only when Manhattan-bound.
            const manhattan = tripTerminal === "237" || tripTerminal === "349";
            if (!manhattan && !linesToFetch.includes(matchedLine)) continue;
          }

          for (const stopTimeUpdate of entity.tripUpdate.stopTimeUpdate || []) {
            const stopIdFromFeed = stopTimeUpdate.stopId;
            const arrival = stopTimeUpdate.arrival;
            const departure = stopTimeUpdate.departure;

            if (!arrival?.time && !departure?.time) continue;

            // Check if this stop matches our target
            if (stopIdFromFeed !== fullStopId) {
              if (isLIRR && arrivals.length === 0) {
                console.log(`[LIRR Debug] Stop mismatch: feed=${stopIdFromFeed}, looking for=${fullStopId} (route ${routeId})`);
              }
              if (isMNR && arrivals.length === 0) {
                console.log(`[MNR Debug] Stop mismatch: feed=${stopIdFromFeed}, looking for=${fullStopId} (route ${routeId})`);
              }
              continue;
            }

            const rawTime = arrival?.time ?? departure?.time;
            const arrivalTime = typeof rawTime === 'number'
              ? rawTime
              : Number(rawTime);
            const minutesUntil = Math.floor((arrivalTime - now) / 60);

            if (minutesUntil < 0) continue;

            arrivals.push({
              line: matchedLine,
              minutes: minutesUntil,
              at: arrivalTime,
              headsign: tripHeadsign,
              terminal: tripTerminal || undefined,
            });
          }
        }
      }

      // Sort by arrival time. Return a deep list (not just 3) so the client's
      // commute-time filter can still surface catchable trains on frequent
      // services instead of blanking when the nearest few are all too soon.
      arrivals.sort((a, b) => a.minutes - b.minutes);

      // LIRR and Metro-North: fill in after the live times from the published
      // timetable, using the same branch and direction rules as above.
      let withSchedule: Array<(typeof arrivals)[number] & { scheduled: boolean }> = arrivals.map((a) => ({ ...a, scheduled: false }));
      if (isCommuterRail) {
        // The railroad feeds sometimes list one train twice.
        for (let i = arrivals.length - 1; i > 0; i--) {
          if (arrivals[i].minutes === arrivals[i - 1].minutes && arrivals[i].line === arrivals[i - 1].line) arrivals.splice(i, 1);
        }
        const system = isLIRR ? "lirr" : "mnr";
        const prefix = isLIRR ? "LIRR" : "MNR";
        const gct = railStopCoords.mnr["1"];
        const here = railStopCoords.mnr[fullStopId];
        const d2 = (p: [number, number]) => (p[0] - gct[0]) ** 2 + ((p[1] - gct[1]) * 0.76) ** 2;
        const scheduled = upcomingScheduled(system, fullStopId, (d) => {
          if (!d.last || d.last === fullStopId) return false;
          const internal = `${prefix}-${d.route}`;
          if (branchToGtfsRoute[internal] !== d.route) return false;
          const picked = linesToFetch.includes(internal);
          if (isMNR) {
            const end = railStopCoords.mnr[d.last];
            if (!here || !end) return false;
            if ((d2(end) < d2(here)) !== wantInbound) return false;
            return wantInbound || picked;
          }
          if (d.direction !== (wantInbound ? 1 : 0)) return false;
          if (!wantInbound) return picked;
          return picked || d.last === "237" || d.last === "349";
        }).map((d) => ({
          line: `${prefix}-${d.route}`,
          minutes: d.minutes,
          at: d.at,
          headsign: "",
          terminal: isLIRR && wantInbound ? d.last : undefined,
        }));
        withSchedule = mergeScheduled(arrivals, scheduled);
      }
      const topArrivals = withSchedule.slice(0, 12);

      // Terminal station names with their boroughs
      const terminalStations: Record<string, Record<string, { station: string; borough: string }>> = {
        "Uptown": {
          "A": { station: "Inwood-207 St", borough: "Manhattan" },
          "C": { station: "168 St", borough: "Manhattan" },
          "E": { station: "Jamaica Center", borough: "Queens" },
          "1": { station: "Van Cortlandt Park-242 St", borough: "Bronx" },
          "2": { station: "Wakefield-241 St", borough: "Bronx" },
          "3": { station: "Harlem-148 St", borough: "Manhattan" },
          "4": { station: "Woodlawn", borough: "Bronx" },
          "5": { station: "Eastchester-Dyre Av", borough: "Bronx" },
          "6": { station: "Pelham Bay Park", borough: "Bronx" },
          "7": { station: "Flushing-Main St", borough: "Queens" },
          "N": { station: "Astoria-Ditmars Blvd", borough: "Queens" },
          "Q": { station: "96 St", borough: "Manhattan" },
          "R": { station: "Forest Hills-71 Av", borough: "Queens" },
          "W": { station: "Astoria-Ditmars Blvd", borough: "Queens" },
          "B": { station: "145 St", borough: "Manhattan" },
          "D": { station: "Norwood-205 St", borough: "Bronx" },
          "F": { station: "Jamaica-179 St", borough: "Queens" },
          "M": { station: "Forest Hills-71 Av", borough: "Queens" },
          "G": { station: "Court Sq", borough: "Queens" },
          "J": { station: "Jamaica Center", borough: "Queens" },
          "Z": { station: "Jamaica Center", borough: "Queens" },
          "L": { station: "8 Av", borough: "Manhattan" },
          // LIRR Branches - Westbound/Inbound (to Penn Station); Uptown = Inbound for LIRR
          "LIRR-1": { station: "Penn Station", borough: "Manhattan" },
          "LIRR-2": { station: "Penn Station", borough: "Manhattan" },
          "LIRR-3": { station: "Penn Station", borough: "Manhattan" },
          "LIRR-4": { station: "Penn Station", borough: "Manhattan" },
          "LIRR-5": { station: "Penn Station", borough: "Manhattan" },
          "LIRR-6": { station: "Penn Station", borough: "Manhattan" },
          "LIRR-7": { station: "Penn Station", borough: "Manhattan" },
          "LIRR-8": { station: "Penn Station", borough: "Manhattan" },
          "LIRR-9": { station: "Penn Station", borough: "Manhattan" },
          "LIRR-10": { station: "Penn Station", borough: "Manhattan" },
          // Metro-North Lines - Northbound
          "MNR-1": { station: "Poughkeepsie", borough: "Hudson Valley" },
          "MNR-2": { station: "Wassaic", borough: "Hudson Valley" },
          "MNR-3": { station: "New Haven", borough: "Connecticut" },
          "MNR-4": { station: "New Canaan", borough: "Connecticut" },
          "MNR-5": { station: "Danbury", borough: "Connecticut" },
          "MNR-6": { station: "Waterbury", borough: "Connecticut" },
          // Staten Island Railway
          "SIR": { station: "St George", borough: "Manhattan" },
        },
        "Downtown": {
          "A": { station: "Far Rockaway", borough: "Queens" },
          "C": { station: "Euclid Av", borough: "Brooklyn" },
          "E": { station: "World Trade Center", borough: "Manhattan" },
          "1": { station: "South Ferry", borough: "Manhattan" },
          "2": { station: "Flatbush Av-Brooklyn College", borough: "Brooklyn" },
          "3": { station: "New Lots Av", borough: "Brooklyn" },
          "4": { station: "Crown Hts-Utica Av", borough: "Brooklyn" },
          "5": { station: "Flatbush Av-Brooklyn College", borough: "Brooklyn" },
          "6": { station: "Brooklyn Bridge-City Hall", borough: "Manhattan" },
          "7": { station: "34 St-Hudson Yards", borough: "Manhattan" },
          "N": { station: "Coney Island-Stillwell Av", borough: "Brooklyn" },
          "Q": { station: "Coney Island-Stillwell Av", borough: "Brooklyn" },
          "R": { station: "Bay Ridge-95 St", borough: "Brooklyn" },
          "W": { station: "Whitehall St-South Ferry", borough: "Manhattan" },
          "B": { station: "Brighton Beach", borough: "Brooklyn" },
          "D": { station: "Coney Island-Stillwell Av", borough: "Brooklyn" },
          "F": { station: "Coney Island-Stillwell Av", borough: "Brooklyn" },
          "M": { station: "Middle Village-Metropolitan Av", borough: "Queens" },
          "G": { station: "Church Av", borough: "Brooklyn" },
          "J": { station: "Broad St", borough: "Manhattan" },
          "Z": { station: "Broad St", borough: "Manhattan" },
          "L": { station: "Canarsie-Rockaway Pkwy", borough: "Brooklyn" },
          // LIRR Branches - Eastbound/Outbound; Downtown = Outbound for LIRR
          "LIRR-1": { station: "Babylon", borough: "Long Island" },
          "LIRR-2": { station: "Hempstead", borough: "Long Island" },
          "LIRR-3": { station: "Oyster Bay", borough: "Long Island" },
          "LIRR-4": { station: "Ronkonkoma", borough: "Long Island" },
          "LIRR-5": { station: "Montauk", borough: "Long Island" },
          "LIRR-6": { station: "Long Beach", borough: "Long Island" },
          "LIRR-7": { station: "Far Rockaway", borough: "Queens" },
          "LIRR-8": { station: "West Hempstead", borough: "Long Island" },
          "LIRR-9": { station: "Port Washington", borough: "Long Island" },
          "LIRR-10": { station: "Port Jefferson", borough: "Long Island" },
          // Metro-North Lines - Southbound (to Grand Central)
          "MNR-1": { station: "Grand Central", borough: "Manhattan" },
          "MNR-2": { station: "Grand Central", borough: "Manhattan" },
          "MNR-3": { station: "Grand Central", borough: "Manhattan" },
          "MNR-4": { station: "Grand Central", borough: "Manhattan" },
          "MNR-5": { station: "Grand Central", borough: "Manhattan" },
          "MNR-6": { station: "Grand Central", borough: "Manhattan" },
          // Staten Island Railway
          "SIR": { station: "Tottenville", borough: "South Shore" },
        },
      };

      // Helper to parse headsign into station and borough
      const parseHeadsign = (headsign: string, dir: string, line: string): { station: string; borough: string } => {
        // Borough mapping for common terminal keywords
        const boroughKeywords: Record<string, string> = {
          "Inwood": "Manhattan",
          "207 St": "Manhattan",
          "168 St": "Manhattan",
          "Jamaica": "Queens",
          "Van Cortlandt": "Bronx",
          "242 St": "Bronx",
          "Wakefield": "Bronx",
          "241 St": "Bronx",
          "Harlem": "Manhattan",
          "148 St": "Manhattan",
          "Woodlawn": "Bronx",
          "Eastchester": "Bronx",
          "Dyre": "Bronx",
          "Pelham Bay": "Bronx",
          "Flushing": "Queens",
          "Main St": "Queens",
          "Astoria": "Queens",
          "Ditmars": "Queens",
          "96 St": "Manhattan",
          "Forest Hills": "Queens",
          "71 Av": "Queens",
          "145 St": "Manhattan",
          "Norwood": "Bronx",
          "205 St": "Bronx",
          "179 St": "Queens",
          "Court Sq": "Queens",
          "8 Av": "Manhattan",
          "Far Rockaway": "Queens",
          "Rockaway": "Queens",
          "Ozone Park": "Queens",
          "Lefferts": "Queens",
          "Euclid": "Brooklyn",
          "World Trade": "Manhattan",
          "WTC": "Manhattan",
          "South Ferry": "Manhattan",
          "Flatbush": "Brooklyn",
          "Brooklyn College": "Brooklyn",
          "New Lots": "Brooklyn",
          "Crown Hts": "Brooklyn",
          "Utica": "Brooklyn",
          "Brooklyn Bridge": "Manhattan",
          "City Hall": "Manhattan",
          "Hudson Yards": "Manhattan",
          "34 St": "Manhattan",
          "Coney Island": "Brooklyn",
          "Stillwell": "Brooklyn",
          "Bay Ridge": "Brooklyn",
          "95 St": "Brooklyn",
          "Whitehall": "Manhattan",
          "Brighton Beach": "Brooklyn",
          "Middle Village": "Queens",
          "Metropolitan": "Queens",
          "Church Av": "Brooklyn",
          "Broad St": "Manhattan",
          "Canarsie": "Brooklyn",
        };

        // Try to find borough from headsign
        let borough = "";
        for (const [keyword, boro] of Object.entries(boroughKeywords)) {
          if (headsign.includes(keyword)) {
            borough = boro;
            break;
          }
        }

        // Extract station name (take first part before dash if present, or whole headsign)
        let station = headsign;
        
        // If we found a borough, use the headsign as station
        if (borough) {
          return { station, borough };
        }

        // Fall back to defaults
        const defaultInfo = terminalStations[dir]?.[line];
        if (defaultInfo) {
          return defaultInfo;
        }

        return { station: headsign || "Unknown", borough: "New York" };
      };

      // Get terminal info for the first arriving train. With no live arrivals,
      // fall back to the row's OWN saved line (not lineList[0], which is the
      // alphabetically-first same-color sibling — e.g. "A" for a blue-trunk E
      // row, which would mislabel an empty Queens Plaza E card as A/Far Rockaway).
      const firstLine = topArrivals[0]?.line || (line as string) || lineList[0];
      const firstHeadsign = topArrivals[0]?.headsign || "";
      
      let terminalInfo = firstHeadsign
        ? parseHeadsign(firstHeadsign, direction as string, firstLine)
        : terminalStations[direction as string]?.[firstLine] || { station: "Unknown", borough: "New York" };

      // LIRR inbound: subtitle reflects the soonest train's actual terminal
      if (isLIRR && direction === "Uptown" && topArrivals[0]?.terminal) {
        terminalInfo = {
          station: ({ "349": "Grand Central", "237": "Penn Station", "102": "Jamaica", "241": "Atlantic Terminal", "90": "Hunterspoint Av", "118": "Long Island City" } as Record<string, string>)[topArrivals[0].terminal] ?? "Penn Station",
          borough: topArrivals[0].terminal === "241" ? "Brooklyn" : ["102", "90", "118"].includes(topArrivals[0].terminal) ? "Queens" : "Manhattan",
        };
      }

      const subwayData = {
        direction: direction as string,
        line: firstLine,
        destination: terminalInfo.borough,
        subtitle: terminalInfo.station,
        arrivalMinutes: topArrivals.map(a => a.minutes),
        arrivalLines: topArrivals.map(a => a.line),
        // true = from the published timetable, not the live feed
        arrivalScheduled: topArrivals.map(a => a.scheduled),
        // departure as epoch seconds, for tiles that show the clock time
        arrivalTimes: topArrivals.map(a => a.at ?? null),
      };

      res.json(subwayData);
    } catch (error) {
      console.error("Error fetching dynamic subway data:", error);
      const errorMessage = error instanceof Error ? error.message : "Unknown error";
      res.status(500).json({ 
        error: "Failed to fetch subway data",
        details: errorMessage
      });
    }
  });

  // PATH arrivals API - fetches real-time arrivals from official PANYNJ API
  app.get("/api/path/arrivals", async (req, res) => {
    try {
      const { station, direction, line } = req.query;
      
      if (!station || !direction || !line) {
        return res.status(400).json({ 
          error: "Missing required parameters: station, direction, line" 
        });
      }

      // Map GTFS stop IDs to PANYNJ API station codes
      const gtfsToApiStation: Record<string, string> = {
        "26733": "NWK",  // Newark
        "26729": "HAR",  // Harrison
        "26731": "JSQ",  // Journal Square
        "26728": "GRV",  // Grove Street
        "26727": "NEW",  // Newport
        "26726": "EXP",  // Exchange Place
        "26730": "HOB",  // Hoboken
        "26734": "WTC",  // World Trade Center
        "26732": "CHR",  // Christopher Street
        "26725": "09S",  // 9th Street
        "26723": "14S",  // 14th Street
        "26722": "23S",  // 23rd Street
        "26724": "33S",  // 33rd Street
      };

      const apiStationCode = gtfsToApiStation[station as string];
      if (!apiStationCode) {
        return res.status(400).json({ 
          error: "Unknown station ID",
          details: `Station ${station} not found in PATH system`
        });
      }

      // Fetch from official PANYNJ API
      const response = await fetch("https://www.panynj.gov/bin/portauthority/ridepath.json");

      if (!response.ok) {
        const errorText = await response.text();
        console.error(`PATH API error (${response.status}): ${errorText}`);
        return res.status(502).json({ 
          error: "Failed to fetch PATH data", 
          details: `Upstream returned ${response.status}` 
        });
      }

      const data = await response.json() as {
        results: Array<{
          consideredStation: string;
          destinations: Array<{
            label: string;
            messages: Array<{
              target: string;
              secondsToArrival: string;
              arrivalTimeMessage: string;
              lineColor: string;
              headSign: string;
              lastUpdated: string;
            }>;
          }>;
        }>;
      };

      // Find the station in API response
      const stationData = data.results.find(r => r.consideredStation === apiStationCode);
      
      if (!stationData) {
        return res.json({
          direction: direction as string,
          line: line as string,
          destination: direction === "To NY" ? "Manhattan" : "New Jersey",
          subtitle: "No Data",
          arrivalMinutes: [],
          arrivalLines: [],
        });
      }

      // Map direction to API label
      const apiLabel = direction === "To NY" ? "ToNY" : "ToNJ";
      const destinationData = stationData.destinations.find(d => d.label === apiLabel);

      if (!destinationData || !destinationData.messages.length) {
        return res.json({
          direction: direction as string,
          line: line as string,
          destination: direction === "To NY" ? "Manhattan" : "New Jersey",
          subtitle: "No Trains",
          arrivalMinutes: [],
          arrivalLines: [],
        });
      }

      // Identify each train's route from the feed's line color, so multi-line
      // stations (e.g. Grove St: NWK-WTC + JSQ-33) show every line with the
      // correct badge, interleaved by arrival time
      const colorToLine: Record<string, string> = {
        "D93A30": "PATH-NWK",
        "FF9900": "PATH-JSQ",
        "F0A01E": "PATH-JSQ",
        "65C100": "PATH-HOB-WTC",
        "4CAF50": "PATH-HOB-WTC",
        "4D92FB": "PATH-HOB-33",
        "0078D7": "PATH-HOB-33",
      };

      // Extract arrivals from messages
      const arrivals = destinationData.messages
        .map(msg => {
          const firstColor = (msg.lineColor || "").split(",")[0].trim().toUpperCase();
          return {
            minutes: Math.round(parseInt(msg.secondsToArrival, 10) / 60),
            headsign: msg.headSign,
            target: msg.target,
            line: colorToLine[firstColor] || (line as string),
          };
        })
        .filter(a => a.minutes >= 0)
        .sort((a, b) => a.minutes - b.minutes)
        .slice(0, 12); // deep list so the client commute filter has catchable trains to show

      // Main card follows the soonest train: its destination and its route badge
      const firstHeadsign = arrivals[0]?.headsign || "";

      const pathData = {
        direction: direction as string,
        line: arrivals[0]?.line || (line as string),
        destination: firstHeadsign || (direction === "To NY" ? "Manhattan" : "New Jersey"),
        subtitle: direction === "To NY" ? "Manhattan" : "New Jersey",
        arrivalMinutes: arrivals.map(a => a.minutes === 0 ? 1 : a.minutes),
        arrivalLines: arrivals.map(a => a.line),
      };

      res.json(pathData);
    } catch (error) {
      console.error("Error fetching PATH data:", error);
      
      const fallbackDirection = req.query.direction as string;
      const fallbackLine = req.query.line as string;
      
      // Fallback data when API is unavailable
      const pathRouteInfo: Record<string, Record<string, { station: string; borough: string }>> = {
        "To NY": {
          "PATH-NWK": { station: "World Trade Center", borough: "Manhattan" },
          "PATH-JSQ": { station: "33rd Street", borough: "Manhattan" },
          "PATH-HOB-WTC": { station: "World Trade Center", borough: "Manhattan" },
          "PATH-HOB-33": { station: "33rd Street", borough: "Manhattan" },
        },
        "To NJ": {
          "PATH-NWK": { station: "Newark", borough: "New Jersey" },
          "PATH-JSQ": { station: "Journal Square", borough: "New Jersey" },
          "PATH-HOB-WTC": { station: "Hoboken", borough: "New Jersey" },
          "PATH-HOB-33": { station: "Hoboken", borough: "New Jersey" },
        },
      };
      
      const terminalInfo = pathRouteInfo[fallbackDirection]?.[fallbackLine] || 
        { station: "Unknown", borough: fallbackDirection === "To NY" ? "Manhattan" : "New Jersey" };
      
      // No live data: send no times, so the display shows dashes. Never invent times.
      const fallbackData = {
        direction: fallbackDirection,
        line: fallbackLine,
        destination: terminalInfo.borough,
        subtitle: terminalInfo.station,
        arrivalMinutes: [],
        arrivalLines: [],
      };
      
      res.json(fallbackData);
    }
  });

  // Service Alerts API - fetches MTA subway service alerts with descriptions
  app.get("/api/alerts", async (req, res) => {
    try {
      // Fetch protobuf endpoint (URL-encoded path works without API key)
      const response = await fetch(
        "https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/camsys%2Fsubway-alerts"
      );
      
      if (!response.ok) {
        if (response.status === 403) {
          console.warn("MTA Alerts API returned 403 - API key may be required or invalid");
        } else {
          console.error(`MTA Alerts API error (${response.status})`);
        }
        return res.json({ alertsByRoute: {} }); // Return empty alerts on failure
      }

      // Decode Protocol Buffer data
      const buffer = await response.arrayBuffer();
      const feed = GtfsRealtimeBindings.transit_realtime.FeedMessage.decode(
        new Uint8Array(buffer)
      );

      // Extract alerts by route with descriptions
      const alertsByRoute: Record<string, { hasAlert: boolean; descriptions: string[] }> = {};
      const nowSec = Math.floor(Date.now() / 1000);

      for (const entity of feed.entity) {
        if (!entity.alert) continue;

        const alert = entity.alert;

        // Only show alerts with at least one activePeriod that has started and not yet ended
        const periods = alert.activePeriod || [];
        if (periods.length > 0) {
          const isCurrentlyActive = periods.some((p) => {
            const start = Number(p.start) || 0;
            const end = Number(p.end) || 0;
            return (start === 0 || nowSec >= start) && (end === 0 || nowSec <= end);
          });
          if (!isCurrentlyActive) continue;
        }

        // Extract alert header text (plain text version, not HTML)
        let alertText = "";
        if (alert.headerText?.translation) {
          // Prefer plain English text over HTML version
          const plainText = alert.headerText.translation.find(
            (t) => t.language === "en"
          );
          const htmlText = alert.headerText.translation.find(
            (t) => t.language === "en-html"
          );
          alertText = plainText?.text || htmlText?.text || "";
          
          // Strip HTML tags if we got HTML version
          if (alertText && htmlText && !plainText) {
            alertText = alertText.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
          }
        }
        
        // Check informed entities for affected routes
        for (const informed of alert.informedEntity || []) {
          const routeId = informed.routeId;
          if (routeId && alertText) {
            if (!alertsByRoute[routeId]) {
              alertsByRoute[routeId] = { hasAlert: true, descriptions: [] };
            }
            // Avoid duplicate descriptions
            if (!alertsByRoute[routeId].descriptions.includes(alertText)) {
              alertsByRoute[routeId].descriptions.push(alertText);
            }
          } else if (routeId) {
            // Route has alert but no description available
            if (!alertsByRoute[routeId]) {
              alertsByRoute[routeId] = { hasAlert: true, descriptions: [] };
            }
          }
        }
      }

      res.json({ alertsByRoute });
    } catch (error) {
      console.error("Error fetching service alerts:", error);
      res.json({ alertsByRoute: {} }); // Return empty alerts on failure
    }
  });

  // Bus Routes API - fetches MTA bus routes filtered by borough
  // Supports both /api/bus/routes/:borough and /api/bus/routes?borough=xxx
  app.get("/api/bus/routes/:borough?", async (req, res) => {
    try {
      const apiKey = process.env.MTA_BUS_API_KEY;
      if (!apiKey) {
        return res.status(500).json({ error: "MTA Bus API key not configured" });
      }

      // Support both path param and query param
      const borough = req.params.borough || (req.query.borough as string);
      if (!borough) {
        return res.status(400).json({ error: "Borough parameter required" });
      }

      // Borough to route prefix mapping
      const boroughPrefixes: Record<string, string[]> = {
        'manhattan': ['M'],
        'brooklyn': ['B'],
        'bronx': ['Bx'],
        'queens': ['Q'],
        'staten_island': ['S'],
      };

      const prefixes = boroughPrefixes[borough];
      if (!prefixes) {
        return res.status(400).json({ error: "Invalid borough" });
      }

      // Fetch routes from both MTA NYCT and MTABC agencies
      // MTA NYCT covers Manhattan, Bronx, Brooklyn, Staten Island
      // MTABC (MTA Bus Company) covers most Queens routes and some express buses
      const [nycResponse, mtabcResponse] = await Promise.all([
        fetch(`https://bustime.mta.info/api/where/routes-for-agency/MTA%20NYCT.json?key=${apiKey}`),
        fetch(`https://bustime.mta.info/api/where/routes-for-agency/MTABC.json?key=${apiKey}`)
      ]);

      if (!nycResponse.ok) {
        console.error(`MTA Bus API error (${nycResponse.status}): ${await nycResponse.text()}`);
        return res.status(500).json({ error: "Failed to fetch bus routes" });
      }

      const nycData = await nycResponse.json();
      const mtabcData = mtabcResponse.ok ? await mtabcResponse.json() : { data: { list: [] } };

      // Combine routes from both agencies
      const nycRoutes = nycData.data?.list || [];
      const mtabcRoutes = mtabcData.data?.list || [];
      const routes = [...nycRoutes, ...mtabcRoutes];
      const filteredRoutes = routes
        .filter((route: any) => {
          const shortName = route.shortName || '';
          return prefixes.some(prefix => shortName.startsWith(prefix));
        })
        .map((route: any) => ({
          id: route.id,
          shortName: route.shortName,
          longName: route.longName || route.description || '',
          description: route.description || '',
        }))
        .sort((a: any, b: any) => {
          // Sort routes numerically, handling SBS suffix
          const getNumber = (name: string) => {
            const match = name.match(/\d+/);
            return match ? parseInt(match[0]) : 999;
          };
          return getNumber(a.shortName) - getNumber(b.shortName);
        });

      res.json({ routes: filteredRoutes });
    } catch (error) {
      console.error("Error fetching bus routes:", error);
      res.status(500).json({ error: "Failed to fetch bus routes" });
    }
  });

  // Bus Stops API - fetches stops for a specific bus route
  // Supports both /api/bus/stops/:routeId and /api/bus/stops?routeId=xxx
  app.get("/api/bus/stops/:routeId?", async (req, res) => {
    try {
      const apiKey = process.env.MTA_BUS_API_KEY;
      if (!apiKey) {
        return res.status(500).json({ error: "MTA Bus API key not configured" });
      }

      // Support both path param and query param (URL decode since route IDs have spaces/special chars)
      const routeId = req.params.routeId ? decodeURIComponent(req.params.routeId) : (req.query.routeId as string);
      if (!routeId) {
        return res.status(400).json({ error: "routeId parameter required" });
      }

      // Fetch stops for the route
      const response = await fetch(
        `https://bustime.mta.info/api/where/stops-for-route/${encodeURIComponent(routeId)}.json?key=${apiKey}&includePolylines=false&version=2`
      );

      if (!response.ok) {
        console.error(`MTA Bus Stops API error (${response.status}): ${await response.text()}`);
        return res.status(500).json({ error: "Failed to fetch bus stops" });
      }

      const data = await response.json();

      // Extract stops from the response - organized by direction
      const stopGroupings = data.data?.entry?.stopGroupings || [];
      const stopsById: Record<string, any> = {};
      
      // Build stops lookup
      for (const stop of data.data?.references?.stops || []) {
        stopsById[stop.id] = stop;
      }

      // Organize stops by direction
      const directions: any[] = [];
      
      for (const grouping of stopGroupings) {
        if (grouping.type === 'direction') {
          for (const group of grouping.stopGroups || []) {
            const directionName = group.name?.name || group.id || 'Unknown';
            const stopIds = group.stopIds || [];
            const stops = stopIds
              .map((id: string) => stopsById[id])
              .filter((s: any) => s)
              .map((s: any) => ({
                id: s.id,
                name: s.name,
                code: s.code,
                lat: s.lat,
                lon: s.lon,
              }));
            
            directions.push({
              directionId: group.id,
              directionName,
              headsign: directionName,
              stops,
            });
          }
        }
      }

      res.json({ directions });
    } catch (error) {
      console.error("Error fetching bus stops:", error);
      res.status(500).json({ error: "Failed to fetch bus stops" });
    }
  });

  // Nearby bus suggestions for phone setup: stops close to a point, one entry
  // per route + direction at its nearest stop, with the direction's headsign.
  const busHeadsignCache = new Map<string, { at: number; byStop: Record<string, string> }>();
  const busHeadsigns = async (routeId: string, apiKey: string): Promise<Record<string, string>> => {
    const hit = busHeadsignCache.get(routeId);
    if (hit && Date.now() - hit.at < 6 * 60 * 60 * 1000) return hit.byStop;
    const r = await fetch(`https://bustime.mta.info/api/where/stops-for-route/${encodeURIComponent(routeId)}.json?key=${apiKey}&includePolylines=false&version=2`);
    const byStop: Record<string, string> = {};
    if (r.ok) {
      const d = (await r.json()) as any;
      for (const g of d.data?.entry?.stopGroupings || []) {
        if (g.type !== "direction") continue;
        for (const grp of g.stopGroups || []) for (const id of grp.stopIds || []) byStop[id] = grp.name?.name || "";
      }
    }
    busHeadsignCache.set(routeId, { at: Date.now(), byStop });
    return byStop;
  };
  app.get("/api/bus/nearby", async (req, res) => {
    try {
      const apiKey = process.env.MTA_BUS_API_KEY;
      if (!apiKey) return res.status(500).json({ error: "MTA Bus API key not configured" });
      const lat = Number(req.query.lat), lon = Number(req.query.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) return res.status(400).json({ error: "lat and lon required" });
      const r = await fetch(`https://bustime.mta.info/api/where/stops-for-location.json?lat=${lat}&lon=${lon}&latSpan=0.008&lonSpan=0.008&version=2&key=${apiKey}`);
      if (!r.ok) return res.status(502).json({ error: "Failed to fetch nearby stops" });
      const d = (await r.json()) as any;
      const shortName: Record<string, string> = {};
      for (const rt of d.data?.references?.routes || []) shortName[rt.id] = rt.shortName;
      const meters = (s: any) => Math.round(Math.hypot((s.lat - lat) * 111320, (s.lon - lon) * 111320 * Math.cos((lat * Math.PI) / 180)));
      const stops = [...(d.data?.list || [])].sort((a, b) => meters(a) - meters(b)).slice(0, 10);
      const seen = new Set<string>();
      const out: any[] = [];
      for (const stop of stops) {
        for (const routeId of stop.routeIds || []) {
          const headsign = (await busHeadsigns(routeId, apiKey))[stop.id] || "";
          const key = `${routeId}|${headsign}`;
          if (seen.has(key)) continue; // nearest stop wins for each route + direction
          seen.add(key);
          out.push({ routeId, shortName: shortName[routeId] || routeId.split("_").pop(), stopId: stop.id, stopName: stop.name, headsign, meters: meters(stop) });
        }
      }
      res.json({ suggestions: out.slice(0, 10) });
    } catch (error) {
      console.error("Error fetching nearby buses:", error);
      res.status(500).json({ error: "Failed to fetch nearby buses" });
    }
  });

  // Bus Arrivals API - fetches real-time arrivals for a stop
  app.get("/api/bus/arrivals", async (req, res) => {
    try {
      const apiKey = process.env.MTA_BUS_API_KEY;
      if (!apiKey) {
        return res.status(500).json({ error: "MTA Bus API key not configured" });
      }

      const stopId = req.query.stopId as string;
      const routeId = req.query.routeId as string; // Optional: filter by specific route (e.g., "MTA NYCT_M31")
      if (!stopId) {
        return res.status(400).json({ error: "stopId parameter required" });
      }

      // Extract short name from routeId for matching (e.g., "M31" from "MTA NYCT_M31")
      const routeShortNameFilter = routeId ? routeId.split('_').pop() : null;

      // Fetch real-time arrivals using SIRI stop monitoring
      const response = await fetch(
        `https://bustime.mta.info/api/siri/stop-monitoring.json?key=${apiKey}&MonitoringRef=${encodeURIComponent(stopId)}&MaximumStopVisits=10`
      );

      if (!response.ok) {
        console.error(`MTA Bus Arrivals API error (${response.status}): ${await response.text()}`);
        return res.status(500).json({ error: "Failed to fetch bus arrivals" });
      }

      const data = await response.json();

      // Helper to extract string from SIRI fields (can be array or string)
      const getSiriString = (field: any): string => {
        if (!field) return '';
        if (Array.isArray(field)) return field[0] || '';
        return String(field);
      };

      // Extract arrivals from SIRI response
      const deliveries = data.Siri?.ServiceDelivery?.StopMonitoringDelivery || [];
      const arrivals: any[] = [];
      let stopName = '';

      for (const delivery of deliveries) {
        for (const visit of delivery.MonitoredStopVisit || []) {
          const mvj = visit.MonitoredVehicleJourney;
          if (!mvj) continue;
          
          // Get the stop name from the first visit
          if (!stopName) {
            stopName = getSiriString(mvj.MonitoredCall?.StopPointName);
          }

          const routeShortName = getSiriString(mvj.PublishedLineName) || mvj.LineRef || '';
          
          // Filter by route if specified (match against short name or full LineRef)
          if (routeShortNameFilter && routeShortName !== routeShortNameFilter) {
            // Also check if LineRef contains the filter (e.g., "MTA NYCT_M31" contains "M31")
            const lineRef = mvj.LineRef || '';
            if (!lineRef.includes(routeShortNameFilter)) {
              continue; // Skip arrivals from other routes
            }
          }
          
          const destinationName = getSiriString(mvj.DestinationName);
          
          // Calculate minutes until arrival
          let arrivalMinutes = null;
          const expectedArrival = mvj.MonitoredCall?.ExpectedArrivalTime;
          const expectedDeparture = mvj.MonitoredCall?.ExpectedDepartureTime;
          const arrivalTime = expectedArrival || expectedDeparture;
          
          if (arrivalTime) {
            const arrivalDate = new Date(arrivalTime);
            const now = new Date();
            arrivalMinutes = Math.max(0, Math.round((arrivalDate.getTime() - now.getTime()) / 60000));
          }

          // Get distance info
          const distanceFromStop = mvj.MonitoredCall?.DistanceFromStop;
          const stopsAway = mvj.MonitoredCall?.NumberOfStopsAway;
          const presentableDistance = mvj.MonitoredCall?.Extensions?.Distances?.PresentableDistance;

          arrivals.push({
            routeId: mvj.LineRef,
            routeShortName,
            destinationName,
            arrivalMinutes,
            stopsAway,
            distanceFromStop,
            presentableDistance,
            vehicleRef: mvj.VehicleRef,
          });
        }
      }

      // Sort by arrival time
      arrivals.sort((a, b) => {
        if (a.arrivalMinutes === null) return 1;
        if (b.arrivalMinutes === null) return -1;
        return a.arrivalMinutes - b.arrivalMinutes;
      });

      res.json({ arrivals: arrivals.slice(0, 6), stopName });
    } catch (error) {
      console.error("Error fetching bus arrivals:", error);
      res.status(500).json({ error: "Failed to fetch bus arrivals" });
    }
  });

  // Citibike GBFS routes - no API key required
  let citibikeCacheTime = 0;
  let citibikeStationsCache: any[] = [];

  app.get("/api/citibike/stations", async (req, res) => {
    try {
      const now = Date.now();
      // Cache for 60 seconds
      if (now - citibikeCacheTime < 60_000 && citibikeStationsCache.length > 0) {
        return res.json(citibikeStationsCache);
      }

      const [infoRes, statusRes] = await Promise.all([
        fetch("https://gbfs.lyft.com/gbfs/2.3/bkn/en/station_information.json"),
        fetch("https://gbfs.lyft.com/gbfs/2.3/bkn/en/station_status.json"),
      ]);

      if (!infoRes.ok || !statusRes.ok) {
        throw new Error("Failed to fetch Citibike GBFS feeds");
      }

      const [infoData, statusData] = await Promise.all([
        infoRes.json(),
        statusRes.json(),
      ]);

      const statusMap: Record<string, any> = {};
      for (const s of statusData.data.stations) {
        statusMap[s.station_id] = s;
      }

      const stations = infoData.data.stations.map((station: any) => {
        const status = statusMap[station.station_id] || {};
        return {
          station_id: station.station_id,
          name: station.name,
          lat: station.lat,
          lon: station.lon,
          capacity: station.capacity,
          bikes_available: status.num_bikes_available ?? 0,
          ebikes_available: status.num_ebikes_available ?? 0,
          docks_available: status.num_docks_available ?? 0,
          is_installed: status.is_installed ?? 0,
          is_renting: status.is_renting ?? 0,
        };
      });

      citibikeStationsCache = stations;
      citibikeCacheTime = now;
      res.json(stations);
    } catch (error) {
      console.error("Error fetching Citibike data:", error);
      res.status(500).json({ error: "Failed to fetch Citibike data" });
    }
  });

  // NYC Ferry GTFS-Realtime routes - no API key required
  let ferryCacheTime = 0;
  let ferryTripsCache: any[] = [];
  let ferryAlertsCacheTime = 0;
  let ferryAlertsCache: any[] = [];
  // Static GTFS data cache
  let ferryStaticTripMap: Record<string, { routeId: string; directionId: number; serviceId: number }> = {};
  // scheduleMap: "routeId:stopId:directionId" → sorted departure seconds-since-midnight for each serviceId
  let ferryScheduleMap: Record<string, { weekday: number[]; weekend: number[] }> = {};
  let ferryStaticTripMapTime = 0;

  async function ensureFerryStaticData() {
    const now = Date.now();
    if (now - ferryStaticTripMapTime < 3_600_000 && Object.keys(ferryStaticTripMap).length > 0) return;
    const AdmZip = (await import("adm-zip")).default;
    const response = await fetch("https://nycferry.connexionz.net/rtt/public/utility/gtfs.aspx", { redirect: "follow" });
    if (!response.ok) throw new Error(`Ferry GTFS error: ${response.status}`);
    const zip = new AdmZip(Buffer.from(await response.arrayBuffer()));

    // Parse trips.txt
    const tripsLines = zip.getEntry("trips.txt")!.getData().toString("utf8").trim().split("\n");
    const tHeader = tripsLines[0].split(",").map((h: string) => h.trim().replace(/\r/g, "").replace(/^"|"$/g, ""));
    const tRouteIdx = tHeader.indexOf("route_id"), tTripIdx = tHeader.indexOf("trip_id");
    const tDirIdx = tHeader.indexOf("direction_id"), tSvcIdx = tHeader.indexOf("service_id");
    const tripMap: Record<string, { routeId: string; directionId: number; serviceId: number }> = {};
    for (let i = 1; i < tripsLines.length; i++) {
      const c = tripsLines[i].split(",").map((s: string) => s.trim().replace(/\r/g, "").replace(/^"|"$/g, ""));
      if (c[tTripIdx]) tripMap[c[tTripIdx]] = {
        routeId: c[tRouteIdx],
        directionId: parseInt(c[tDirIdx] || "0", 10),
        serviceId: parseInt(c[tSvcIdx] || "1", 10),
      };
    }

    // Parse stop_times.txt → build schedule map
    const stLines = zip.getEntry("stop_times.txt")!.getData().toString("utf8").trim().split("\n");
    const stHeader = stLines[0].split(",").map((h: string) => h.trim().replace(/\r/g, "").replace(/^"|"$/g, ""));
    const stTripIdx = stHeader.indexOf("trip_id"), stStopIdx = stHeader.indexOf("stop_id");
    const stDepIdx = stHeader.indexOf("departure_time");
    const schedMap: Record<string, { weekday: number[]; weekend: number[] }> = {};
    for (let i = 1; i < stLines.length; i++) {
      const c = stLines[i].split(",").map((s: string) => s.trim().replace(/\r/g, "").replace(/^"|"$/g, ""));
      const trip = tripMap[c[stTripIdx]];
      if (!trip || !c[stStopIdx] || !c[stDepIdx]) continue;
      const key = `${trip.routeId}:${c[stStopIdx]}:${trip.directionId}`;
      if (!schedMap[key]) schedMap[key] = { weekday: [], weekend: [] };
      const [h, m, s] = c[stDepIdx].split(":").map(Number);
      const secs = h * 3600 + m * 60 + (s || 0);
      if (trip.serviceId === 1) schedMap[key].weekday.push(secs);
      else schedMap[key].weekend.push(secs);
    }
    for (const k of Object.keys(schedMap)) {
      schedMap[k].weekday.sort((a, b) => a - b);
      schedMap[k].weekend.sort((a, b) => a - b);
    }

    ferryStaticTripMap = tripMap;
    ferryScheduleMap = schedMap;
    ferryStaticTripMapTime = now;
  }

  app.get("/api/ferry/trips", async (req, res) => {
    try {
      const now = Date.now();
      if (now - ferryCacheTime < 30_000 && ferryTripsCache.length > 0) {
        return res.json(ferryTripsCache);
      }

      const response = await fetch(
        "https://nycferry.connexionz.net/rtt/public/utility/gtfsrealtime.aspx/tripupdate"
      );
      if (!response.ok) throw new Error(`Ferry API error: ${response.statusText}`);

      const buffer = await response.arrayBuffer();
      const feed = GtfsRealtimeBindings.transit_realtime.FeedMessage.decode(
        new Uint8Array(buffer)
      );

      const trips = feed.entity
        .filter((e: any) => e.tripUpdate)
        .map((e: any) => {
          const tu = e.tripUpdate;
          return {
            tripId: tu.trip?.tripId,
            routeId: tu.trip?.routeId,
            stopTimeUpdates: (tu.stopTimeUpdate || []).map((stu: any) => ({
              stopId: stu.stopId,
              arrivalTime: stu.arrival?.time?.toNumber?.() ?? stu.arrival?.time ?? null,
              departureTime: stu.departure?.time?.toNumber?.() ?? stu.departure?.time ?? null,
            })),
          };
        });

      ferryTripsCache = trips;
      ferryCacheTime = now;
      res.json(trips);
    } catch (error) {
      console.error("Error fetching NYC Ferry trips:", error);
      res.status(500).json({ error: "Failed to fetch NYC Ferry trips" });
    }
  });

  app.get("/api/ferry/alerts", async (req, res) => {
    try {
      const now = Date.now();
      if (now - ferryAlertsCacheTime < 60_000 && ferryAlertsCache.length > 0) {
        return res.json(ferryAlertsCache);
      }

      const response = await fetch(
        "https://nycferry.connexionz.net/rtt/public/utility/gtfsrealtime.aspx/alert"
      );
      if (!response.ok) throw new Error(`Ferry alerts API error: ${response.statusText}`);

      const buffer = await response.arrayBuffer();
      const feed = GtfsRealtimeBindings.transit_realtime.FeedMessage.decode(
        new Uint8Array(buffer)
      );

      const alerts = feed.entity
        .filter((e: any) => e.alert)
        .map((e: any) => ({
          id: e.id,
          headerText: e.alert?.headerText?.translation?.[0]?.text ?? "",
          descriptionText: e.alert?.descriptionText?.translation?.[0]?.text ?? "",
          affectedRoutes: (e.alert?.informedEntity || [])
            .map((ie: any) => ie.routeId)
            .filter(Boolean),
        }));

      ferryAlertsCache = alerts;
      ferryAlertsCacheTime = now;
      res.json(alerts);
    } catch (error) {
      console.error("Error fetching NYC Ferry alerts:", error);
      res.status(500).json({ error: "Failed to fetch NYC Ferry alerts" });
    }
  });

  // Ferry GTFS static stops cache
  let ferryStopsCacheTime = 0;
  let ferryStopsCache: { routeId: string; stops: { id: string; name: string }[] }[] = [];

  app.get("/api/ferry/stops", async (_req, res) => {
    try {
      const now = Date.now();
      if (now - ferryStopsCacheTime < 3_600_000 && ferryStopsCache.length > 0) {
        return res.json(ferryStopsCache);
      }

      const AdmZip = (await import("adm-zip")).default;
      const gtfsUrl = "https://nycferry.connexionz.net/rtt/public/utility/gtfs.aspx";
      const response = await fetch(gtfsUrl, { redirect: "follow" });
      if (!response.ok) throw new Error(`Ferry GTFS error: ${response.status} ${response.statusText}`);

      const buffer = Buffer.from(await response.arrayBuffer());
      const zip = new AdmZip(buffer);

      // Parse stops.txt → id, name map
      const stopsEntry = zip.getEntry("stops.txt");
      if (!stopsEntry) throw new Error("No stops.txt in GTFS");
      const stopsLines = stopsEntry.getData().toString("utf8").trim().split("\n");
      const stopsHeader = stopsLines[0].split(",").map((h: string) => h.trim().replace(/\r/g, ""));
      const stopIdIdx = stopsHeader.indexOf("stop_id");
      const stopNameIdx = stopsHeader.indexOf("stop_name");
      const stopMap: Record<string, string> = {};
      for (let i = 1; i < stopsLines.length; i++) {
        const cols = stopsLines[i].split(",").map((c: string) => c.trim().replace(/\r/g, "").replace(/^"|"$/g, ""));
        if (cols[stopIdIdx]) stopMap[cols[stopIdIdx]] = cols[stopNameIdx] || cols[stopIdIdx];
      }

      // Parse trips.txt → trip_id, route_id, direction_id
      const tripsEntry = zip.getEntry("trips.txt");
      if (!tripsEntry) throw new Error("No trips.txt in GTFS");
      const tripsLines = tripsEntry.getData().toString("utf8").trim().split("\n");
      const tripsHeader = tripsLines[0].split(",").map((h: string) => h.trim().replace(/\r/g, ""));
      const tRouteIdx = tripsHeader.indexOf("route_id");
      const tTripIdx = tripsHeader.indexOf("trip_id");
      const tripToRoute: Record<string, string> = {};
      for (let i = 1; i < tripsLines.length; i++) {
        const cols = tripsLines[i].split(",").map((c: string) => c.trim().replace(/\r/g, "").replace(/^"|"$/g, ""));
        if (cols[tTripIdx]) tripToRoute[cols[tTripIdx]] = cols[tRouteIdx];
      }

      // Parse stop_times.txt → route → ordered stop IDs
      const stEntry = zip.getEntry("stop_times.txt");
      if (!stEntry) throw new Error("No stop_times.txt in GTFS");
      const stLines = stEntry.getData().toString("utf8").trim().split("\n");
      const stHeader = stLines[0].split(",").map((h: string) => h.trim().replace(/\r/g, ""));
      const stTripIdx = stHeader.indexOf("trip_id");
      const stStopIdx = stHeader.indexOf("stop_id");
      const stSeqIdx  = stHeader.indexOf("stop_sequence");

      // Collect unique stop IDs per route (preserving first-seen order by sequence)
      const routeStopSets: Record<string, Map<string, number>> = {};
      for (let i = 1; i < stLines.length; i++) {
        const cols = stLines[i].split(",").map((c: string) => c.trim().replace(/\r/g, "").replace(/^"|"$/g, ""));
        const tripId = cols[stTripIdx];
        const stopId = cols[stStopIdx];
        const seq    = parseInt(cols[stSeqIdx] || "0", 10);
        const routeId = tripToRoute[tripId];
        if (!routeId || !stopId) continue;
        if (!routeStopSets[routeId]) routeStopSets[routeId] = new Map();
        if (!routeStopSets[routeId].has(stopId)) routeStopSets[routeId].set(stopId, seq);
      }

      ferryStopsCache = Object.entries(routeStopSets).map(([routeId, stopSeqMap]) => ({
        routeId,
        stops: Array.from(stopSeqMap.entries())
          .sort((a, b) => a[1] - b[1])
          .map(([id]) => ({ id, name: stopMap[id] || id })),
      }));
      ferryStopsCacheTime = now;
      res.json(ferryStopsCache);
    } catch (error) {
      console.error("Error fetching NYC Ferry stops:", error);
      res.status(500).json({ error: "Failed to fetch ferry stops" });
    }
  });

  app.get("/api/ferry/arrivals", async (req, res) => {
    try {
      const { routeIds, stopId, direction } = req.query as { routeIds: string; stopId: string; direction: string };
      if (!routeIds || !stopId) return res.status(400).json({ error: "routeIds and stopId required" });

      const routeIdList = routeIds.split(",").map(r => r.trim()).filter(Boolean);
      const now = Date.now();
      // Load static GTFS data (trip map + schedule)
      await ensureFerryStaticData();

      // Fetch realtime trip updates
      if (now - ferryCacheTime >= 30_000 || ferryTripsCache.length === 0) {
        const response = await fetch("https://nycferry.connexionz.net/rtt/public/utility/gtfsrealtime.aspx/tripupdate");
        if (!response.ok) throw new Error("Ferry API error");
        const buffer = await response.arrayBuffer();
        const feed = GtfsRealtimeBindings.transit_realtime.FeedMessage.decode(new Uint8Array(buffer));
        ferryTripsCache = feed.entity.filter((e: any) => e.tripUpdate).map((e: any) => {
          const tu = e.tripUpdate;
          const tripId = String(tu.trip?.tripId ?? "");
          const staticInfo = ferryStaticTripMap[tripId] ?? { routeId: tu.trip?.routeId ?? "", directionId: tu.trip?.directionId ?? 0 };
          return {
            tripId,
            routeId: staticInfo.routeId,
            directionId: staticInfo.directionId,
            stopTimeUpdates: (tu.stopTimeUpdate || []).map((stu: any) => {
              const toNum = (t: any) => t?.toNumber?.() ?? (typeof t === "string" ? parseInt(t, 10) : t) ?? null;
              // Terminal stops often carry only an arrival time — fall back to
              // it so inbound boats at a route's last stop still show
              return {
                stopId: String(stu.stopId),
                departureTime: toNum(stu.departure?.time) ?? toNum(stu.arrival?.time),
              };
            }),
          };
        });
        ferryCacheTime = now;
      }

      const nowSec = Math.floor(now / 1000);
      // direction: "Inbound" = directionId 0 (towards Manhattan), "Outbound" = 1
      const targetDir = direction === "Inbound" ? 0 : 1;

      // Collect arrivals across all requested routes, tracking which route each belongs to
      const arrivals: { mins: number; routeId: string; scheduled: boolean }[] = [];

      for (const routeId of routeIdList) {
        const routeArrivals: number[] = [];
        const fromTimetable = new Set<number>();
        for (const trip of ferryTripsCache) {
          if (trip.routeId !== routeId) continue;
          if (trip.directionId !== targetDir) continue;
          const stu = trip.stopTimeUpdates.find((s: any) => s.stopId === String(stopId));
          if (!stu || !stu.departureTime) continue;
          const mins = Math.round((stu.departureTime - nowSec) / 60);
          if (mins >= 0 && mins <= 90) routeArrivals.push(mins);
        }
        routeArrivals.sort((a, b) => a - b);

        // Fill from static schedule if realtime is sparse for this route
        if (routeArrivals.length < 3) {
          const dayOfWeek = new Date().toLocaleDateString("en-US", { timeZone: "America/New_York", weekday: "long" });
          const isWeekend = dayOfWeek === "Saturday" || dayOfWeek === "Sunday";
          const nowET = new Date(new Date().toLocaleString("en-US", { timeZone: "America/New_York" }));
          const nowSecs = nowET.getHours() * 3600 + nowET.getMinutes() * 60 + nowET.getSeconds();
          const schedKey = `${routeId}:${stopId}:${targetDir}`;
          const schedTimes = isWeekend ? (ferryScheduleMap[schedKey]?.weekend ?? []) : (ferryScheduleMap[schedKey]?.weekday ?? []);
          for (const secs of schedTimes) {
            const mins = Math.round((secs - nowSecs) / 60);
            if (mins >= 0 && mins <= 120 && !routeArrivals.some(m => Math.abs(m - mins) <= 10)) {
              routeArrivals.push(mins);
              fromTimetable.add(mins);
              if (routeArrivals.length >= 3) break;
            }
          }
          routeArrivals.sort((a, b) => a - b);
        }

        for (const mins of routeArrivals) {
          arrivals.push({ mins, routeId, scheduled: fromTimetable.has(mins) });
        }
      }

      // Sort combined arrivals by time and deduplicate same-minute same-route entries
      arrivals.sort((a, b) => a.mins - b.mins);
      const seen = new Set<string>();
      const deduped = arrivals.filter(a => {
        const key = `${a.routeId}:${a.mins}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      const top = deduped.slice(0, 3);

      const ferryStopNames: Record<string, string> = {
        "4": "Hunters Point South", "8": "South Williamsburg", "11": "Atlantic Ave/BBP Pier 6",
        "17": "East 34th Street", "18": "Greenpoint", "19": "North Williamsburg",
        "20": "Dumbo/Fulton Ferry", "23": "Bay Ridge", "24": "Red Hook/Atlantic Basin",
        "25": "Roosevelt Island", "87": "Wall St/Pier 11", "88": "Rockaway",
        "89": "Astoria", "90": "Long Island City", "111": "Gov. Island/Yankee Pier",
        "112": "Soundview", "113": "East 90th St", "114": "Stuyvesant Cove",
        "115": "Corlears Hook", "118": "Sunset Park/BAT", "120": "Brooklyn Navy Yard",
        "136": "Battery Park City/Vesey St.", "137": "St. George",
        "138": "Midtown West/W 39th St-Pier 79", "141": "Ferry Point Park",
      };
      const stopName = ferryStopNames[stopId] || stopId;

      // Outbound terminus per route (the far end of the line away from Wall St)
      const ferryOutboundDest: Record<string, string> = {
        "ER": "East 34th Street",
        "SB": "Gov. Island/Yankee Pier",
        "AS": "East 90th St",
        "RS": "Ferry Point Park",
        "SG": "St. George",
        "RW": "Rockaway",
        "GI": "Governor's Island",
      };

      // Primary line shown on the card is the first (or only) route for this stop
      const primaryRouteId = top[0]?.routeId ?? routeIdList[0];
      const outboundDest = ferryOutboundDest[primaryRouteId] || "Outbound";
      res.json({
        direction: direction || "Inbound",
        line: `FERRY-${primaryRouteId}`,
        destination: direction === "Inbound" ? "Wall St / Pier 11" : outboundDest,
        subtitle: stopName,
        arrivalMinutes: top.map(a => a.mins),
        arrivalScheduled: top.map(a => a.scheduled),
        arrivalLines: top.map(a => `FERRY-${a.routeId}`),
      });
    } catch (error) {
      console.error("Error fetching ferry arrivals:", error);
      res.status(500).json({ error: "Failed to fetch ferry arrivals" });
    }
  });

  // NJ Transit Rail API
  // Token is valid all day — fetch once and cache. Only 10 getToken calls allowed per day.
  // Station departure cache — keyed by station code, refreshed every 60s per station.
  const njtStationCache = new Map<string, { data: unknown; fetchedAt: number }>();
  const njtArrivalsCache = new Map<string, { stationName: string; departures: Array<{ destination: string; lineCode: string; at: number; scheduled: boolean }>; fetchedAt: number }>();

  // The token is kept in the database so a restart or deploy reuses today's
  // token instead of spending one of the 10 daily getToken calls.
  let njtKvReady: Promise<unknown> | null = null;
  const njtKv = () => (njtKvReady ??= pool.query(
    "CREATE TABLE IF NOT EXISTS server_kv (key text PRIMARY KEY, value text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())"
  ));

  // Daily count of calls made to NJ Transit, by kind, so usage can be checked
  // against the account's limits at /api/njt/usage. Counted per New York day
  // and saved to the database once a minute (the instance can restart any time).
  type NjtCallKind = "rail_login" | "rail_data" | "bus_login" | "bus_data";
  const njtCallsPending = new Map<string, number>();
  function countNjtCall(kind: NjtCallKind) {
    const key = `njt_calls:${easternClock(new Date()).date}:${kind}`;
    njtCallsPending.set(key, (njtCallsPending.get(key) ?? 0) + 1);
    // Rough early warning (this tally restarts with the process; the exact
    // figures are at /api/njt/usage). 40,000 a day is the only published cap.
    if (njtTally.key !== key) { njtTally.key = key; njtTally.n = 0; }
    njtTally.n++;
    if (njtTally.n === 20_000 || njtTally.n === 30_000) console.warn(`[NJT] ${njtTally.n} ${kind} calls so far today — approaching the daily limit; lengthen the cache`);
  }
  const njtTally = { key: "", n: 0 };
  async function flushNjtCalls() {
    if (njtCallsPending.size === 0) return;
    const batch = Array.from(njtCallsPending.entries());
    njtCallsPending.clear();
    try {
      await njtKv();
      for (const [key, n] of batch) {
        await pool.query(
          "INSERT INTO server_kv (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = (server_kv.value::int + EXCLUDED.value::int)::text, updated_at = now()",
          [key, String(n)],
        );
      }
    } catch (e) {
      // Put the counts back so the next flush retries them.
      for (const [key, n] of batch) njtCallsPending.set(key, (njtCallsPending.get(key) ?? 0) + n);
      console.warn("[NJT] could not save call counts:", (e as Error).message);
    }
  }
  setInterval(() => { void flushNjtCalls(); }, 60_000).unref();

  app.get("/api/njt/usage", async (_req, res) => {
    try {
      await flushNjtCalls();
      await njtKv();
      const rows = await pool.query("SELECT key, value FROM server_kv WHERE key LIKE 'njt_calls:%' ORDER BY key DESC LIMIT 60");
      const days: Record<string, Record<string, number>> = {};
      for (const r of rows.rows as Array<{ key: string; value: string }>) {
        const [, date, kind] = r.key.split(":");
        (days[date] ??= {})[kind] = parseInt(r.value, 10) || 0;
      }
      res.json({ today: easternClock(new Date()).date, days });
    } catch (e) {
      res.status(500).json({ error: "Could not read NJ Transit usage" });
    }
  });

  // One login per UTC day and per service (rail, bus), saved in
  // the database so restarts reuse it. If NJ Transit rejects a saved token the
  // store logs in again, at most once every 30 minutes so a persistent problem
  // cannot burn through the handful of logins allowed per day.
  function njtTokenStore(kvKey: string, kind: NjtCallKind, loginUrl: string) {
    const cache = { token: "", dateKey: "" };
    let inFlight: Promise<string> | null = null;
    let lastForced = 0;
    const today = () => new Date().toISOString().slice(0, 10);
    const login = async (): Promise<string> => {
      const username = process.env.NJTransit_Username;
      const password = process.env.NJTransit_Password;
      if (!username || !password) throw new Error("NJT credentials not configured");
      const form = new FormData();
      form.append("username", username);
      form.append("password", password);
      countNjtCall(kind);
      const res = await fetch(loginUrl, { method: "POST", body: form });
      const json = await res.json() as { Authenticated: string; UserToken: string; errorMessage?: string };
      if (json.Authenticated !== "True" || !json.UserToken) {
        throw new Error(`NJT authentication failed${json.errorMessage ? `: ${json.errorMessage}` : ""}`);
      }
      cache.token = json.UserToken;
      cache.dateKey = today();
      try {
        await njtKv();
        await pool.query(
          "INSERT INTO server_kv (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()",
          [kvKey, JSON.stringify({ token: cache.token, dateKey: cache.dateKey })]
        );
      } catch (e) {
        console.warn(`[NJT] could not save ${kvKey}:`, (e as Error).message);
      }
      return cache.token;
    };
    const once = (fn: () => Promise<string>) => {
      if (!inFlight) inFlight = fn().finally(() => { inFlight = null; });
      return inFlight;
    };
    return {
      get(): Promise<string> {
        if (cache.token && cache.dateKey === today()) return Promise.resolve(cache.token);
        return once(async () => {
          try {
            await njtKv();
            const saved = await pool.query("SELECT value FROM server_kv WHERE key = $1", [kvKey]);
            const row = saved.rows[0] ? JSON.parse(saved.rows[0].value) as { token: string; dateKey: string } : null;
            if (row?.token && row.dateKey === today()) {
              cache.token = row.token;
              cache.dateKey = row.dateKey;
              return row.token;
            }
          } catch (e) {
            console.warn(`[NJT] could not read ${kvKey}:`, (e as Error).message);
          }
          return login();
        });
      },
      /** The token was rejected: log in again unless that was tried recently. Null = not now. */
      renew(rejected: string): Promise<string | null> {
        if (cache.token && cache.token !== rejected) return Promise.resolve(cache.token); // someone already renewed
        if (Date.now() - lastForced < 30 * 60_000) return Promise.resolve(null);
        lastForced = Date.now();
        console.warn(`[NJT] ${kvKey} was rejected, logging in again`);
        return once(login);
      },
    };
  }
  const isBadToken = (body: unknown) => /invalid token|token (is )?(invalid|expired)/i.test(String((body as any)?.errorMessage ?? ""));

  /** POST to an NJ Transit API with the saved token; one fresh login and retry if the token is rejected. */
  async function njtPost(store: ReturnType<typeof njtTokenStore>, kind: NjtCallKind, url: string, fields: Record<string, string>): Promise<unknown> {
    const call = async (token: string) => {
      const form = new FormData();
      form.append("token", token);
      for (const [k, v] of Object.entries(fields)) form.append(k, v);
      countNjtCall(kind);
      const res = await fetch(url, { method: "POST", body: form });
      const text = await res.text();
      try { return JSON.parse(text) as unknown; } catch { return null; }
    };
    const token = await store.get();
    const body = await call(token);
    if (!isBadToken(body)) return body;
    const fresh = await store.renew(token);
    if (!fresh) throw new Error("NJT token rejected");
    return call(fresh);
  }

  const njtRailTokens = njtTokenStore("njt_token", "rail_login", "https://raildata.njtransit.com/api/TrainData/getToken");
  const njtRailPost = (method: string, fields: Record<string, string> = {}) =>
    njtPost(njtRailTokens, "rail_data", `https://raildata.njtransit.com/api/TrainData/${method}`, fields);

  app.get("/api/njt/departures", async (req, res) => {
    try {
      const station = (req.query.station as string || "").toUpperCase();
      if (!station) return res.status(400).json({ error: "station query param required" });

      const cached = njtStationCache.get(station);
      if (cached && Date.now() - cached.fetchedAt < 60_000) {
        return res.json(cached.data);
      }

      const raw = await njtRailPost("getTrainSchedule19Rec", { station: station, line: "" }) as {
        STATION_2CHAR: string;
        STATIONNAME: string;
        ITEMS: Array<{
          SCHED_DEP_DATE: string;
          DESTINATION: string;
          TRACK: string;
          LINE: string;
          LINECODE: string;
          LINEABBREVIATION: string;
          TRAIN_ID: string;
          STATUS: string;
          SEC_LATE: string;
        }>;
      };

      if (!raw || !raw.ITEMS) {
        return res.status(502).json({ error: "Invalid response from NJT API" });
      }

      const departures = raw.ITEMS.map(item => ({
        trainId: item.TRAIN_ID,
        destination: item.DESTINATION.replace(/&#\d+;/g, "").trim(),
        track: item.TRACK,
        line: item.LINE,
        lineCode: item.LINECODE,
        lineAbbr: item.LINEABBREVIATION,
        scheduledDep: item.SCHED_DEP_DATE,
        status: item.STATUS?.trim() || "",
        secLate: parseInt(item.SEC_LATE) || 0,
      }));

      const payload = { stationCode: raw.STATION_2CHAR, stationName: raw.STATIONNAME, departures };
      njtStationCache.set(station, { data: payload, fetchedAt: Date.now() });
      res.json(payload);
    } catch (error) {
      console.error("Error fetching NJT departures:", error);
      res.status(500).json({ error: "Failed to fetch NJT departures" });
    }
  });

  app.get("/api/njt/stations", async (_req, res) => {
    try {
      const data = await njtRailPost("getStationList");
      res.json(data);
    } catch (error) {
      console.error("Error fetching NJT stations:", error);
      res.status(500).json({ error: "Failed to fetch NJT stations" });
    }
  });

  // NJT arrivals in the same {destination, subtitle, arrivalMinutes} format as subway/LIRR
  // ── NJ Transit BUS (BUSDV2 API — same credentials as rail, different host) ──
  const njtBusTokens = njtTokenStore("njt_bus_token", "bus_login", "https://pcsdata.njtransit.com/api/BUSDV2/authenticateUser");
  const njtBusCache = new Map<string, { data: unknown; fetchedAt: number }>();
  const njtBusPost = (method: string, fields: Record<string, string>): Promise<unknown> =>
    njtPost(njtBusTokens, "bus_data", `https://pcsdata.njtransit.com/api/BUSDV2/${method}`, fields);

  // Route list for the settings picker (cached 24h)
  app.get("/api/njtbus/routes", async (_req, res) => {
    try {
      const cached = njtBusCache.get("routes");
      if (cached && Date.now() - cached.fetchedAt < 24 * 3600_000) return res.json(cached.data);
      const raw = await njtBusPost("getBusRoutes", {}) as Array<{ BusRouteID: string; BusRouteDescription: string }>;
      const routes = raw.map(r => ({ route: r.BusRouteID, description: r.BusRouteDescription }));
      njtBusCache.set("routes", { data: routes, fetchedAt: Date.now() });
      res.json(routes);
    } catch (error) {
      console.error("Error fetching NJT bus routes:", error);
      res.status(500).json({ error: "Failed to fetch NJT bus routes" });
    }
  });

  // Stops served by a route (cached 24h per route)
  app.get("/api/njtbus/stops", async (req, res) => {
    try {
      const route = (req.query.route as string || "").trim();
      if (!route) return res.status(400).json({ error: "route query param required" });
      const key = `stops-${route}`;
      const cached = njtBusCache.get(key);
      if (cached && Date.now() - cached.fetchedAt < 24 * 3600_000) return res.json(cached.data);
      const raw = await njtBusPost("getStops", { route }) as Array<{ busstopdescription: string; busstopnumber: string }>;
      const stops = raw.map(s => ({ name: s.busstopdescription, stop: s.busstopnumber }));
      njtBusCache.set(key, { data: stops, fetchedAt: Date.now() });
      res.json(stops);
    } catch (error) {
      console.error("Error fetching NJT bus stops:", error);
      res.status(500).json({ error: "Failed to fetch NJT bus stops" });
    }
  });

  // Direction discovery: BUSDV2 has no direction-listing method, so we derive
  // candidates from live departure headsigns and validate each against
  // getStops. Matching is exact and case-sensitive, and invalid values fall
  // back to the first direction's stops — so we group candidates by the
  // DISTINCT stop-set each returns rather than trusting labels directly.
  app.get("/api/njtbus/directions", async (req, res) => {
    try {
      const route = (req.query.route as string || "").trim();
      if (!route) return res.status(400).json({ error: "route query param required" });
      const key = `dirs-${route}`;
      const cached = njtBusCache.get(key);
      if (cached && Date.now() - cached.fetchedAt < 24 * 3600_000) return res.json(cached.data);

      type RawStop = { busstopdescription: string; busstopnumber: string };
      const allStops = await njtBusPost("getStops", { route }) as RawStop[];
      const toStops = (raw: RawStop[]) => raw.map(s => ({ name: s.busstopdescription, stop: s.busstopnumber }));
      const setKey = (raw: RawStop[]) => raw.map(s => s.busstopnumber).sort().join(",");

      // Sample live headsigns at a spread of the route's stops
      const titleCase = (s: string) => s.toLowerCase().replace(/(^|[\s\-\/])[a-z]/g, (c) => c.toUpperCase());
      const fullPhrases = new Set<string>();
      const segments = new Set<string>();
      const sampleIdxs = Array.from(new Set([0, Math.floor(allStops.length / 3), Math.floor((2 * allStops.length) / 3), allStops.length - 1]))
        .filter(i => i >= 0 && i < allStops.length);
      for (const i of sampleIdxs) {
        try {
          const dv = await njtBusPost("getBusDV", { stop: allStops[i].busstopnumber }) as { DVTrip?: Array<{ public_route: string; header: string }> };
          for (const t of dv.DVTrip || []) {
            if (t.public_route !== route || !t.header) continue;
            const phrase = t.header.replace(new RegExp(`^${route}\\s+`), "").trim();
            if (!phrase) continue;
            fullPhrases.add(titleCase(phrase));
            for (const part of phrase.split(/[\-\/]/)) {
              const p = part.trim();
              if (p.length >= 3) segments.add(titleCase(p));
            }
          }
        } catch {}
      }

      // The route description's dash-separated tokens name its endpoints —
      // NJT uses those as direction values, and unlike live headsigns they
      // don't disappear during off-hours
      const descTokens = new Set<string>();
      try {
        const routesRaw = (njtBusCache.get("routes")?.data
          ?? await njtBusPost("getBusRoutes", {})) as Array<{ route?: string; description?: string; BusRouteID?: string; BusRouteDescription?: string }>;
        const entry = routesRaw.find(r => (r.route ?? r.BusRouteID) === route);
        const desc = entry?.description ?? entry?.BusRouteDescription ?? "";
        for (const part of desc.split(/\s+-\s+/)) {
          const p = part.trim();
          if (p.length >= 3) descTokens.add(titleCase(p));
        }
      } catch {}

      // Full headsign phrases, then description endpoints, then headsign
      // fragments — so a fragment can't claim a stop-set's label
      const bySet = new Map<string, { direction: string; stops: { name: string; stop: string }[] }>();
      const seen = new Set<string>();
      const ordered = [...Array.from(fullPhrases), ...Array.from(descTokens), ...Array.from(segments)]
        .filter(c => !seen.has(c) && (seen.add(c), true))
        .slice(0, 12);
      for (const cand of ordered) {
        try {
          const raw = await njtBusPost("getStops", { route, direction: cand }) as RawStop[];
          if (!raw.length) continue;
          const k = setKey(raw);
          if (!bySet.has(k)) bySet.set(k, { direction: cand, stops: toStops(raw) });
        } catch {}
      }

      const directions = Array.from(bySet.values());
      // If only one direction got labeled, offer the remaining stops as the
      // other choice rather than collapsing to a flat list
      if (directions.length === 1) {
        const labeled = new Set(directions[0].stops.map(s => s.stop));
        const rest = allStops.filter(s => !labeled.has(s.busstopnumber));
        if (rest.length >= 3) directions.push({ direction: "Other Direction", stops: toStops(rest) });
      }
      const data = directions.length >= 2
        ? { directions }
        : { directions: [{ direction: "All Stops", stops: toStops(allStops) }] };
      njtBusCache.set(key, { data, fetchedAt: Date.now() });
      res.json(data);
    } catch (error) {
      console.error("Error deriving NJT bus directions:", error);
      res.status(500).json({ error: "Failed to derive NJT bus directions" });
    }
  });

  // Live departures at a stop — every route serving it, interleaved by time
  app.get("/api/njtbus/arrivals", async (req, res) => {
    try {
      const stop = (req.query.stop as string || "").trim();
      const stopName = (req.query.stopName as string || "").trim();
      if (!stop) return res.status(400).json({ error: "stop query param required" });

      const key = `dv-${stop}`;
      const cached = njtBusCache.get(key);
      let trips: Array<{ public_route: string; header: string; departurestatus: string; sched_dep_time: string }>;
      if (cached && Date.now() - cached.fetchedAt < 60_000) {
        trips = cached.data as typeof trips;
      } else {
        const raw = await njtBusPost("getBusDV", { stop }) as { DVTrip?: typeof trips };
        trips = raw.DVTrip || [];
        njtBusCache.set(key, { data: trips, fetchedAt: Date.now() });
      }

      const now = Date.now();
      const parsed: { mins: number; line: string; headsign: string }[] = [];
      for (const t of trips) {
        let mins: number | null = null;
        const inMatch = (t.departurestatus || "").match(/in\s+(\d+)\s*min/i);
        if (inMatch) mins = parseInt(inMatch[1]);
        else {
          const sched = new Date(t.sched_dep_time);
          if (!isNaN(sched.getTime())) mins = Math.round((sched.getTime() - now) / 60000);
        }
        if (mins !== null && mins >= 0) {
          parsed.push({ mins, line: `NJB-${t.public_route}`, headsign: t.header || "" });
        }
      }
      parsed.sort((a, b) => a.mins - b.mins);
      const top = parsed.slice(0, 3);

      res.json({
        line: top[0]?.line || "NJB",
        direction: "bus",
        destination: top[0]?.headsign?.replace(/^\S+\s+/, "") || "NJ Transit",
        subtitle: stopName || `Stop ${stop}`,
        arrivalMinutes: top.map(d => d.mins),
        arrivalLines: top.map(d => d.line),
        isBus: true,
      });
    } catch (error) {
      console.error("Error fetching NJT bus departures:", error);
      res.status(500).json({ error: "Failed to fetch NJT bus departures" });
    }
  });

  app.get("/api/njt/arrivals", async (req, res) => {
    try {
      const { stop, direction, line } = req.query as { stop?: string; direction?: string; line?: string };
      if (!stop) return res.status(400).json({ error: "stop query param required" });

      const stationCode = njtStationCodeMap[stop] || stop.toUpperCase();
      // Each departure is kept as an absolute time, so a cached answer stays
      // correct as the minutes count down. That lets one NJ Transit call serve
      // a station for 5 minutes; it is refreshed every minute once a train is
      // within 15 minutes, when delays and cancellations matter most.
      type NjtDep = { destination: string; lineCode: string; at: number; scheduled: boolean };
      const nowSec = Math.floor(Date.now() / 1000);
      const cached = njtArrivalsCache.get(stationCode);
      const soon = cached?.departures.some((d) => d.at >= nowSec - 60 && d.at - nowSec <= 15 * 60);
      const maxAge = soon ? 60_000 : 300_000;
      let payload: { stationName: string; departures: NjtDep[] };

      if (cached && Date.now() - cached.fetchedAt < maxAge) {
        payload = cached;
      } else {
        // If NJ Transit cannot be reached (down, daily limit, login rejected) the
        // tile uses the last answer if it is recent, else the published timetable.
        try {
          const raw = await njtRailPost("getTrainSchedule19Rec", { station: stationCode, line: "" }) as { STATIONNAME: string; ITEMS: Array<{ DESTINATION: string; LINECODE: string; SCHED_DEP_DATE: string; STATUS: string; SEC_LATE: string }> };
          if (!raw?.ITEMS) throw new Error("Invalid NJT response");
          const fetchedSec = Math.floor(Date.now() / 1000);
          const departures: NjtDep[] = [];
          for (const item of raw.ITEMS) {
            const status = item.STATUS?.trim() || "";
            if (/cancel/i.test(status)) continue;
            // NJ Transit sends New York clock times; the server runs in UTC.
            const sched = parseEasternTime(item.SCHED_DEP_DATE);
            const inMatch = status.match(/in\s+(\d+)\s*min/i);
            // A blank status means no live estimate yet: the timetable time.
            const scheduled = status === "";
            const at = inMatch ? fetchedSec + parseInt(inMatch[1]) * 60
              : sched ? Math.floor(sched.getTime() / 1000) + (scheduled ? 0 : parseInt(item.SEC_LATE) || 0)
              : null;
            if (at === null) continue;
            departures.push({ destination: item.DESTINATION.replace(/&#\d+;?/g, "").trim(), lineCode: item.LINECODE, at, scheduled });
          }
          const fresh = { stationName: raw.STATIONNAME, departures, fetchedAt: Date.now() };
          njtArrivalsCache.set(stationCode, fresh);
          payload = fresh;
        } catch (e) {
          console.warn("[NJT] live departures unavailable:", (e as Error).message);
          payload = cached && Date.now() - cached.fetchedAt < 30 * 60_000 ? cached : { stationName: stop, departures: [] };
        }
      }

      // NJT direction filter: Inbound = towards NY Penn (destination contains "New York")
      // Outbound = everything else. For Atlantic City line: inbound = towards Philadelphia.
      const isInbound = direction === "Uptown";
      const isACLine = line?.includes("AC");

      const filtered = payload.departures.filter(d => {
        const dest = d.destination.toUpperCase();
        if (isACLine) {
          const towardsPHL = dest.includes("PHILADELPHIA") || dest.includes("PHIL");
          return isInbound ? towardsPHL : !towardsPHL;
        }
        const towardsNY = dest.includes("NEW YORK") || dest.includes("SEC") || dest.includes("PENN STATION");
        return isInbound ? towardsNY : !towardsNY;
      });

      // The station lookup returns every line's departures (line filter is
      // blank), so label each train with its actual line for correct badges
      const njtCodeToLine: Record<string, string> = {
        NE: "NJT-NE", NC: "NJT-NC", RV: "NJT-RV", ME: "NJT-ME",
        MC: "NJT-MC", ML: "NJT-ML", PV: "NJT-PV", AC: "NJT-AC",
        // alternate codes the NJT feed sometimes uses for Main/Bergen
        BC: "NJT-ML", MB: "NJT-ML",
      };

      const parsedDeps: { mins: number; line: string; scheduled: boolean; at: number }[] = [];
      for (const dep of filtered) {
        const mins = Math.floor((dep.at - nowSec) / 60);
        if (mins < 0) continue;
        parsedDeps.push({ mins, line: njtCodeToLine[dep.lineCode?.toUpperCase()] || line || "NJT", scheduled: dep.scheduled, at: dep.at });
      }
      parsedDeps.sort((a, b) => a.mins - b.mins);

      // Timetable times after the live ones (or instead of them when NJ
      // Transit gave nothing). Direction: a train heads in when it ends nearer
      // New York Penn (Philadelphia on the Atlantic City line) than this station.
      const hereLL = railStopCoords.njt[stop];
      const schedStop = hereLL ? nearestScheduleStop("njt", hereLL[0], hereLL[1]) : null;
      const schedInfo = scheduleInfo("njt");
      if (schedStop && schedInfo) {
        const njtRouteToLine: Record<string, string> = {
          NEC: "NJT-NE", NJCL: "NJT-NC", NJCLL: "NJT-NC", RARV: "NJT-RV", MNE: "NJT-ME", MNEG: "NJT-ME",
          BNTN: "NJT-MC", BNTNM: "NJT-MC", MNBN: "NJT-ML", MNBNP: "NJT-ML", PASC: "NJT-PV", ATLC: "NJT-AC",
        };
        const hub: [number, number] = isACLine ? [39.9566, -75.1823] : [40.7506, -73.9935];
        const d2 = (p: [number, number]) => (p[0] - hub[0]) ** 2 + ((p[1] - hub[1]) * 0.76) ** 2;
        const lineOf = (route: string) => njtRouteToLine[schedInfo.routeNames.get(route) ?? ""];
        const lastLive = parsedDeps.length ? parsedDeps[parsedDeps.length - 1].mins : -Infinity;
        const sched = upcomingScheduled("njt", schedStop, (d) => {
          const end = schedInfo.stops.get(d.last);
          if (!lineOf(d.route) || !end || d.last === schedStop) return false;
          if (isACLine !== (lineOf(d.route) === "NJT-AC")) return false;
          return (d2(end) < d2(hereLL)) === isInbound;
        }, { limit: 6 });
        for (const d of sched) {
          if (d.minutes > lastLive + 4) parsedDeps.push({ mins: d.minutes, line: lineOf(d.route), scheduled: true, at: d.at });
        }
      }
      const topDeps = parsedDeps.slice(0, 3);
      const arrivalMinutes = topDeps.map(d => d.mins);

      const njtLineDestinations: Record<string, { inbound: string; outbound: string }> = {
        "NJT-NE": { inbound: "New York", outbound: "Trenton" },
        "NJT-NC": { inbound: "New York", outbound: "Bay Head" },
        "NJT-RV": { inbound: "New York", outbound: "High Bridge" },
        "NJT-ME": { inbound: "New York", outbound: "Dover / Gladstone" },
        "NJT-MC": { inbound: "New York", outbound: "Hackettstown" },
        "NJT-ML": { inbound: "New York", outbound: "Mahwah" },
        "NJT-PV": { inbound: "New York", outbound: "Spring Valley" },
        "NJT-AC": { inbound: "Philadelphia", outbound: "Atlantic City" },
      };
      const lineDests = njtLineDestinations[line || ""] || { inbound: "New York", outbound: "Outbound" };
      const destination = isInbound ? lineDests.inbound : lineDests.outbound;

      const arrivalLines = topDeps.map(d => d.line);
      res.json({
        line: topDeps[0]?.line || line || "NJT",
        direction: direction || "Uptown",
        destination,
        subtitle: payload.stationName || stop,
        arrivalMinutes,
        arrivalScheduled: topDeps.map(d => d.scheduled),
        arrivalTimes: topDeps.map(d => d.at),
        arrivalLines,
      });
    } catch (error) {
      console.error("Error fetching NJT arrivals:", error);
      res.status(500).json({ error: "Failed to fetch NJT arrivals" });
    }
  });

  // ── Driving / Google Maps ──────────────────────────────────────────────────

  app.get("/api/driving/route", async (req, res) => {
    const { origin, destination } = req.query as { origin?: string; destination?: string };
    if (!origin || !destination) {
      return res.status(400).json({ error: "origin and destination query params required" });
    }

    const apiKey = process.env.GOOGLE_MAPS_API_KEY;
    if (!apiKey || apiKey === "YOUR_KEY_HERE") {
      return res.status(503).json({ error: "Google Maps API key not configured" });
    }

    try {
      const url = new URL("https://maps.googleapis.com/maps/api/directions/json");
      url.searchParams.set("origin", origin);
      url.searchParams.set("destination", destination);
      url.searchParams.set("departure_time", "now");
      url.searchParams.set("traffic_model", "best_guess");
      url.searchParams.set("key", apiKey);

      const response = await fetch(url.toString());
      if (!response.ok) {
        return res.status(502).json({ error: "Google Maps API request failed" });
      }

      const data = await response.json() as any;
      if (data.status !== "OK" || !data.routes?.length) {
        return res.status(404).json({ error: data.error_message || "No route found" });
      }

      const route = data.routes[0];
      const leg = route.legs[0];
      const summary: string = route.summary || "";

      // Parse interstate from summary (e.g. "I-278 W", "I-95 N")
      const interstateMatch = summary.match(/^I-(\d+)/i);
      let isInterstate = !!interstateMatch;
      let interstateNumber = interstateMatch ? interstateMatch[1] : null;

      // If the summary isn't an interstate, check every step of the journey;
      // show the interstate the route spends the most distance on
      if (!isInterstate) {
        const distByNumber = new Map<string, number>();
        for (const step of leg.steps || []) {
          const stepText: string = step.html_instructions || "";
          const stepMatches = stepText.match(/I-(\d+)/g);
          if (stepMatches) {
            const stepDist = step.distance?.value ?? 0;
            for (const m of Array.from(new Set(stepMatches))) {
              const num = m.slice(2);
              distByNumber.set(num, (distByNumber.get(num) || 0) + stepDist);
            }
          }
        }
        if (distByNumber.size > 0) {
          isInterstate = true;
          interstateNumber = Array.from(distByNumber.entries()).sort((a, b) => b[1] - a[1])[0][0];
        }
      }

      // Duration with and without traffic
      const durationSeconds: number = leg.duration?.value ?? 0;
      const durationTrafficSeconds: number = leg.duration_in_traffic?.value ?? durationSeconds;

      // Show delay badge when traffic adds ≥10% or 5+ minutes
      const trafficExtra = durationTrafficSeconds - durationSeconds;
      const hasTrafficDelay = trafficExtra >= 300 || (durationSeconds > 0 && trafficExtra / durationSeconds >= 0.1);

      // Extract city names from leg addresses
      const extractCity = (addr: string): string => {
        // Google addresses look like "Jamaica, Queens, NY 11435, USA" or "Midtown, New York, NY"
        const parts = addr.split(",").map((p) => p.trim());
        return parts[0] || addr;
      };

      const originCity = extractCity(leg.start_address || origin);
      const destCity = extractCity(leg.end_address || destination);

      res.json({
        durationSeconds,
        durationTrafficSeconds,
        mainRoute: summary,
        isInterstate,
        interstateNumber,
        hasTrafficDelay,
        originCity,
        destCity,
      });
    } catch (error) {
      console.error("Error fetching driving route:", error);
      res.status(500).json({ error: "Failed to fetch driving route" });
    }
  });

  // Geocode an address to coordinates (for the onboarding geospatial suggester)
  app.get("/api/geocode", async (req, res) => {
    const address = (req.query.address as string || "").trim();
    if (!address) return res.status(400).json({ error: "address query param required" });
    const apiKey = process.env.GOOGLE_MAPS_API_KEY;
    if (!apiKey || apiKey === "YOUR_KEY_HERE") return res.status(503).json({ error: "Google Maps API key not configured" });
    try {
      const url = new URL("https://maps.googleapis.com/maps/api/geocode/json");
      url.searchParams.set("address", address);
      url.searchParams.set("key", apiKey);
      const r = await fetch(url.toString());
      const data = await r.json() as any;
      const loc = data.results?.[0]?.geometry?.location;
      if (!loc) return res.status(404).json({ error: "No geocode result" });
      res.json({ lat: loc.lat, lon: loc.lng });
    } catch (error) {
      console.error("Error geocoding address:", error);
      res.status(500).json({ error: "Failed to geocode address" });
    }
  });

  // Driving autocomplete suggestions (proxies Google Places Autocomplete)
  app.get("/api/driving/autocomplete", async (req, res) => {
    const { input } = req.query as { input?: string };
    if (!input || input.trim().length < 2) return res.json({ predictions: [] });

    const apiKey = process.env.GOOGLE_MAPS_API_KEY;
    if (!apiKey || apiKey === "YOUR_KEY_HERE") return res.json({ predictions: [] });

    try {
      const url = new URL("https://maps.googleapis.com/maps/api/place/autocomplete/json");
      url.searchParams.set("input", input);
      url.searchParams.set("components", "country:us");
      url.searchParams.set("key", apiKey);

      const response = await fetch(url.toString());
      const data = await response.json() as any;
      const predictions = (data.predictions || []).slice(0, 5).map((p: any) => ({
        description: p.description,
        placeId: p.place_id,
      }));
      res.json({ predictions });
    } catch {
      res.json({ predictions: [] });
    }
  });

  const httpServer = createServer(app);

  return httpServer;
}
