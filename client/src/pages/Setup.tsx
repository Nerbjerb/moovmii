import { useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "wouter";
import { Home, Briefcase, ShoppingBag, UtensilsCrossed, MoreHorizontal, Car, Search, Check, Plus, Minus, ChevronUp, ChevronDown, X } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { LINE_ICONS, SUBWAY_LINE_ORDER } from "@/lib/lineIcons";
import { getNearestSubwayPlatforms, getLineStations, getLinesAtStop, getStopDirections, type SuggestedPlatform } from "@/lib/subwaySuggest";
import { getNearestPathPlatforms, getPathRouteStations, getPathRoutesAtStop, getPathStopDirections, pathDirLabel } from "@/lib/pathSuggest";
import { lineToColor, pathRouteOrder, pathRouteShort, pathRouteColors, getSameColorLines } from "@shared/stopMetadata";
import { layoutTiles, MAX_TRANSIT_TILES } from "@shared/tileLayout";
import type { CitibikeStation, CitibikeSlot } from "@/components/CitibikeDockRow";
import { searchDocks } from "@/lib/citibikeSearch";
import moovmiiLogo from "@assets/moovmii logo v2 (White).png";
import sirIcon from "@assets/moovmii/MTA Icons/src/svg/sir.svg";
import pathIcon from "@assets/moovmii/MTA Icons/src/svg/PATH_logo_no_bg.png";
import njTransitIcon from "@assets/moovmii/MTA Icons/src/svg/New_Jersey_Transit_white_cropped_trimmed.png";
import njTransitBusIcon from "@assets/njt vertical logo.png";
import nycFerryIcon from "@assets/NYC_Ferry_Horizontal_White_1768103579529.png";
import citibikeIcon from "@assets/citibike logo.png";
import mtaLogo from "@assets/MTA-logo-white.png";
import nyWaterwayLogo from "@assets/NY Waterway.png";

const font = { fontFamily: "Helvetica, Arial, sans-serif" };
const YELLOW = "#ffffff";
const INOUT = new Set(["7", "L", "J", "Z"]);
const dirLabel = (dir: string, line: string) =>
  INOUT.has(line) ? (dir === "Uptown" ? "Outbound" : "Inbound") : dir;

const LOCATION_OPTIONS = [
  { id: "Home", icon: Home },
  { id: "Workplace", icon: Briefcase },
  { id: "Retail Space", icon: ShoppingBag },
  { id: "Restaurant or Bar", icon: UtensilsCrossed },
  { id: "Other", icon: MoreHorizontal },
];
type ModeDef = { id: string; label: string; img?: string; Icon?: typeof Car };
const MODES: ModeDef[] = [
  { id: "subway", label: "Subway", img: mtaLogo },
  { id: "sir", label: "Staten Island Railroad", img: sirIcon },
  { id: "lirr", label: "Long Island Railroad", img: mtaLogo },
  { id: "mnr", label: "Metro-North Railroad", img: mtaLogo },
  { id: "nycbus", label: "NYC Busses", img: mtaLogo },
  { id: "citibike", label: "Citibike", img: citibikeIcon },
  { id: "nycferry", label: "NYC Ferry", img: nycFerryIcon },
  { id: "path", label: "PATH Train", img: pathIcon },
  { id: "njt", label: "NJ Transit", img: njTransitIcon },
  { id: "njtbus", label: "NJ Transit Bus", img: njTransitBusIcon },
  { id: "nywaterway", label: "NY Waterway (NY/NJ)", img: nyWaterwayLogo },
  { id: "driving", label: "Driving", Icon: Car },
];
// Short labels for the chevron "pizza tracker" (one chevron per selected mode).
const MODE_SHORT: Record<string, string> = {
  subway: "Subway", sir: "SIR", lirr: "LIRR", mnr: "Metro-North", nycbus: "NYC Bus",
  citibike: "Citibike", nycferry: "Ferry", path: "PATH", njt: "NJ Transit",
  njtbus: "NJT Bus", nywaterway: "NY Waterway", driving: "Driving",
};

type Step = "location" | "address" | "transit" | "subway" | "arrange" | "done";
type SubPhase = "suggest" | "lines" | "stations";
type StopCfg = { name: string; dirs: string[]; lines: string[] };

// Modes that have a config sub-flow on the phone. Sequenced in MODES order.
const CONFIG_MODES = ["subway", "path", "citibike", "nycbus"];
// Modes with their own screens instead of the shared suggest/routes/stations flow.
const BESPOKE = ["citibike", "nycbus"];
const BUS_BOROUGHS = [
  { id: "manhattan", name: "Manhattan" }, { id: "brooklyn", name: "Brooklyn" }, { id: "queens", name: "Queens" },
  { id: "bronx", name: "Bronx" }, { id: "staten_island", name: "Staten Island" },
];
type BusPick = { routeId: string; shortName: string; stopId: string; stopName: string; headsign: string };
type BusRoute = { id: string; shortName: string; longName: string };
type BusDir = { directionId: string; headsign: string; stops: { id: string; name: string }[] };
// "30 AV/STEINWAY ST" -> "30 Av/Steinway St"
const titleCase = (t: string) => t.toLowerCase().replace(/(^|[\s/(-])([a-z])/g, (_, a, b) => a + b.toUpperCase());

// Citibike borough filters (mirrors the tablet Citibike screen).
const CB_BOROUGHS = [
  { id: "manhattan", name: "Manhattan" },
  { id: "queens", name: "Queens" },
  { id: "brooklyn", name: "Brooklyn" },
  { id: "bronx", name: "Bronx" },
  { id: "staten_island", name: "Staten Island" },
  { id: "new_jersey", name: "New Jersey" },
];
const CB_BOUNDS: Record<string, { minLat: number; maxLat: number; minLng: number; maxLng: number }> = {
  manhattan: { minLat: 40.693, maxLat: 40.882, minLng: -74.020, maxLng: -73.907 },
  brooklyn: { minLat: 40.570, maxLat: 40.712, minLng: -74.045, maxLng: -73.833 },
  queens: { minLat: 40.607, maxLat: 40.800, minLng: -73.975, maxLng: -73.700 },
  bronx: { minLat: 40.785, maxLat: 40.918, minLng: -73.935, maxLng: -73.748 },
  staten_island: { minLat: 40.477, maxLat: 40.651, minLng: -74.260, maxLng: -74.053 },
  new_jersey: { minLat: 40.688, maxLat: 40.782, minLng: -74.090, maxLng: -73.990 },
};
const cbDist = (aLat: number, aLon: number, bLat: number, bLon: number) => {
  const dLat = aLat - bLat, dLon = aLon - bLon;
  return dLat * dLat + dLon * dLon; // squared euclidean — fine for nearest-sort
};
const CB_MAX = 3; // stations per Citibike row

type RouteMeta = { id: string; label: string; color: string; icon?: string };
// A mode adapter lets the shared config screens render different transit modes.
type ModeAdapter = {
  title: string;
  getNearby: (lat: number, lon: number) => SuggestedPlatform[];
  routes: RouteMeta[];
  getRouteStations: (routeId: string) => { stopId: string; name: string }[];
  getRoutesAtStop: (stopId: string) => string[];
  getStopDirections: (stopId: string) => string[];
  dirLabelFor: (dir: string, routeId: string) => string;
  routeColor: (routeId: string) => string;
  routeIcon: (routeId: string) => string | undefined;
  routeMeta: (routeId: string) => RouteMeta;
};
const subwayAdapter = (): ModeAdapter => ({
  title: "Subway Setup",
  getNearby: (lat, lon) => getNearestSubwayPlatforms(lat, lon, 9),
  routes: SUBWAY_LINE_ORDER.map((l) => ({ id: l, label: l, color: lineToColor[l] || "#8a8a8a", icon: LINE_ICONS[l] })),
  getRouteStations: (line) => getLineStations(line),
  getRoutesAtStop: (stopId) => getLinesAtStop(stopId),
  getStopDirections: (stopId) => getStopDirections(stopId),
  dirLabelFor: (dir, line) => dirLabel(dir, line),
  routeColor: (line) => lineToColor[line] || "#8a8a8a",
  routeIcon: (line) => LINE_ICONS[line],
  routeMeta: (line) => ({ id: line, label: line, color: lineToColor[line] || "#8a8a8a", icon: LINE_ICONS[line] }),
});
const pathAdapter = (): ModeAdapter => ({
  title: "PATH Setup",
  getNearby: (lat, lon) => getNearestPathPlatforms(lat, lon, 8),
  routes: pathRouteOrder.map((rk) => ({ id: rk, label: pathRouteShort[rk] || rk, color: pathRouteColors[rk] || "#8a8a8a" })),
  getRouteStations: (rk) => getPathRouteStations(rk).map((name) => ({ stopId: name, name })),
  getRoutesAtStop: (name) => getPathRoutesAtStop(name),
  getStopDirections: (name) => getPathStopDirections(name),
  dirLabelFor: (dir) => pathDirLabel(dir as "Uptown" | "Downtown"),
  routeColor: (rk) => pathRouteColors[rk] || "#8a8a8a",
  routeIcon: () => undefined,
  routeMeta: (rk) => ({ id: rk, label: pathRouteShort[rk] || rk, color: pathRouteColors[rk] || "#8a8a8a" }),
});
const ADAPTERS: Record<string, () => ModeAdapter> = { subway: subwayAdapter, path: pathAdapter };

export default function Setup() {
  const params = useParams();
  const deviceUuid = (params as Record<string, string>).id;

  const [loaded, setLoaded] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [step, setStep] = useState<Step>("location");
  const [saving, setSaving] = useState(false);

  const [locationType, setLocationType] = useState("");
  const [otherLabel, setOtherLabel] = useState("");
  const [address, setAddress] = useState("");
  const [coords, setCoords] = useState<{ lat: number; lon: number } | null>(null);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [modes, setModes] = useState<string[]>([]);

  // Per-mode config (subway, PATH, …)
  const [modeStep, setModeStep] = useState(0); // index into the selected config-capable modes
  const [subPhase, setSubPhase] = useState<SubPhase>("suggest");
  const [selectedLines, setSelectedLines] = useState<string[]>([]);
  const [lineStep, setLineStep] = useState(0);
  const [expanded, setExpanded] = useState<string | null>(null); // stopId
  const [cfg, setCfg] = useState<Record<string, StopCfg>>({}); // stopId -> selection (manual picker)
  const [suggestSel, setSuggestSel] = useState<Record<string, SuggestedPlatform>>({}); // suggestor: cardKey -> card
  // Arrange step: the ordered tile list being built, and items the user removed.
  const [arranged, setArranged] = useState<TileDraft[] | null>(null);
  const [removedKeys, setRemovedKeys] = useState<string[]>([]);
  const [addOther, setAddOther] = useState(false); // "Add other platforms" selected → Next goes to the lines picker

  // Citibike (station-only, up to CB_MAX stations → one dock row)
  const [cbStations, setCbStations] = useState<CitibikeStation[]>([]);
  const [cbSlots, setCbSlots] = useState<CitibikeSlot[]>([]);
  const [cbBorough, setCbBorough] = useState<string | null>(null);
  const [cbSearch, setCbSearch] = useState("");

  // NYC bus: nearby suggestions, then borough -> route -> direction -> stop
  const [busSuggest, setBusSuggest] = useState<BusPick[] | null>(null);
  const [busSel, setBusSel] = useState<Record<string, BusPick>>({});
  const [busBorough, setBusBorough] = useState<string | null>(null);
  const [busRoutes, setBusRoutes] = useState<BusRoute[] | null>(null);
  const [busRoute, setBusRoute] = useState<BusRoute | null>(null);
  const [busDirs, setBusDirs] = useState<BusDir[] | null>(null);
  const [busDirIdx, setBusDirIdx] = useState(0);
  const [busFilter, setBusFilter] = useState("");

  const locWord = (locationType === "Other" ? otherLabel : locationType) || "space";

  // The selected modes that actually have a config flow, in configure order.
  const activeModes = MODES.filter((m) => modes.includes(m.id) && CONFIG_MODES.includes(m.id)).map((m) => m.id);
  const activeMode = activeModes[modeStep] ?? CONFIG_MODES[0];
  const adapter = useMemo(() => (ADAPTERS[activeMode] || subwayAdapter)(), [activeMode]);
  // Nearby suggestions are derived from the active mode + coords, so they're
  // always correct for the current mode (even after Back crosses mode boundaries).
  const realPlatforms = useMemo<SuggestedPlatform[] | null>(() => {
    if (step !== "subway" || BESPOKE.includes(activeMode)) return null;
    if (!coords) return [];
    return adapter.getNearby(coords.lat, coords.lon);
  }, [step, activeMode, adapter, coords?.lat, coords?.lon]);

  // ---- Citibike derived data ----
  useEffect(() => {
    if (activeMode !== "citibike" || cbStations.length) return;
    fetch("/api/citibike/stations")
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => setCbStations(Array.isArray(d) ? d : []))
      .catch(() => {});
  }, [activeMode, cbStations.length]);
  useEffect(() => {
    if (activeMode !== "nycbus" || !coords || busSuggest !== null) return;
    fetch(`/api/bus/nearby?lat=${coords.lat}&lon=${coords.lon}`)
      .then((r) => (r.ok ? r.json() : { suggestions: [] }))
      .then((d) => setBusSuggest(Array.isArray(d.suggestions) ? d.suggestions : []))
      .catch(() => setBusSuggest([]));
  }, [activeMode, coords?.lat, coords?.lon, busSuggest]);
  useEffect(() => {
    if (!busBorough) return;
    setBusRoutes(null);
    fetch(`/api/bus/routes/${busBorough}`)
      .then((r) => (r.ok ? r.json() : { routes: [] }))
      .then((d) => setBusRoutes(Array.isArray(d.routes) ? d.routes : []))
      .catch(() => setBusRoutes([]));
  }, [busBorough]);
  useEffect(() => {
    if (!busRoute) return;
    setBusDirs(null);
    fetch(`/api/bus/stops/${encodeURIComponent(busRoute.id)}`)
      .then((r) => (r.ok ? r.json() : { directions: [] }))
      .then((d) => setBusDirs(Array.isArray(d.directions) ? d.directions : []))
      .catch(() => setBusDirs([]));
  }, [busRoute]);
  const busKey = (b: BusPick) => `${b.routeId}|${b.stopId}`;
  const busToggle = (b: BusPick) =>
    setBusSel((prev) => {
      const next = { ...prev };
      if (next[busKey(b)]) delete next[busKey(b)]; else next[busKey(b)] = b;
      return next;
    });

  const cbNearby = useMemo<CitibikeStation[]>(() => {
    if (!coords || !cbStations.length) return [];
    return [...cbStations]
      .sort((a, b) => cbDist(coords.lat, coords.lon, a.lat, a.lon) - cbDist(coords.lat, coords.lon, b.lat, b.lon))
      .slice(0, 6);
  }, [cbStations, coords?.lat, coords?.lon]);
  const cbResults = useMemo<CitibikeStation[]>(() => {
    if (!cbBorough) return [];
    return searchDocks(cbStations, CB_BOUNDS[cbBorough], cbSearch);
  }, [cbStations, cbBorough, cbSearch]);
  const cbHas = (id: string) => cbSlots.some((s) => s.id === id);
  const cbToggle = (st: CitibikeStation) =>
    setCbSlots((prev) => {
      if (prev.some((s) => s.id === st.station_id)) return prev.filter((s) => s.id !== st.station_id);
      if (prev.length >= CB_MAX) return prev; // locked at CB_MAX
      return [...prev, { id: st.station_id, name: st.name }];
    });
  const cbRemove = (id: string) => setCbSlots((prev) => prev.filter((s) => s.id !== id));

  useEffect(() => {
    apiFetch(`/api/devices/${deviceUuid}/config`)
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((c) => {
        const o = c?.onboarding;
        if (o) {
          setLocationType(o.locationType ?? ""); setOtherLabel(o.otherLabel ?? "");
          setAddress(o.address ?? ""); setModes(Array.isArray(o.modes) ? o.modes : []);
          if (o.lat != null && o.lon != null) setCoords({ lat: o.lat, lon: o.lon });
        }
        setLoaded(true);
      })
      .catch(() => setNotFound(true));
  }, [deviceUuid]);

  useEffect(() => {
    if (step !== "address" || address.trim().length < 3) { setSuggestions([]); return; }
    const t = setTimeout(async () => {
      try {
        const r = await fetch(`/api/driving/autocomplete?input=${encodeURIComponent(address)}`);
        const j = await r.json();
        const list = Array.isArray(j) ? j : (j?.predictions ?? []);
        setSuggestions(
          list.slice(0, 4)
            .map((p: any) => (typeof p === "string" ? p : p?.description ?? p?.label ?? ""))
            .filter((s: string) => !!s)
        );
      } catch { setSuggestions([]); }
    }, 300);
    return () => clearTimeout(t);
  }, [address, step]);

  // ---- Browser back/forward sync ----
  // Map each flow step to a history entry so the phone's Back button (and the
  // in-app Back) walk through the setup steps — with selections kept in React
  // state — instead of leaving straight to the pairing screen. Back from the
  // first step pops out of the flow (exits to the pairing/code screen). Forward
  // re-advances.
  const navKey = step !== "subway"
    ? step
    : `subway:${modeStep}:${subPhase}${subPhase === "stations" ? `:${lineStep}` : ""}`;
  const popping = useRef(false);
  const prevNavKey = useRef(navKey);
  // Remember each mode's selected routes so Back/Forward across mode boundaries
  // restores the right ones (selectedLines is shared working state).
  const modeSnapshots = useRef<Record<number, string[]>>({});
  useEffect(() => { modeSnapshots.current[modeStep] = selectedLines; }, [modeStep, selectedLines]);

  // Tag the entry we arrived on so Back from step 1 restores "location".
  useEffect(() => {
    window.history.replaceState({ ...window.history.state, setupNav: "location" }, "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Push a new history entry on each forward move (skip moves caused by a pop).
  useEffect(() => {
    if (prevNavKey.current === navKey) return;
    prevNavKey.current = navKey;
    if (popping.current) { popping.current = false; return; }
    window.history.pushState({ ...window.history.state, setupNav: navKey }, "");
  }, [navKey]);

  // Restore the step a history entry points at when Back/Forward is pressed.
  useEffect(() => {
    const onPop = (e: PopStateEvent) => {
      const key: string | undefined = e.state?.setupNav;
      if (!key) return; // popped out of the flow → let the router navigate away
      popping.current = true;
      setExpanded(null);
      if (key.startsWith("subway:")) {
        const [, ms, sp, ls] = key.split(":");
        const m = Number(ms) || 0;
        setStep("subway");
        setModeStep(m);
        setSubPhase(sp as SubPhase);
        setSelectedLines(modeSnapshots.current[m] || []);
        if (sp === "stations") setLineStep(Number(ls) || 0);
      } else {
        setStep(key as Step);
      }
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const saveOnboarding = async (patch: Record<string, any>) => {
    setSaving(true);
    try { await apiFetch(`/api/devices/${deviceUuid}/config`, { method: "PUT", body: JSON.stringify({ onboarding: patch }) }); }
    finally { setSaving(false); }
  };

  // ---- navigation ----
  // Reset the per-mode sub-flow to its first screen (suggestions if we have an
  // address, else straight to the route picker).
  const startMode = (c: { lat: number; lon: number } | null) => {
    setStep("subway");
    setAddOther(false);
    setSelectedLines([]);
    setLineStep(0);
    setExpanded(null);
    setCbBorough(null);
    setCbSearch("");
    setBusRoute(null);
    setBusFilter("");
    setSubPhase(c ? "suggest" : "lines");
  };
  const enterConfig = async () => {
    let c = coords;
    if (address.trim() && !c) {
      try { const r = await fetch(`/api/geocode?address=${encodeURIComponent(address)}`); if (r.ok) { const j = await r.json(); if (j?.lat != null) { c = { lat: j.lat, lon: j.lon }; setCoords(c); } } } catch {}
    }
    await saveOnboarding({ locationType, otherLabel: locationType === "Other" ? otherLabel : null, address: address || null, lat: c?.lat ?? null, lon: c?.lon ?? null, modes });
    const seq = MODES.filter((m) => modes.includes(m.id) && CONFIG_MODES.includes(m.id)).map((m) => m.id);
    if (seq.length === 0) { goArrange(); return; }
    setModeStep(0);
    startMode(c);
  };
  // Finish the current mode: advance to the next selected mode, or complete setup.
  const advanceMode = () => {
    if (modeStep < activeModes.length - 1) {
      setModeStep(modeStep + 1);
      startMode(coords);
    } else {
      goArrange();
    }
  };

  const buildFavorites = () => {
    const seen = new Set<string>();
    const favs: { line: string; stop: string; direction: string }[] = [];
    const add = (line: string, stop: string, direction: string) => {
      const k = `${line}|${stop}|${direction}`;
      if (seen.has(k)) return;
      seen.add(k);
      favs.push({ line, stop, direction });
    };
    // Suggested cards: each card is one (station, direction, color group). Keep
    // its lines paired to that card's own direction — never cross-product across
    // cards, or picking red-uptown + green-downtown would also produce
    // red-downtown + green-uptown.
    for (const card of Object.values(suggestSel))
      for (const line of card.lines) add(line, card.station, card.direction);
    // Manual station picker: the chosen dirs × lines per station is intended.
    for (const sc of Object.values(cfg))
      for (const dir of sc.dirs) for (const line of sc.lines) add(line, sc.name, dir);
    return favs;
  };

  // One tile per station + direction + color group (the kiosk shows every
  // same-color line serving that platform), one per PATH route, one per dock.
  const buildTileDrafts = (): TileDraft[] => {
    const out: TileDraft[] = [];
    const byKey = new Map<string, TileDraft>();
    for (const f of buildFavorites()) {
      const isPath = f.line.startsWith("PATH-");
      const group = isPath ? f.line : getSameColorLines(f.line).slice().sort().join(",");
      const key = `${f.stop}|${f.direction}|${group}`;
      const existing = byKey.get(key);
      if (existing) { if (!existing.lines.includes(f.line)) existing.lines.push(f.line); continue; }
      const d: TileDraft = {
        key, line: f.line, stop: f.stop, direction: f.direction, mode: isPath ? "path" : "subway",
        title: f.stop, sub: isPath ? pathDirLabel(f.direction as "Uptown" | "Downtown") : dirLabel(f.direction, f.line), lines: [f.line],
      };
      byKey.set(key, d);
      out.push(d);
    }
    for (const b of Object.values(busSel)) {
      out.push({ key: `bus|${busKey(b)}`, line: b.routeId, stop: b.stopId, direction: "Uptown", mode: "bus", title: titleCase(b.stopName), sub: b.headsign ? `To ${titleCase(b.headsign)}` : "Bus", lines: [b.shortName] });
    }
    for (const dock of cbSlots) {
      out.push({ key: `cb|${dock.id}`, line: "CITIBIKE", stop: JSON.stringify({ id: dock.id, name: dock.name }), direction: "citibike", mode: "citibike", title: dock.name, sub: "Citi Bike dock", lines: [] });
    }
    return out.filter((d) => !removedKeys.includes(d.key));
  };
  // Open the arrange step, keeping the order from a previous visit for items
  // that are still selected and adding new ones at the end.
  const goArrange = () => {
    const fresh = buildTileDrafts();
    setArranged((prev) => {
      if (!prev) return fresh;
      const kept = prev.map((p) => fresh.find((f) => f.key === p.key)).filter(Boolean) as TileDraft[];
      return [...kept, ...fresh.filter((f) => !prev.some((p) => p.key === f.key))];
    });
    setStep("arrange");
  };
  const moveTile = (i: number, d: -1 | 1) =>
    setArranged((list) => {
      if (!list) return list;
      const j = i + d;
      if (j < 0 || j >= list.length) return list;
      const next = [...list];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  const removeTile = (key: string) => {
    setRemovedKeys((r) => [...r, key]);
    setArranged((list) => list?.filter((t) => t.key !== key) ?? list);
  };

  // Save the tile list. This is what switches the device to the tile display;
  // its old rows are cleared.
  const finishTiles = async () => {
    const tiles = (arranged ?? []).map(({ line, stop, direction }) => ({ line, stop, direction }));
    setSaving(true);
    try {
      await apiFetch(`/api/devices/${deviceUuid}/config`, {
        method: "PUT",
        body: JSON.stringify({ favorites: buildFavorites(), preferences: [], tiles, onboarding: { completedAt: new Date().toISOString() } }),
      });
    } finally { setSaving(false); setStep("done"); }
  };

  // ---- selection helpers ----
  const setStopCfg = (stopId: string, name: string, fn: (c: StopCfg) => StopCfg) =>
    setCfg((prev) => {
      const cur = prev[stopId] ?? { name, dirs: [], lines: [] };
      const next = fn({ ...cur, dirs: [...cur.dirs], lines: [...cur.lines], name });
      return { ...prev, [stopId]: next };
    });
  // Lines require a direction: when the last direction is removed, drop the line
  // picks too (nothing can be saved without a direction anyway).
  const toggleDir = (stopId: string, name: string, dir: string) =>
    setStopCfg(stopId, name, (c) => {
      const dirs = c.dirs.includes(dir) ? c.dirs.filter((d) => d !== dir) : [...c.dirs, dir];
      return { ...c, dirs, lines: dirs.length === 0 ? [] : c.lines };
    });
  // Single-line station: toggling a direction also pins that lone line, so the
  // (direction × line) favorite forms without the user clicking the line.
  const pickDirSole = (stopId: string, name: string, dir: string, soleLine: string) =>
    setStopCfg(stopId, name, (c) => {
      const dirs = c.dirs.includes(dir) ? c.dirs.filter((d) => d !== dir) : [...c.dirs, dir];
      const lines = dirs.length === 0 ? [] : (c.lines.includes(soleLine) ? c.lines : [...c.lines, soleLine]);
      return { ...c, dirs, lines };
    });
  const toggleLine = (stopId: string, name: string, line: string) =>
    setStopCfg(stopId, name, (c) => ({ ...c, lines: c.lines.includes(line) ? c.lines.filter((l) => l !== line) : [...c.lines, line] }));
  // Each suggested card toggles independently by its unique key
  // (stopId|colorGroup|direction), so selecting one never flips another that
  // happens to share the same station.
  const toggleSuggestion = (p: SuggestedPlatform) =>
    setSuggestSel((prev) => {
      const next = { ...prev };
      if (next[p.key]) delete next[p.key];
      else next[p.key] = p;
      return next;
    });
  const stopConfigured = (stopId: string) => !!cfg[stopId] && cfg[stopId].dirs.length > 0 && cfg[stopId].lines.length > 0;

  const goToLines = () => {
    // pre-select this mode's routes already chosen via suggestions / manual picks
    const pre = new Set<string>();
    for (const card of Object.values(suggestSel)) card.lines.forEach((l) => pre.add(l));
    for (const sc of Object.values(cfg)) sc.lines.forEach((l) => pre.add(l));
    setSelectedLines(adapter.routes.map((r) => r.id).filter((l) => pre.has(l)));
    setSubPhase("lines");
  };

  if (notFound) return <Centered>Device not found.</Centered>;
  if (!loaded) return <Centered>Loading…</Centered>;

  const curLine = selectedLines[lineStep];

  // Chevron "pizza tracker": one chevron per selected transit mode, in flow order.
  // The active mode is highlighted; modes without a config screen yet are shown
  // as placeholders and skipped during sequencing.
  const configModes = MODES.filter((m) => modes.includes(m.id)).map((m) => m.id);
  const configIndex = configModes.indexOf(activeMode); // current mode being configured

  return (
    <div style={{ ...font, height: "100svh", backgroundColor: "#0b0b0b", color: "#fff", display: "flex", flexDirection: "column", overflow: "hidden" }}>
      <div style={{ display: "flex", justifyContent: "center", paddingTop: "20px" }}>
        <img src={moovmiiLogo} alt="moovmii" style={{ height: step === "subway" ? "18px" : "22px", width: "auto" }} />
      </div>

      {/* Domino's-style 2D chevron tracker: equal widths, white = current+completed */}
      {step === "subway" && configModes.length > 0 && (
        <div style={{ padding: "8px 16px 0" }}>
          <div style={{ display: "flex", alignItems: "stretch", gap: "3px", height: "26px" }}>
            {configModes.map((id, i) => {
              const done = i <= configIndex;
              const first = i === 0;
              const last = i === configModes.length - 1;
              const CH = 10;
              const clip = configModes.length === 1
                ? undefined
                : first
                  ? `polygon(0 0, calc(100% - ${CH}px) 0, 100% 50%, calc(100% - ${CH}px) 100%, 0 100%)`
                  : last
                    ? `polygon(0 0, 100% 0, 100% 100%, 0 100%, ${CH}px 50%)`
                    : `polygon(0 0, calc(100% - ${CH}px) 0, 100% 50%, calc(100% - ${CH}px) 100%, 0 100%, ${CH}px 50%)`;
              return (
                <div key={id} style={{
                  flex: 1, minWidth: 0, clipPath: clip,
                  backgroundColor: done ? "#ffffff" : "#2D2C31",
                  borderRadius: configModes.length === 1 ? "6px" : "0",
                  display: "flex", alignItems: "center", justifyContent: "center",
                }}>
                  <span style={{
                    ...font, fontSize: "11px", fontWeight: 700, letterSpacing: "0.2px", textTransform: "uppercase",
                    color: done ? "#000" : "#888",
                    paddingLeft: first ? "0" : `${CH}px`, paddingRight: last ? "0" : `${CH}px`,
                    whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
                  }}>{MODE_SHORT[id] || id}</span>
                </div>
              );
            })}
          </div>
          <div style={{ height: "1px", backgroundColor: "#333", marginTop: "10px" }} />
        </div>
      )}

      <div style={{ flex: 1, display: "flex", flexDirection: "column", padding: "0 22px 22px", minHeight: 0 }}>
        {step === "location" && (
          <StepBody title="Where will you display this device?">
            <div style={{ display: "flex", flexDirection: "column", gap: "11px" }}>
              {LOCATION_OPTIONS.map(({ id, icon: Icon }) => {
                const selected = locationType === id;
                return (
                  <div key={id}>
                    <button onClick={() => setLocationType(id)} style={rowStyle(selected)}>
                      <Icon className="w-5 h-5" style={{ color: selected ? YELLOW : "#fff" }} />
                      <span style={{ fontSize: "16px", fontWeight: 600, flex: 1, textAlign: "left" }}>{id === "Other" && otherLabel ? otherLabel : id}</span>
                    </button>
                    {id === "Other" && selected && (
                      <input autoFocus value={otherLabel} onChange={(e) => setOtherLabel(e.target.value)} placeholder="Name this location"
                        style={{ ...font, width: "100%", height: "48px", marginTop: "8px", borderRadius: "12px", backgroundColor: "#141416", border: "2px solid #2d2d31", color: "#fff", padding: "0 16px", fontSize: "15px", outline: "none" }} />
                    )}
                  </div>
                );
              })}
            </div>
          </StepBody>
        )}

        {step === "address" && (
          <StepBody title={`What is the address of your ${locWord}?`}>
            <div style={{ position: "relative" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "10px", height: "54px", borderRadius: "14px", backgroundColor: "#1c1c1f", border: "2px solid #2d2d31", padding: "0 16px" }}>
                <Search className="w-4 h-4" style={{ color: "#888", flexShrink: 0 }} />
                <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Start typing an address…" autoComplete="off"
                  style={{ ...font, flex: 1, background: "transparent", border: "none", color: "#fff", fontSize: "15px", outline: "none" }} />
              </div>
              {suggestions.length > 0 && (
                <div style={{ marginTop: "8px", borderRadius: "12px", overflow: "hidden", border: "1px solid #2d2d31" }}>
                  {suggestions.map((s, i) => (
                    <button key={i} onClick={() => { setAddress(s); setSuggestions([]); setCoords(null); }}
                      style={{ ...font, width: "100%", textAlign: "left", background: "#141416", border: "none", borderTop: i ? "1px solid #242427" : "none", color: "#ddd", padding: "13px 16px", fontSize: "14px", cursor: "pointer" }}>{s}</button>
                  ))}
                </div>
              )}
              <p style={{ fontSize: "12px", color: "#6f6f6f", marginTop: "12px" }}>Optional — helps us suggest the closest stops.</p>
            </div>
          </StepBody>
        )}

        {step === "transit" && (
          <StepBody title={`What modes of transportation do you use from your ${locWord}? Select all that apply.`}>
            <div style={{ display: "flex", flexDirection: "column", gap: "9px", overflowY: "auto" }}>
              {MODES.map((m) => {
                const selected = modes.includes(m.id);
                return (
                  <button key={m.id} onClick={() => setModes((x) => x.includes(m.id) ? x.filter((i) => i !== m.id) : [...x, m.id])} style={rowStyle(selected, 52)}>
                    <span style={{ width: "30px", display: "flex", justifyContent: "center", flexShrink: 0 }}>
                      {m.img ? <img src={m.img} alt="" style={{ maxHeight: "22px", maxWidth: "30px", objectFit: "contain" }} /> : m.Icon ? <m.Icon className="w-5 h-5" /> : null}
                    </span>
                    <span style={{ fontSize: "15px", fontWeight: 600, flex: 1, textAlign: "left" }}>{m.label}</span>
                    {selected && <Check className="w-5 h-5" style={{ color: YELLOW }} />}
                  </button>
                );
              })}
            </div>
          </StepBody>
        )}

        {step === "subway" && !BESPOKE.includes(activeMode) && subPhase === "suggest" && (
          <StepBody title={adapter.title} subtitle="We recommend these stations based on your location">
            <div style={{ display: "flex", flexDirection: "column", gap: "9px", overflowY: "auto" }}>
              {realPlatforms === null ? <Dim>Finding nearby platforms…</Dim> : realPlatforms.length === 0 ? <Dim>No suggestions — add platforms below.</Dim> :
                realPlatforms.map((p) => {
                  const on = !!suggestSel[p.key];
                  return (
                    <button key={p.key} onClick={() => toggleSuggestion(p)} style={rowStyle(!!on, 60)}>
                      <div style={{ flex: 1, textAlign: "left", minWidth: 0 }}>
                        <div style={{ fontSize: "15px", fontWeight: 700 }}>{p.station}</div>
                        <div style={{ fontSize: "12px", color: on ? "#555" : "#999" }}>{p.directionLabel}</div>
                      </div>
                      <RouteBadges adapter={adapter} routes={p.lines} />
                    </button>
                  );
                })}
              {/* Selecting this doesn't navigate; it makes the bottom button become "Next" → lines picker. */}
              <button onClick={() => setAddOther((v) => !v)} style={{ ...rowStyle(addOther, 56), justifyContent: "center", color: addOther ? "#fff" : "#ddd" }}>
                <span style={{ fontSize: "14px", fontWeight: 600 }}>Add other platforms to main screen</span>
              </button>
            </div>
          </StepBody>
        )}

        {step === "subway" && !BESPOKE.includes(activeMode) && subPhase === "lines" && (
          <StepBody title={adapter.title} subtitle="Which lines do you use? Lines from previous screens are selected.">
            <div style={{ display: "flex", flexWrap: "wrap", gap: "12px", justifyContent: "center", overflowY: "auto" }}>
              {adapter.routes.map((r) => (
                <RouteButton key={r.id} meta={r} on={selectedLines.includes(r.id)} size={58}
                  onClick={() => setSelectedLines((x) => x.includes(r.id) ? x.filter((i) => i !== r.id) : [...x, r.id])} />
              ))}
            </div>
          </StepBody>
        )}

        {step === "subway" && !BESPOKE.includes(activeMode) && subPhase === "stations" && curLine && (
          <StepBody title={adapter.title} subtitleNode={<><span>Select platform for</span><RouteInline meta={adapter.routeMeta(curLine)} /></>}>
            <div className="show-scrollbar" style={{ overflowY: "auto", flex: 1, minHeight: 0, paddingLeft: "4px" }}>
              {adapter.getRouteStations(curLine).map((st) => {
                const isOpen = expanded === st.stopId;
                const configured = stopConfigured(st.stopId);
                const dirs = adapter.getStopDirections(st.stopId);
                const linesHere = adapter.getRoutesAtStop(st.stopId);
                const singleLine = linesHere.length === 1;
                const hasDir = (cfg[st.stopId]?.dirs.length ?? 0) > 0; // lines are pickable only with a direction
                return (
                  <div key={st.stopId} style={{ display: "flex", gap: "12px" }}>
                    {/* line diagram rail: gray bars, dot in the line's color.
                        Fixed top segment keeps the dot aligned to the station
                        name; the flex bottom bar runs continuously down through
                        the expanded options. */}
                    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", width: "14px", flexShrink: 0 }}>
                      <div style={{ width: "2px", height: "13px", backgroundColor: "#3a3a3a" }} />
                      <div style={{ width: "10px", height: "10px", borderRadius: "50%", backgroundColor: adapter.routeColor(curLine) }} />
                      <div style={{ width: "2px", flex: 1, backgroundColor: "#3a3a3a" }} />
                    </div>
                    <div style={{ flex: 1, paddingBottom: "6px" }}>
                      <button onClick={() => setExpanded(isOpen ? null : st.stopId)}
                        style={{ ...font, width: "100%", display: "flex", alignItems: "center", gap: "8px", background: "none", border: "none", cursor: "pointer", padding: "9px 0", color: configured ? YELLOW : "#fff" }}>
                        {/* Name sizes to its content (no flex:1) so the chevron sits right after
                            the text instead of at the far edge, clear of the scroll line. */}
                        <span style={{ fontSize: "15px", fontWeight: configured ? 700 : 500, textAlign: "left" }}>{st.name}</span>
                        {/* Chevron only for globally-selected (configured) platforms; blank otherwise. Row stays tappable. */}
                        {configured ? (isOpen ? <Minus className="w-4 h-4" style={{ flexShrink: 0 }} /> : <Plus className="w-4 h-4" style={{ flexShrink: 0 }} />) : null}
                      </button>
                      {isOpen && (
                        <div style={{ paddingBottom: "10px", display: "flex", flexDirection: "column", gap: "10px" }}>
                          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                            {dirs.map((d) => {
                              const on = cfg[st.stopId]?.dirs.includes(d);
                              return <Pill key={d} on={!!on} label={adapter.dirLabelFor(d, curLine)}
                                onClick={() => (singleLine ? pickDirSole(st.stopId, st.name, d, linesHere[0]) : toggleDir(st.stopId, st.name, d))} />;
                            })}
                          </div>
                          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                            {linesHere.map((l) => {
                              // Routes are only pickable once a direction is chosen. Without one they're
                              // dimmed & disabled. A lone route is locked (follows the direction pills).
                              const on = singleLine ? hasDir : !!(hasDir && cfg[st.stopId]?.lines.includes(l));
                              const disabled = !hasDir;
                              const locked = singleLine;
                              return (
                                <RouteButton key={l} meta={adapter.routeMeta(l)} on={on} size={42} disabled={disabled} locked={locked}
                                  onClick={() => toggleLine(st.stopId, st.name, l)} />
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </StepBody>
        )}

        {step === "subway" && activeMode === "citibike" && subPhase === "suggest" && (
          <StepBody title="Citibike Setup" subtitle="Nearby docks based on your location">
            <div style={{ display: "flex", flexDirection: "column", gap: "9px", overflowY: "auto" }}>
              <SelectedDocks slots={cbSlots} onRemove={cbRemove} />
              {!coords ? <Dim>Use “Add additional docks” to pick by borough.</Dim> :
               cbNearby.length === 0 ? <Dim>Finding nearby docks…</Dim> :
               cbNearby.map((st) => {
                 const chosen = cbHas(st.station_id);
                 const atCap = cbSlots.length >= CB_MAX && !chosen;
                 return (
                   <button key={st.station_id} disabled={atCap} onClick={atCap ? undefined : () => cbToggle(st)}
                     style={{ ...rowStyle(chosen, 54), opacity: atCap ? 0.3 : 1 }}>
                     <span style={{ fontSize: "15px", fontWeight: 600, flex: 1, textAlign: "left" }}>{st.name}</span>
                     {chosen && <Check className="w-5 h-5" style={{ color: YELLOW, flexShrink: 0 }} />}
                   </button>
                 );
               })}
              <button onClick={() => setAddOther((v) => !v)} style={{ ...rowStyle(addOther, 56), justifyContent: "center", color: addOther ? "#fff" : "#ddd" }}>
                <span style={{ fontSize: "14px", fontWeight: 600 }}>Add additional docks</span>
              </button>
            </div>
          </StepBody>
        )}

        {step === "subway" && activeMode === "citibike" && subPhase === "lines" && (
          <StepBody title="Citibike Setup" subtitle="Which borough are the docks in?">
            <div style={{ display: "flex", flexDirection: "column", gap: "9px", overflowY: "auto" }}>
              <SelectedDocks slots={cbSlots} onRemove={cbRemove} />
              {CB_BOROUGHS.map((b) => (
                <button key={b.id} onClick={() => { setCbBorough(b.id); setCbSearch(""); setSubPhase("stations"); }} style={rowStyle(false, 52)}>
                  <span style={{ fontSize: "15px", fontWeight: 600, flex: 1, textAlign: "left" }}>{b.name}</span>
                </button>
              ))}
            </div>
          </StepBody>
        )}

        {step === "subway" && activeMode === "citibike" && subPhase === "stations" && (
          <StepBody title="Citibike Setup" subtitle={`Search docks in ${CB_BOROUGHS.find((b) => b.id === cbBorough)?.name ?? ""}`}>
            <div style={{ display: "flex", flexDirection: "column", gap: "9px", flex: 1, minHeight: 0 }}>
              <SelectedDocks slots={cbSlots} onRemove={cbRemove} />
              <div style={{ display: "flex", alignItems: "center", gap: "10px", height: "48px", borderRadius: "12px", backgroundColor: "#1c1c1f", border: "2px solid #2d2d31", padding: "0 14px", flexShrink: 0 }}>
                <Search className="w-4 h-4" style={{ color: "#888", flexShrink: 0 }} />
                <input value={cbSearch} onChange={(e) => setCbSearch(e.target.value)} placeholder="Search dock name…" autoComplete="off"
                  style={{ ...font, flex: 1, background: "transparent", border: "none", color: "#fff", fontSize: "15px", outline: "none" }} />
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: "8px", overflowY: "auto", flex: 1, minHeight: 0 }}>
                {cbResults.length === 0 ? <Dim>No docks found.</Dim> :
                 cbResults.map((st) => {
                   const chosen = cbHas(st.station_id);
                   const atCap = cbSlots.length >= CB_MAX && !chosen;
                   return (
                     <button key={st.station_id} disabled={atCap} onClick={atCap ? undefined : () => cbToggle(st)}
                       style={{ ...rowStyle(chosen, 50), opacity: atCap ? 0.3 : 1 }}>
                       <span style={{ fontSize: "14px", fontWeight: 600, flex: 1, textAlign: "left" }}>{st.name}</span>
                       {chosen && <Check className="w-5 h-5" style={{ color: YELLOW, flexShrink: 0 }} />}
                     </button>
                   );
                 })}
              </div>
            </div>
          </StepBody>
        )}

        {step === "subway" && activeMode === "nycbus" && subPhase === "suggest" && (
          <StepBody title="Bus Setup" subtitle="Buses near your address">
            <div style={{ display: "flex", flexDirection: "column", gap: "9px", overflowY: "auto" }}>
              {busSuggest === null ? <Dim>Finding nearby buses…</Dim> : busSuggest.length === 0 ? <Dim>No nearby buses found. Add one below.</Dim> :
                busSuggest.map((b) => {
                  const on = !!busSel[busKey(b)];
                  return (
                    <button key={busKey(b)} onClick={() => busToggle(b)} style={rowStyle(on, 58)}>
                      <BusBadge name={b.shortName} />
                      <div style={{ flex: 1, textAlign: "left", minWidth: 0 }}>
                        <div style={{ fontSize: "15px", fontWeight: 700 }}>{titleCase(b.stopName)}</div>
                        <div style={{ fontSize: "12px", color: on ? "#bbb" : "#999" }}>{b.headsign ? `To ${titleCase(b.headsign)}` : "Bus"}</div>
                      </div>
                      {on && <Check className="w-5 h-5" style={{ color: YELLOW, flexShrink: 0 }} />}
                    </button>
                  );
                })}
              <button onClick={() => setAddOther((v) => !v)} style={{ ...rowStyle(addOther, 56), justifyContent: "center", color: addOther ? "#fff" : "#ddd" }}>
                <span style={{ fontSize: "14px", fontWeight: 600 }}>Add other buses</span>
              </button>
            </div>
          </StepBody>
        )}

        {step === "subway" && activeMode === "nycbus" && subPhase === "lines" && (
          <StepBody title="Bus Setup" subtitle="Pick a borough, then your route">
            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", justifyContent: "center", flexShrink: 0, marginBottom: "12px" }}>
              {BUS_BOROUGHS.map((b) => (
                <Pill key={b.id} on={busBorough === b.id} label={b.name} onClick={() => { setBusBorough(b.id); setBusFilter(""); }} />
              ))}
            </div>
            {busBorough && (
              <div style={{ display: "flex", flexDirection: "column", gap: "8px", flex: 1, minHeight: 0 }}>
                <div style={{ display: "flex", alignItems: "center", gap: "10px", height: "44px", borderRadius: "12px", backgroundColor: "#1c1c1f", border: "2px solid #2d2d31", padding: "0 14px", flexShrink: 0 }}>
                  <Search className="w-4 h-4" style={{ color: "#888", flexShrink: 0 }} />
                  <input value={busFilter} onChange={(e) => setBusFilter(e.target.value)} placeholder="Route number or name…" autoComplete="off"
                    style={{ ...font, flex: 1, background: "transparent", border: "none", color: "#fff", fontSize: "15px", outline: "none" }} />
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: "8px", overflowY: "auto", flex: 1, minHeight: 0 }}>
                  {busRoutes === null ? <Dim>Loading routes…</Dim> :
                    busRoutes
                      .filter((r) => { const q = busFilter.trim().toLowerCase(); return !q || r.shortName.toLowerCase().includes(q) || r.longName.toLowerCase().includes(q); })
                      .map((r) => (
                        <button key={r.id} onClick={() => { setBusRoute(r); setBusDirIdx(0); setSubPhase("stations"); }} style={rowStyle(false, 50)}>
                          <BusBadge name={r.shortName} />
                          <span style={{ fontSize: "14px", fontWeight: 600, flex: 1, textAlign: "left" }}>{r.longName || r.shortName}</span>
                        </button>
                      ))}
                </div>
              </div>
            )}
          </StepBody>
        )}

        {step === "subway" && activeMode === "nycbus" && subPhase === "stations" && busRoute && (
          <StepBody title="Bus Setup" subtitleNode={<><span>Pick your stop for</span><BusBadge name={busRoute.shortName} /></>}>
            {busDirs === null ? <Dim>Loading stops…</Dim> : (
              <div style={{ display: "flex", flexDirection: "column", gap: "10px", flex: 1, minHeight: 0 }}>
                <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", flexShrink: 0 }}>
                  {busDirs.map((d, i) => <Pill key={d.directionId} on={busDirIdx === i} label={`To ${titleCase(d.headsign)}`} onClick={() => setBusDirIdx(i)} />)}
                </div>
                <div className="show-scrollbar" style={{ display: "flex", flexDirection: "column", gap: "8px", overflowY: "auto", flex: 1, minHeight: 0 }}>
                  {(busDirs[busDirIdx]?.stops ?? []).map((st) => {
                    const pick: BusPick = { routeId: busRoute.id, shortName: busRoute.shortName, stopId: st.id, stopName: st.name, headsign: busDirs[busDirIdx].headsign };
                    const on = !!busSel[busKey(pick)];
                    return (
                      <button key={st.id} onClick={() => busToggle(pick)} style={rowStyle(on, 48)}>
                        <span style={{ fontSize: "14px", fontWeight: 600, flex: 1, textAlign: "left" }}>{titleCase(st.name)}</span>
                        {on && <Check className="w-5 h-5" style={{ color: YELLOW, flexShrink: 0 }} />}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </StepBody>
        )}

        {step === "arrange" && (() => {
          const list = arranged ?? [];
          const spans = new Map(layoutTiles(list.map((t) => ({ id: t.key, growable: t.mode !== "citibike" }))).tiles.map((t) => [t.id, t.span]));
          const over = list.length - MAX_TRANSIT_TILES;
          return (
            <StepBody title="Arrange your display" subtitle={`Items at the top get the biggest tiles. ${list.length} of ${MAX_TRANSIT_TILES}`}>
              <div style={{ display: "flex", flexDirection: "column", gap: "8px", overflowY: "auto" }}>
                {list.length < 2 && <Dim>Pick at least 2 items. Go back to add more.</Dim>}
                {over > 0 && <Dim>{`Remove ${over} to fit the screen.`}</Dim>}
                {list.map((t, i) => {
                  const span = spans.get(t.key);
                  return (
                    <div key={t.key} style={{ ...rowStyle(false, 60), cursor: "default", gap: "10px", padding: "0 6px 0 14px" }}>
                      {t.mode === "bus" ? <BusBadge name={t.lines[0]} />
                        : t.mode === "citibike"
                        ? <span style={{ ...font, fontSize: "10px", fontWeight: 700, borderRadius: "6px", padding: "3px 6px", backgroundColor: "#ac2a9e", color: "#fff", flexShrink: 0 }}>Citi Bike</span>
                        : <RouteBadges adapter={(t.mode === "path" ? pathAdapter : subwayAdapter)()} routes={t.lines} />}
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: "15px", fontWeight: 700, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{t.title}</div>
                        <div style={{ fontSize: "12px", color: "#999" }}>{t.sub}{span ? ` · ${span} tile${span > 1 ? "s" : ""}` : " · won't fit"}</div>
                      </div>
                      <button aria-label="Move up" disabled={i === 0} onClick={() => moveTile(i, -1)} style={arrowBtn(i === 0)}><ChevronUp className="w-5 h-5" /></button>
                      <button aria-label="Move down" disabled={i === list.length - 1} onClick={() => moveTile(i, 1)} style={arrowBtn(i === list.length - 1)}><ChevronDown className="w-5 h-5" /></button>
                      <button aria-label="Remove" onClick={() => removeTile(t.key)} style={arrowBtn(false)}><X className="w-5 h-5" /></button>
                    </div>
                  );
                })}
              </div>
            </StepBody>
          );
        })()}

        {step === "done" && (
          <div style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "center", alignItems: "center", textAlign: "center" }}>
            <div style={{ fontSize: "48px" }}>✅</div>
            <h1 style={{ fontSize: "24px", fontWeight: 700, marginTop: "12px" }}>All set!</h1>
            <p style={{ fontSize: "15px", color: "#9a9a9a", marginTop: "10px", lineHeight: 1.45, maxWidth: "300px" }}>
              Your moovmii is ready. The display will update in a moment.
            </p>
          </div>
        )}

        {step !== "done" && (
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: "16px" }}>
            <button onClick={back} style={{ ...font, visibility: step === "location" ? "hidden" : "visible", background: "none", border: "none", color: "#9a9a9a", fontSize: "16px", fontWeight: 600, cursor: "pointer", padding: "10px 4px" }}>Back</button>
            <NextButton disabled={nextDisabled()} label={nextLabel()} onClick={next} />
          </div>
        )}
      </div>
    </div>
  );

  // Go back through the browser history so the in-app Back and the phone's
  // hardware/browser Back behave identically (popstate restores the prior step).
  function back() {
    window.history.back();
  }
  function next() {
    if (step === "location") setStep("address");
    else if (step === "address") setStep("transit");
    else if (step === "transit") enterConfig();
    else if (step === "arrange") finishTiles();
    else if (step === "subway" && activeMode === "nycbus") {
      // Bus: suggest=nearby, lines=borough + route (tapping a route advances), stations=direction + stops.
      if (subPhase === "suggest") { if (addOther) setSubPhase("lines"); else advanceMode(); }
      else if (subPhase === "stations") advanceMode();
    }
    else if (step === "subway" && activeMode === "citibike") {
      // Citibike: suggest=nearby, lines=boroughs (tap auto-advances), stations=search.
      if (subPhase === "suggest") { if (addOther) setSubPhase("lines"); else advanceMode(); }
      else if (subPhase === "stations") advanceMode();
    }
    else if (step === "subway") {
      if (subPhase === "suggest") { if (addOther) goToLines(); else advanceMode(); }
      else if (subPhase === "lines") { if (selectedLines.length) { setLineStep(0); setExpanded(null); setSubPhase("stations"); } }
      else if (subPhase === "stations") { if (lineStep < selectedLines.length - 1) { setLineStep(lineStep + 1); setExpanded(null); } else advanceMode(); }
    }
  }
  function nextLabel() {
    // The last mode leads to the arrange step, which is the one that finishes.
    return step === "arrange" ? "Finish" : "Next";
  }
  function nextDisabled() {
    if (saving) return true;
    if (step === "location") return !locationType;
    if (step === "transit") return modes.length === 0;
    if (step === "arrange") { const n = arranged?.length ?? 0; return n < 2 || n > MAX_TRANSIT_TILES; }
    // Citibike boroughs: pick one (tapping auto-advances), so Next is inert here.
    if (step === "subway" && BESPOKE.includes(activeMode)) return subPhase === "lines";
    if (step === "subway" && subPhase === "lines") return selectedLines.length === 0;
    return false;
  }
}

// --- small components / helpers ---
// MTA-style bus route badge: white route number on a blue box (Select Bus
// Service routes in light blue).
function BusBadge({ name }: { name: string }) {
  const sbs = /SBS|\+/.test(name);
  return (
    <span style={{ ...font, display: "inline-flex", alignItems: "center", justifyContent: "center", minWidth: "40px", height: "26px", padding: "0 6px", borderRadius: "5px", backgroundColor: sbs ? "#00ADEF" : "#0039A6", color: "#fff", fontWeight: 700, fontSize: "13px", flexShrink: 0, whiteSpace: "nowrap" }}>
      {name.replace(/-?SBS|\+/g, "")}
    </span>
  );
}
type TileDraft = { key: string; line: string; stop: string; direction: string; mode: "subway" | "path" | "citibike" | "bus"; title: string; sub: string; lines: string[] };
const arrowBtn = (disabled: boolean): React.CSSProperties => ({
  background: "none", border: "none", color: "#fff", opacity: disabled ? 0.25 : 1, padding: "8px 5px", cursor: disabled ? "default" : "pointer", flexShrink: 0,
});
function rowStyle(selected: boolean, h = 54): React.CSSProperties {
  return { ...font, width: "100%", minHeight: `${h}px`, borderRadius: "14px", backgroundColor: selected ? "#2a2a2e" : "#1c1c1f", border: `2px solid ${selected ? YELLOW : "transparent"}`, display: "flex", alignItems: "center", gap: "14px", padding: "0 16px", cursor: "pointer", color: "#fff" };
}
// A selectable route: a subway bullet icon, or a colored chip (PATH etc.).
function RouteButton({ meta, on, size, disabled, locked, onClick }: { meta: RouteMeta; on: boolean; size: number; disabled?: boolean; locked?: boolean; onClick: () => void }) {
  const inert = disabled || locked;
  const common: React.CSSProperties = {
    border: `2px solid ${on ? YELLOW : "transparent"}`, borderRadius: "10px",
    display: "flex", alignItems: "center", justifyContent: "center",
    cursor: inert ? "default" : "pointer", opacity: disabled ? 0.3 : (on ? 1 : 0.55),
  };
  if (meta.icon) {
    return (
      <button disabled={disabled} onClick={inert ? undefined : onClick}
        style={{ ...common, width: `${size}px`, height: `${size}px`, backgroundColor: "#1c1c1f" }}>
        <img src={meta.icon} alt={meta.label} style={{ width: `${Math.round(size * 0.66)}px`, height: `${Math.round(size * 0.66)}px` }} />
      </button>
    );
  }
  return (
    <button disabled={disabled} onClick={inert ? undefined : onClick}
      style={{ ...common, height: `${size}px`, padding: "0 14px", backgroundColor: meta.color }}>
      <span style={{ ...font, color: "#fff", fontWeight: 700, fontSize: "12px", whiteSpace: "nowrap", letterSpacing: "0.3px" }}>{meta.label}</span>
    </button>
  );
}
// Small route indicators shown on a suggestion card.
function RouteBadges({ adapter, routes }: { adapter: ModeAdapter; routes: string[] }) {
  return (
    <div style={{ display: "flex", gap: "4px", flexShrink: 0, flexWrap: "wrap", justifyContent: "flex-end", maxWidth: "48%" }}>
      {routes.map((r) => {
        const m = adapter.routeMeta(r);
        return m.icon
          ? <img key={r} src={m.icon} alt={m.label} style={{ width: "26px", height: "26px" }} />
          : <span key={r} style={{ ...font, backgroundColor: m.color, color: "#fff", fontWeight: 700, fontSize: "10px", borderRadius: "6px", padding: "3px 6px", whiteSpace: "nowrap" }}>{m.label}</span>;
      })}
    </div>
  );
}
// Inline route badge used in a subtitle.
function RouteInline({ meta }: { meta: RouteMeta }) {
  return meta.icon
    ? <img src={meta.icon} alt={meta.label} style={{ width: "22px", height: "22px", verticalAlign: "middle", margin: "0 2px" }} />
    : <span style={{ ...font, backgroundColor: meta.color, color: "#fff", fontWeight: 700, fontSize: "12px", borderRadius: "6px", padding: "2px 8px", margin: "0 2px" }}>{meta.label}</span>;
}
function Pill({ on, label, onClick }: { on: boolean; label: string; onClick: () => void }) {
  return (
    <button onClick={onClick} style={{ ...font, height: "38px", padding: "0 16px", borderRadius: "10px", backgroundColor: on ? YELLOW : "#1c1c1f", color: on ? "#000" : "#ccc", border: `2px solid ${on ? YELLOW : "#2d2d31"}`, cursor: "pointer", fontSize: "13px", fontWeight: 600 }}>{label}</button>
  );
}
function StepBody({ title, subtitle, subtitleNode, children }: { title: string; subtitle?: string; subtitleNode?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div style={{ flex: 1, display: "flex", flexDirection: "column", paddingTop: "22px", minHeight: 0 }}>
      <h1 style={{ ...font, fontSize: "22px", fontWeight: 700, lineHeight: 1.3, margin: "0 0 10px", textAlign: subtitle || subtitleNode ? "center" : "left" }}>{title}</h1>
      {(subtitle || subtitleNode) && <div style={{ ...font, fontSize: "15px", color: "#bdbdbd", margin: "0 0 18px", lineHeight: 1.35, display: "flex", alignItems: "center", justifyContent: "center", gap: "4px", flexWrap: "wrap", textAlign: "center" }}>{subtitleNode ?? subtitle}</div>}
      <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>{children}</div>
    </div>
  );
}
function NextButton({ label, onClick, disabled }: { label: string; onClick: () => void; disabled?: boolean }) {
  return <button onClick={onClick} disabled={disabled} style={{ ...font, height: "48px", padding: "0 30px", borderRadius: "12px", backgroundColor: disabled ? "#2d2d31" : YELLOW, color: disabled ? "#777" : "#000", border: "none", cursor: disabled ? "default" : "pointer", fontSize: "16px", fontWeight: 700 }}>{label}</button>;
}
// Chosen Citibike docks summary with remove (×).
function SelectedDocks({ slots, onRemove }: { slots: CitibikeSlot[]; onRemove: (id: string) => void }) {
  if (!slots.length) return null;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "6px", flexShrink: 0, paddingBottom: "4px" }}>
      <div style={{ ...font, fontSize: "12px", color: "#9a9a9a" }}>Selected docks ({slots.length}/{CB_MAX})</div>
      {slots.map((s) => (
        <div key={s.id} style={{ display: "flex", alignItems: "center", gap: "8px", backgroundColor: "#141416", border: "1px solid #2d2d31", borderRadius: "10px", padding: "8px 12px" }}>
          <span style={{ ...font, fontSize: "13px", fontWeight: 600, color: "#fff", flex: 1, textAlign: "left", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{s.name}</span>
          <button onClick={() => onRemove(s.id)} style={{ ...font, background: "none", border: "none", color: "#ff8080", cursor: "pointer", fontSize: "18px", lineHeight: 1, padding: "0 4px", flexShrink: 0 }}>×</button>
        </div>
      ))}
    </div>
  );
}
function Dim({ children }: { children: React.ReactNode }) {
  return <div style={{ ...font, color: "#777", fontSize: "14px", padding: "20px 0", textAlign: "center" }}>{children}</div>;
}
function Centered({ children }: { children: React.ReactNode }) {
  return <div style={{ ...font, minHeight: "100vh", backgroundColor: "#0b0b0b", color: "#9a9a9a", display: "flex", alignItems: "center", justifyContent: "center" }}>{children}</div>;
}
