// Setup adapters for the commuter railroads and NYC Ferry. They plug into the
// same "near you / pick a line / pick a stop and direction" screens that the
// subway and PATH use (pages/Setup.tsx on the phone, pages/TabletSetup.tsx on
// the tablet).
import { stopIdMap, lineToColor } from "@shared/stopMetadata";
import { subwayStopCoords } from "@shared/subwayStopCoords";
import { railStopCoords } from "@shared/railStopCoords";
import { NJT_LINES } from "@/lib/njtStations";
import { FERRY_LINES, FERRY_LINE_MAP } from "@/lib/ferryConfig";
import type { SuggestedPlatform } from "@/lib/subwaySuggest";
import type { ModeAdapter, RouteMeta } from "@/pages/Setup";
import sirIcon from "@assets/moovmii/MTA Icons/src/svg/sir.svg";
import ferryER from "@assets/ferry-routes/ferry-ER.png";
import ferryRW from "@assets/ferry-routes/ferry-RW.png";
import ferrySB from "@assets/ferry-routes/ferry-SB.png";
import ferryAS from "@assets/ferry-routes/ferry-AS.png";
import ferryRS from "@assets/ferry-routes/ferry-RS.png";
import ferrySG from "@assets/ferry-routes/ferry-SG.png";
import ferryGI from "@assets/ferry-routes/ferry-GI.png";

// The NYC Ferry mark in each route's color.
export const FERRY_ICONS: Record<string, string> = { ER: ferryER, RW: ferryRW, SB: ferrySB, AS: ferryAS, RS: ferryRS, SG: ferrySG, GI: ferryGI };
export const ferryIconFor = (line: string) => FERRY_ICONS[line.replace("FERRY-", "")] ?? ferryER;

type Dir = "Uptown" | "Downtown";
type Coord = [number, number];
const dist = (aLat: number, aLon: number, b: Coord) => {
  const R = 6371000, rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b[0] - aLat), dLon = rad(b[1] - aLon);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(rad(aLat)) * Math.cos(rad(b[0])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
};

// One railroad: its lines, each line's stations in order, and where they are.
type RailSystem = {
  id: string;
  title: string;
  lines: { id: string; name: string; color: string; icon?: string; stations: string[] }[];
  coord: (station: string, lineId: string) => Coord | undefined;
  // Stations where trains only leave one way (the city terminal, the far end).
  onlyDir: Record<string, Dir>;
  dirLabel: (dir: string, lineId: string) => string;
};

function railAdapter(sys: RailSystem): ModeAdapter {
  const sid = (name: string) => `${sys.id}:${name}`;
  const nameOf = (stopId: string) => stopId.slice(sys.id.length + 1);
  const byId = new Map(sys.lines.map((l) => [l.id, l]));
  const meta = (id: string): RouteMeta => {
    const l = byId.get(id);
    return { id, label: l?.name ?? id, color: l?.color ?? "#555", icon: l?.icon };
  };
  const linesAt = (name: string) => sys.lines.filter((l) => l.stations.includes(name)).map((l) => l.id);
  const dirsAt = (name: string): Dir[] => (sys.onlyDir[name] ? [sys.onlyDir[name]] : ["Uptown", "Downtown"]);
  return {
    title: sys.title,
    noun: "station",
    owns: (line) => byId.has(line),
    routes: sys.lines.map((l) => meta(l.id)),
    getRouteStations: (id) => (byId.get(id)?.stations ?? []).map((name) => ({ stopId: sid(name), name })),
    getRoutesAtStop: (stopId) => linesAt(nameOf(stopId)),
    getStopDirections: (stopId) => dirsAt(nameOf(stopId)),
    dirLabelFor: sys.dirLabel,
    routeColor: (id) => byId.get(id)?.color ?? "#555",
    routeIcon: (id) => byId.get(id)?.icon,
    routeMeta: meta,
    // Nearest stations first; one card per station, direction and line, since
    // each line at a station is its own item on the display.
    getNearby: (lat, lon) => {
      const seen = new Map<string, number>();
      for (const l of sys.lines) for (const name of l.stations) {
        if (seen.has(name)) continue;
        const c = sys.coord(name, l.id);
        if (c) seen.set(name, dist(lat, lon, c));
      }
      const cards: SuggestedPlatform[] = [];
      for (const [name] of Array.from(seen.entries()).sort((a, b) => a[1] - b[1]).slice(0, 4)) {
        for (const line of linesAt(name).slice(0, 3)) for (const direction of dirsAt(name)) {
          cards.push({ key: `${sys.id}|${name}|${line}|${direction}`, station: name, direction, directionLabel: `${sys.dirLabel(direction, line)} · ${byId.get(line)?.name ?? ""}`, lines: [line], saveConfigs: [] });
        }
        if (cards.length >= 8) break;
      }
      return cards.slice(0, 8);
    },
  };
}

const hex = (line: string) => (lineToColor[line] || "#555").slice(0, 7);
const mtaLines = (prefix: string, names: string[]) =>
  names.map((name, i) => ({ id: `${prefix}-${i + 1}`, name, color: hex(`${prefix}-${i + 1}`), stations: Object.keys(stopIdMap[`${prefix}-${i + 1}`] || {}) }));

const lirr: RailSystem = {
  id: "lirr", title: "LIRR Setup",
  lines: mtaLines("LIRR", ["Babylon", "Hempstead", "Oyster Bay", "Ronkonkoma", "Montauk", "Long Beach", "Far Rockaway", "West Hempstead", "Port Washington", "Port Jefferson"]),
  coord: (name, line) => railStopCoords.lirr[stopIdMap[line]?.[name]],
  onlyDir: { "Penn Station": "Downtown", "Grand Central": "Downtown", "Atlantic Terminal": "Downtown" },
  dirLabel: (d) => (d === "Uptown" ? "To New York" : "From New York"),
};
const mnr: RailSystem = {
  id: "mnr", title: "Metro-North Setup",
  lines: mtaLines("MNR", ["Hudson", "Harlem", "New Haven", "New Canaan", "Danbury", "Waterbury"]),
  coord: (name, line) => railStopCoords.mnr[stopIdMap[line]?.[name]],
  onlyDir: { "Grand Central": "Uptown", "Grand Central Terminal": "Uptown" },
  // Metro-North stores "Downtown" for trains toward Grand Central.
  dirLabel: (d) => (d === "Downtown" ? "To Grand Central" : "From Grand Central"),
};
const sir: RailSystem = {
  id: "sir", title: "Staten Island Railway Setup",
  lines: [{ id: "SIR", name: "Staten Island Railway", color: "#0039A6", icon: sirIcon, stations: Object.keys(stopIdMap.SIR || {}) }],
  coord: (name) => subwayStopCoords[stopIdMap.SIR?.[name]],
  onlyDir: { "St George": "Downtown", "Tottenville": "Uptown" },
  dirLabel: (d) => (d === "Uptown" ? "To St George" : "To Tottenville"),
};
const njt: RailSystem = {
  id: "njt", title: "NJ Transit Setup",
  lines: NJT_LINES,
  coord: (name) => railStopCoords.njt[name],
  onlyDir: { "New York Penn Station": "Downtown", "Philadelphia": "Downtown", "Atlantic City Rail Terminal": "Uptown" },
  dirLabel: (d, line) => (line === "NJT-AC" ? (d === "Uptown" ? "To Philadelphia" : "To Atlantic City") : d === "Uptown" ? "To New York" : "From New York"),
};

// ---- NYC Ferry ----
// A landing is stored by its stop id, and every route that calls there shares
// one item on the display.
const FERRY_OUT: Record<string, string> = { ER: "East 34th Street", SB: "Governors Island", AS: "East 90th St", RS: "Ferry Point Park", SG: "St. George", RW: "Rockaway", GI: "Governors Island" };
const WALL_ST = "87";
const ferryLines = FERRY_LINES.filter((l) => l.stops.length > 0);
const ferryRouteId = (line: string) => line.replace("FERRY-", "");
const ferryDirLabel = (dir: string, line: string) => (dir === "Inbound" ? "To Wall St/Pier 11" : `To ${FERRY_OUT[ferryRouteId(line)] ?? "the far end"}`);
const ferryStopName = (id: string) => { for (const l of ferryLines) { const s = l.stops.find((x) => x.id === id); if (s) return s.name; } return id; };
const ferryLinesAt = (id: string) => ferryLines.filter((l) => l.stops.some((s) => s.id === id)).map((l) => `FERRY-${l.routeId}`);
const ferryDirs = (id: string) => (id === WALL_ST ? ["Outbound"] : ["Inbound", "Outbound"]);
function ferryAdapter(): ModeAdapter {
  const meta = (line: string): RouteMeta => {
    const l = FERRY_LINE_MAP[ferryRouteId(line)];
    return { id: line, label: l?.name ?? "Ferry", color: l?.color ?? "#228B9D", icon: ferryIconFor(line), named: true };
  };
  const raw = (stopId: string) => stopId.replace("ferry:", "");
  return {
    title: "Ferry Setup",
    noun: "landing",
    owns: (line) => line.startsWith("FERRY-"),
    routes: ferryLines.map((l) => meta(`FERRY-${l.routeId}`)),
    getRouteStations: (line) => (FERRY_LINE_MAP[ferryRouteId(line)]?.stops ?? []).map((s) => ({ stopId: `ferry:${s.id}`, name: s.name })),
    getRoutesAtStop: (stopId) => ferryLinesAt(raw(stopId)),
    getStopDirections: (stopId) => ferryDirs(raw(stopId)),
    dirLabelFor: ferryDirLabel,
    routeColor: (line) => FERRY_LINE_MAP[ferryRouteId(line)]?.color ?? "#228B9D",
    routeIcon: (line) => ferryIconFor(line),
    routeMeta: meta,
    stopValue: (st) => raw(st.stopId),
    stopLabel: ferryStopName,
    getNearby: (lat, lon) => {
      const ids = Array.from(new Set(ferryLines.flatMap((l) => l.stops.map((s) => s.id)))).filter((id) => railStopCoords.ferry[id]);
      ids.sort((a, b) => dist(lat, lon, railStopCoords.ferry[a]) - dist(lat, lon, railStopCoords.ferry[b]));
      const cards: SuggestedPlatform[] = [];
      for (const id of ids.slice(0, 3)) {
        const lines = ferryLinesAt(id);
        for (const direction of ferryDirs(id)) {
          cards.push({ key: `ferry|${id}|${direction}`, station: ferryStopName(id), stopValue: id, direction: direction as any, directionLabel: direction === "Inbound" ? "To Wall St/Pier 11" : lines.length > 1 ? "Away from Wall St" : ferryDirLabel(direction, lines[0]), lines, saveConfigs: [] });
        }
      }
      return cards;
    },
  };
}

export const RAIL_ADAPTERS: Record<string, () => ModeAdapter> = {
  lirr: () => railAdapter(lirr),
  mnr: () => railAdapter(mnr),
  sir: () => railAdapter(sir),
  njt: () => railAdapter(njt),
  nycferry: ferryAdapter,
};

// Items that share one tile: same-color subway lines at a platform, and every
// ferry route at a landing. Everything else is its own.
export const isFerryLine = (line: string) => line.startsWith("FERRY-");
