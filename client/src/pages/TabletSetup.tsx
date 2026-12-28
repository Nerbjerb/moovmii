// First-time setup done on the tablet itself, in landscape (800x480). It asks
// the same questions as the phone flow (pages/Setup.tsx) and shares its data
// sources, but lays each step out for the wide screen: choices in grids, and
// "pick a line / route / borough" beside "pick a stop" instead of on separate
// screens. Typing uses the on-screen keyboard. The result is stored on the
// tablet and then sent to the server (no account needed).
import { useKioskScale } from "@/lib/kioskScale";
import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "wouter";
import { ArrowLeft, Car, Check, Home, Plus, Search, X } from "lucide-react";
import {
  MODES, CONFIG_MODES, BESPOKE, BUS_BOROUGHS, CB_BOROUGHS, CB_BOUNDS, LOCATION_OPTIONS, ADAPTERS,
  BusBadge, NjbBadge, cbDist, titleCase, tileGroup, firstPhase, driveItem,
  type BusPick, type BusRoute, type BusDir, type ModeAdapter, type RouteMeta, type NjbRoute, type NjbDir, type NjbPick, type DrivePlace,
} from "@/pages/Setup";
import { getDrivingLocations, saveDrivingLocations } from "@/lib/drivingLocations";
import { DisplayItemsView, type DisplayDraft } from "@/pages/DisplayItems";
import OnScreenKeyboard from "@/components/OnScreenKeyboard";
import { getDeviceId } from "@/lib/deviceId";
import { getOnboardingProfile, saveOnboardingProfile } from "@/lib/onboarding";
import { TILE_SIZES_KEY, CLOCK_SIZE_KEY, HIDDEN_TILES_KEY, saveSetupToServer, pushLocalConfig } from "@/lib/deviceConfigSync";
import { getTiles } from "@/lib/localStorageDB";
import { MAX_ITEMS } from "@shared/tileLayout";
import { itemKey, type Item } from "@/lib/displayItems";
import { searchDocks } from "@/lib/citibikeSearch";
import { queryClient } from "@/lib/queryClient";
import type { SuggestedPlatform } from "@/lib/subwaySuggest";
import type { CitibikeStation, CitibikeSlot } from "@/components/CitibikeDockRow";

const font = { fontFamily: "Helvetica, Arial, sans-serif" } as const;
const ROW = "#1c1c1f";


type Step = "location" | "address" | "modes" | "config" | "arrange" | "done";
type Phase = "suggest" | "pick";
type Nav = { step: Step; modeStep: number; phase: Phase };
type Typing = null | "other" | "bus" | "citi" | "njb" | "driveFrom";

// Same-color subway lines share one tile at a platform, as do the ferry routes at a landing.
const groupOf = tileGroup;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many} selected`;

export default function TabletSetup() {
  return <TabletSetupFlow />;
}
// "Add" on Tile Sizes & Order: the same screens for one mode, adding what is
// picked to the items already on the display.
export function TabletAddItem() {
  return <TabletSetupFlow add />;
}

function TabletSetupFlow({ add }: { add?: boolean }) {
  const [, setLocation] = useLocation();
  const kioskScale = useKioskScale();
  const saved = useMemo(() => getOnboardingProfile(), []);

  const [step, setStep] = useState<Step>(add ? "modes" : "location");
  const [modeStep, setModeStep] = useState(0);
  const [phase, setPhase] = useState<Phase>("suggest");
  const [typing, setTyping] = useState<Typing>(null);
  const [busy, setBusy] = useState(false);

  const [locationType, setLocationType] = useState(saved.locationType ?? "");
  const [otherLabel, setOtherLabel] = useState(saved.otherLabel ?? "");
  const [address, setAddress] = useState(saved.address ?? "");
  const [coords, setCoords] = useState<{ lat: number; lon: number } | null>(saved.lat != null && saved.lon != null ? { lat: saved.lat, lon: saved.lon } : null);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [modes, setModes] = useState<string[]>(add ? [] : saved.modes ?? []);

  // Subway and PATH: suggested cards, plus platforms picked by line.
  const [suggestSel, setSuggestSel] = useState<Record<string, SuggestedPlatform>>({});
  const [picks, setPicks] = useState<Record<string, Item>>({}); // "stop|direction|group" -> item
  const [curLine, setCurLine] = useState<string | null>(null);
  // Citi Bike
  const [cbStations, setCbStations] = useState<CitibikeStation[]>([]);
  const [cbSlots, setCbSlots] = useState<CitibikeSlot[]>([]);
  const [cbBorough, setCbBorough] = useState<string | null>(null);
  const [cbSearch, setCbSearch] = useState("");
  // NYC bus
  const [busSuggest, setBusSuggest] = useState<BusPick[] | null>(null);
  const [busSel, setBusSel] = useState<Record<string, BusPick>>({});
  const [busBorough, setBusBorough] = useState<string | null>(null);
  const [busRoutes, setBusRoutes] = useState<BusRoute[] | null>(null);
  const [busRoute, setBusRoute] = useState<BusRoute | null>(null);
  const [busDirs, setBusDirs] = useState<BusDir[] | null>(null);
  const [busDirIdx, setBusDirIdx] = useState(0);
  const [busFilter, setBusFilter] = useState("");
  // NJ Transit bus
  const [njbRoutes, setNjbRoutes] = useState<NjbRoute[] | null>(null);
  const [njbFilter, setNjbFilter] = useState("");
  const [njbRoute, setNjbRoute] = useState<NjbRoute | null>(null);
  const [njbDirs, setNjbDirs] = useState<NjbDir[] | null>(null);
  const [njbDirIdx, setNjbDirIdx] = useState(0);
  const [njbSel, setNjbSel] = useState<Record<string, NjbPick>>({});
  // Driving: places to drive to from the setup address (or a typed start)
  const [driveFrom, setDriveFrom] = useState("");
  const [drivePlaces, setDrivePlaces] = useState<DrivePlace[]>(() => (add ? getDrivingLocations().filter((pl) => pl.address !== (saved.address ?? "")) : []));
  const [driveSel, setDriveSel] = useState<string[]>([]);
  const [placeName, setPlaceName] = useState("");
  const [placeAddress, setPlaceAddress] = useState("");
  const [placeField, setPlaceField] = useState<"name" | "address">("name");
  // Arrange: what the list looked like when last left, and the items it was offered.
  const [draft, setDraft] = useState<DisplayDraft | null>(null);
  const offered = useRef(new Set<string>());

  const locWord = ((locationType === "Other" ? otherLabel : locationType) || "space").toLowerCase();
  const activeModes = MODES.filter((m) => modes.includes(m.id) && CONFIG_MODES.includes(m.id)).map((m) => m.id);
  const activeMode = activeModes[modeStep] ?? CONFIG_MODES[0];
  const inConfig = step === "config";
  const adapter = useMemo<ModeAdapter>(() => (ADAPTERS[activeMode] || ADAPTERS.subway)(), [activeMode]);
  const nearby = useMemo<SuggestedPlatform[]>(() => {
    if (!inConfig || BESPOKE.includes(activeMode) || !coords) return [];
    return adapter.getNearby(coords.lat, coords.lon);
  }, [inConfig, activeMode, adapter, coords?.lat, coords?.lon]);

  // ---- navigation: its own back stack (the tablet has no browser Back) ----
  const nav: Nav = { step, modeStep, phase };
  const stack = useRef<Nav[]>([]);
  const apply = (n: Nav) => { setStep(n.step); setModeStep(n.modeStep); setPhase(n.phase); setTyping(null); };
  const go = (n: Partial<Nav>) => { stack.current.push(nav); apply({ ...nav, ...n }); };
  const back = () => { const p = stack.current.pop(); if (p) apply(p); else setLocation(add ? "/display-items" : "/pair-device"); };
  const startMode = (index: number, c: { lat: number; lon: number } | null, mode = activeModes[index]) => {
    setCurLine(null); setBusRoute(null); setBusFilter(""); setCbSearch(""); setNjbRoute(null); setNjbFilter("");
    go({ step: "config", modeStep: index, phase: firstPhase(mode, !!c) === "suggest" ? "suggest" : "pick" });
  };

  // ---- data ----
  const picked = useRef("");
  useEffect(() => {
    if (step !== "address" || address.trim().length < 3 || address === picked.current) { setSuggestions([]); return; }
    const t = setTimeout(async () => {
      try {
        const r = await fetch(`/api/driving/autocomplete?input=${encodeURIComponent(address)}`);
        const j = await r.json();
        const list = Array.isArray(j) ? j : (j?.predictions ?? []);
        setSuggestions(list.slice(0, 4).map((p: any) => (typeof p === "string" ? p : p?.description ?? p?.label ?? "")).filter((s: string) => !!s));
      } catch { setSuggestions([]); }
    }, 300);
    return () => clearTimeout(t);
  }, [address, step]);
  useEffect(() => {
    if (!inConfig || activeMode !== "citibike" || cbStations.length) return;
    fetch("/api/citibike/stations").then((r) => (r.ok ? r.json() : [])).then((d) => setCbStations(Array.isArray(d) ? d : [])).catch(() => {});
  }, [inConfig, activeMode, cbStations.length]);
  useEffect(() => {
    if (!inConfig || activeMode !== "nycbus" || !coords || busSuggest !== null) return;
    fetch(`/api/bus/nearby?lat=${coords.lat}&lon=${coords.lon}`)
      .then((r) => (r.ok ? r.json() : { suggestions: [] }))
      .then((d) => setBusSuggest(Array.isArray(d.suggestions) ? d.suggestions : []))
      .catch(() => setBusSuggest([]));
  }, [inConfig, activeMode, coords?.lat, coords?.lon, busSuggest]);
  useEffect(() => {
    if (!busBorough) return;
    setBusRoutes(null);
    fetch(`/api/bus/routes/${busBorough}`).then((r) => (r.ok ? r.json() : { routes: [] }))
      .then((d) => setBusRoutes(Array.isArray(d.routes) ? d.routes : [])).catch(() => setBusRoutes([]));
  }, [busBorough]);
  useEffect(() => {
    if (!busRoute) return;
    setBusDirs(null);
    fetch(`/api/bus/stops/${encodeURIComponent(busRoute.id)}`).then((r) => (r.ok ? r.json() : { directions: [] }))
      .then((d) => setBusDirs(Array.isArray(d.directions) ? d.directions : [])).catch(() => setBusDirs([]));
  }, [busRoute]);

  useEffect(() => {
    if (!inConfig || activeMode !== "njtbus" || njbRoutes !== null) return;
    fetch("/api/njtbus/routes").then((r) => (r.ok ? r.json() : [])).then((d) => setNjbRoutes(Array.isArray(d) ? d : [])).catch(() => setNjbRoutes([]));
  }, [inConfig, activeMode, njbRoutes]);
  useEffect(() => {
    if (!njbRoute) return;
    setNjbDirs(null);
    fetch(`/api/njtbus/directions?route=${encodeURIComponent(njbRoute.route)}`).then((r) => (r.ok ? r.json() : { directions: [] }))
      .then((d) => setNjbDirs(Array.isArray(d.directions) ? d.directions : [])).catch(() => setNjbDirs([]));
  }, [njbRoute]);
  const njbKey = (b: NjbPick) => `${b.route}|${b.stop}`;
  const njbToggle = (b: NjbPick) => setNjbSel((prev) => { const next = { ...prev }; if (next[njbKey(b)]) delete next[njbKey(b)]; else next[njbKey(b)] = b; return next; });
  const driveStart = { name: locationType === "Other" ? (otherLabel || "Start") : (locationType || "Start"), address: address.trim() || driveFrom.trim() };
  const driveItems = (): Item[] => (modes.includes("driving") && driveStart.address ? drivePlaces.filter((pl) => driveSel.includes(pl.id)).map((pl) => driveItem(driveStart, pl)) : []);
  // Address suggestions for whichever driving field is being typed.
  const driveQuery = typing === "driveFrom" ? driveFrom : inConfig && activeMode === "driving" && phase === "pick" && placeField === "address" ? placeAddress : "";
  const [driveSuggest, setDriveSuggest] = useState<string[]>([]);
  const drivePicked = useRef("");
  useEffect(() => {
    if (driveQuery.trim().length < 3 || driveQuery === drivePicked.current) { setDriveSuggest([]); return; }
    const t = setTimeout(async () => {
      try {
        const r = await fetch(`/api/driving/autocomplete?input=${encodeURIComponent(driveQuery)}`);
        const j = await r.json();
        const list = Array.isArray(j) ? j : (j?.predictions ?? []);
        setDriveSuggest(list.slice(0, 4).map((p: any) => (typeof p === "string" ? p : p?.description ?? p?.label ?? "")).filter((x: string) => !!x));
      } catch { setDriveSuggest([]); }
    }, 300);
    return () => clearTimeout(t);
  }, [driveQuery]);
  const savePlace = () => {
    if (!placeAddress.trim()) return;
    const pl: DrivePlace = { id: `loc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, name: placeName.trim() || placeAddress.split(",")[0], address: placeAddress.trim() };
    setDrivePlaces((x) => [...x, pl]);
    setDriveSel((x) => [...x, pl.id]);
    setPlaceName(""); setPlaceAddress(""); setPlaceField("name");
    back();
  };

  const busKey = (b: BusPick) => `${b.routeId}|${b.stopId}`;
  const busToggle = (b: BusPick) => setBusSel((prev) => { const next = { ...prev }; if (next[busKey(b)]) delete next[busKey(b)]; else next[busKey(b)] = b; return next; });
  const cbNearby = useMemo<CitibikeStation[]>(() => {
    if (!coords || !cbStations.length) return [];
    return [...cbStations].sort((a, b) => cbDist(coords.lat, coords.lon, a.lat, a.lon) - cbDist(coords.lat, coords.lon, b.lat, b.lon)).slice(0, 6);
  }, [cbStations, coords?.lat, coords?.lon]);
  const cbResults = useMemo<CitibikeStation[]>(
    () => searchDocks(cbStations, cbBorough ? CB_BOUNDS[cbBorough] : undefined, cbSearch),
    [cbStations, cbBorough, cbSearch],
  );
  const cbHas = (id: string) => cbSlots.some((s) => s.id === id);
  const cbToggle = (st: CitibikeStation) => setCbSlots((prev) => (prev.some((s) => s.id === st.station_id) ? prev.filter((s) => s.id !== st.station_id) : [...prev, { id: st.station_id, name: st.name }]));
  const toggleSuggestion = (p: SuggestedPlatform) => setSuggestSel((prev) => { const next = { ...prev }; if (next[p.key]) delete next[p.key]; else next[p.key] = p; return next; });

  // A platform (station + direction) for the line being browsed: chosen either
  // here or as a suggested card.
  const cardFor = (stop: string, dir: string, line: string) =>
    Object.values(suggestSel).find((c) => (c.stopValue ?? c.station) === stop && c.direction === dir && c.lines.some((l) => groupOf(l) === groupOf(line)));
  const platformOn = (stop: string, dir: string, line: string) => !!picks[`${stop}|${dir}|${groupOf(line)}`] || !!cardFor(stop, dir, line);
  const togglePlatform = (stop: string, dir: string, line: string) => {
    const k = `${stop}|${dir}|${groupOf(line)}`;
    const card = cardFor(stop, dir, line);
    if (card) { setSuggestSel((prev) => { const next = { ...prev }; delete next[card.key]; return next; }); }
    if (picks[k]) setPicks((prev) => { const next = { ...prev }; delete next[k]; return next; });
    else if (!card) setPicks((prev) => ({ ...prev, [k]: { line, stop, direction: dir } }));
  };

  // Every line + stop + direction chosen for subway and PATH (the favorites pool).
  const buildFavorites = (): Item[] => {
    const seen = new Set<string>();
    const out: Item[] = [];
    const add = (t: Item) => { if (!seen.has(itemKey(t))) { seen.add(itemKey(t)); out.push(t); } };
    for (const card of Object.values(suggestSel)) for (const line of card.lines) add({ line, stop: card.stopValue ?? card.station, direction: card.direction });
    for (const p of Object.values(picks)) add(p);
    return out;
  };
  // One display item per platform and color group, per bus stop, per dock.
  const railItems = (): Item[] => {
    const seen = new Set<string>();
    return buildFavorites().filter((f) => {
      const k = `${f.stop}|${f.direction}|${groupOf(f.line)}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  };
  const buildItems = (): Item[] => [
    ...railItems(),
    ...Object.values(busSel).map((b) => ({ line: b.routeId, stop: b.stopId, direction: "Uptown" })),
    ...Object.values(njbSel).map((b) => ({ line: `NJB-${b.route}`, stop: b.stop, direction: b.name })),
    ...driveItems(),
    ...cbSlots.map((d) => ({ line: "CITIBIKE", stop: JSON.stringify({ id: d.id, name: d.name }), direction: "citibike" })),
  ];
  const railCount = () => railItems().filter((t) => adapter.owns(t.line)).length;

  const goArrange = () => {
    const fresh = buildItems();
    const keys = new Set(fresh.map(itemKey));
    // Keep the earlier order and choices; items picked since then go at the end.
    const kept = (draft?.items ?? []).filter((t) => keys.has(itemKey(t)));
    const added = fresh.filter((t) => !offered.current.has(itemKey(t)));
    offered.current = keys;
    const items = [...kept, ...added];
    const live = new Set(items.map(itemKey));
    setDraft({
      items,
      sizes: Object.fromEntries(Object.entries(draft?.sizes ?? {}).filter(([k]) => live.has(k))),
      clockSize: draft?.clockSize ?? 0,
      hiddenKeys: (draft?.hiddenKeys ?? []).filter((k) => live.has(k)),
    });
    go({ step: "arrange" });
  };
  const enterConfig = async () => {
    setBusy(true);
    let c = coords;
    if (address.trim() && !c) {
      try { const r = await fetch(`/api/geocode?address=${encodeURIComponent(address)}`); if (r.ok) { const j = await r.json(); if (j?.lat != null) { c = { lat: j.lat, lon: j.lon }; setCoords(c); } } } catch {}
    }
    setBusy(false);
    if (activeModes.length === 0) goArrange(); else startMode(0, c);
  };
  // Add mode: put what was picked after the items already on the display.
  const commitAdd = () => {
    const id = getDeviceId();
    const have: Item[] = getTiles(id).map((t) => ({ line: t.line, stop: t.stop, direction: t.direction }));
    const keys = new Set(have.map(itemKey));
    const fresh = buildItems().filter((t) => !keys.has(itemKey(t))).slice(0, Math.max(0, MAX_ITEMS - have.length));
    localStorage.setItem(`kiosk_tiles_${id}`, JSON.stringify([...have, ...fresh].map((t, i) => ({ id: `t${i}`, position: i, ...t }))));
    let favs: any[] = [];
    try { favs = JSON.parse(localStorage.getItem(`kiosk_favorites_${id}`) || "[]"); } catch {}
    const favKeys = new Set(favs.map((f) => `${f.line}|${f.stop}|${f.direction}`));
    const moreFavs = buildFavorites().filter((f) => !favKeys.has(itemKey(f))).map((f, i) => ({ id: `${id}-fav-${Date.now()}-${i}`, kioskId: id, ...f }));
    if (moreFavs.length) localStorage.setItem(`kiosk_favorites_${id}`, JSON.stringify([...favs, ...moreFavs]));
    keepDrivePlaces(id);
    pushLocalConfig();
    queryClient.invalidateQueries();
    setLocation("/display-items");
  };
  // Places typed on the driving step are kept for later drives.
  const keepDrivePlaces = (id: string) => {
    if (!drivePlaces.length || !driveStart.address) return;
    const have = getDrivingLocations(id);
    const more = [{ id: "loc-start", name: driveStart.name, address: driveStart.address }, ...drivePlaces].filter((pl) => !have.some((h) => h.address === pl.address));
    if (more.length) saveDrivingLocations([...have, ...more], id);
  };
  const advanceMode = () => { if (add) commitAdd(); else if (modeStep < activeModes.length - 1) startMode(modeStep + 1, coords); else goArrange(); };

  // Store the result on the tablet (the display reads it from there), then give
  // the server a copy. The display starts either way.
  const finish = async (d: DisplayDraft) => {
    setDraft(d);
    setBusy(true);
    const id = getDeviceId();
    localStorage.setItem(`kiosk_tiles_${id}`, JSON.stringify(d.items.map((t, i) => ({ id: `t${i}`, position: i, ...t }))));
    localStorage.setItem(`kiosk_favorites_${id}`, JSON.stringify(buildFavorites().map((f, i) => ({ id: `${id}-fav-${i}`, kioskId: id, ...f }))));
    localStorage.setItem(`kiosk_preferences_${id}`, "[]");
    localStorage.setItem(TILE_SIZES_KEY, JSON.stringify(d.sizes));
    localStorage.setItem(CLOCK_SIZE_KEY, String(d.clockSize));
    localStorage.setItem(HIDDEN_TILES_KEY, JSON.stringify(d.hiddenKeys));
    keepDrivePlaces(id);
    localStorage.setItem(`onboarding_profile_${id}`, JSON.stringify({}));
    saveOnboardingProfile({
      locationType, ...(locationType === "Other" && otherLabel ? { otherLabel } : {}), ...(address.trim() ? { address } : {}),
      ...(address.trim() && coords ? { lat: coords.lat, lon: coords.lon } : {}), modes,
    });
    await Promise.race([saveSetupToServer(), new Promise((r) => setTimeout(r, 8000))]);
    queryClient.invalidateQueries();
    setBusy(false);
    stack.current = [];
    setStep("done");
  };

  if (step === "arrange" && draft) {
    return <DisplayItemsView key={draft.items.map(itemKey).join("~")} draft={{ initial: draft, busy, stepLabel: `Step ${4 + activeModes.length} of ${4 + activeModes.length}`, onBack: (d) => { setDraft(d); back(); }, onFinish: finish }} />;
  }

  // ---- screens ----
  // Each chosen mode is a step of its own: location, address, modes, one per
  // mode, then arrange. The total is only known once the modes are chosen.
  const totalSteps = 4 + activeModes.length;
  const modeStepNo = 4 + modeStep;
  const addOther = (label: string) => <GhostButton onClick={() => go({ phase: "pick" })} testId="button-add-other"><Plus style={{ width: 17, height: 17 }} />{label}</GhostButton>;
  let body: React.ReactNode = null;
  let head: { title: string; sub?: React.ReactNode; stepNo?: number } = { title: "" };
  let foot: { note?: string; extra?: React.ReactNode; next?: () => void; off?: boolean; label?: string } | null = null;
  let overlay: React.ReactNode = null;

  if (step === "location") {
    const other = locationType === "Other";
    head = { title: "Where will you display this device?", stepNo: 1 };
    foot = { next: () => go({ step: "address" }), off: !locationType };
    body = (
      <>
        <div style={{ flex: other ? "0 0 92px" : 1, display: "grid", gridTemplateColumns: "repeat(5, minmax(0, 1fr))", gap: 10, padding: other ? 0 : "6px 0" }}>
          {LOCATION_OPTIONS.map(({ id, icon: Icon }) => (
            <Card key={id} on={locationType === id} onClick={() => setLocationType(id)} testId={`location-${id}`}
              style={{ flexDirection: other ? "row" : "column", justifyContent: "center", gap: other ? 8 : 14, padding: "0 8px", textAlign: "center" }}>
              <Icon style={{ width: other ? 24 : 46, height: other ? 24 : 46, flexShrink: 0 }} />
              <span style={{ fontSize: other ? 14 : 17, fontWeight: 700, lineHeight: 1.2 }}>{id}</span>
            </Card>
          ))}
        </div>
        {other && (
          <div style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "space-between", paddingTop: 8 }}>
            <FieldBox value={otherLabel} placeholder="Name this location (optional)" active onClear={() => setOtherLabel("")} />
            <OnScreenKeyboard value={otherLabel} onChange={(v) => setOtherLabel(v.slice(0, 30))} accent="#ffffff" />
          </div>
        )}
      </>
    );
  } else if (step === "address") {
    head = { title: `What is the address of your ${locWord}?`, stepNo: 2 };
    body = (
      <>
        <div style={{ display: "flex", gap: 10, alignItems: "center", flexShrink: 0 }}>
          <FieldBox inRow value={address} placeholder="Start typing an address" active onClear={() => { setAddress(""); setCoords(null); }} />
          <GhostButton onClick={() => { setAddress(""); setCoords(null); go({ step: "modes" }); }} testId="button-skip">Skip</GhostButton>
          <NextButton label="Next" disabled={!address.trim()} onClick={() => go({ step: "modes" })} />
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 6, marginTop: 8, minHeight: 78, alignContent: "start" }}>
          {suggestions.map((s, i) => (
            <button key={i} onClick={() => { picked.current = s; setAddress(s); setSuggestions([]); setCoords(null); }} data-testid={`address-suggestion-${i}`}
              style={{ ...font, height: 36, borderRadius: 10, backgroundColor: "#2D2C31", border: "none", color: "#fff", padding: "0 12px", fontSize: 14, textAlign: "left", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", cursor: "pointer" }}>{s}</button>
          ))}
          {suggestions.length === 0 && <div style={{ gridColumn: "1 / -1", fontSize: 13, color: "#a8a8a8", padding: "4px 2px" }}>Optional. It sets the weather location and which stops are suggested as nearby.</div>}
        </div>
        <div style={{ marginTop: "auto", paddingBottom: 4 }}>
          <OnScreenKeyboard value={address} onChange={(v) => { setAddress(v); setCoords(null); }} accent="#ffffff" />
        </div>
      </>
    );
  } else if (step === "modes") {
    head = add ? { title: "What do you want to add?", sub: "Pick one. What you choose is added after the items already on the display." } : { title: `What do you use from your ${locWord}?`, sub: "Select all that apply", stepNo: 3 };
    foot = add ? null : { note: `${modes.length} selected`, next: enterConfig, off: modes.length === 0 || busy };
    body = (
      <div style={{ flex: 1, display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gridTemplateRows: "repeat(3, minmax(0, 1fr))", gap: 9 }}>
        {MODES.map((m) => {
          const on = modes.includes(m.id) && !m.soon;
          return (
            <Card key={m.id} on={on && !add} onClick={() => { if (m.soon) return; if (add) { setModes([m.id]); startMode(0, coords, m.id); } else setModes((x) => (x.includes(m.id) ? x.filter((i) => i !== m.id) : [...x, m.id])); }} testId={`mode-${m.id}`} style={{ gap: 9, padding: "0 10px", opacity: m.soon ? 0.45 : 1, cursor: m.soon ? "default" : "pointer" }}>
              <span style={{ width: 34, display: "flex", justifyContent: "center", flexShrink: 0 }}>
                {m.img ? <img src={m.img} alt="" style={{ maxHeight: 26, maxWidth: 34, objectFit: "contain" }} /> : m.Icon ? <m.Icon style={{ width: 26, height: 26 }} /> : null}
              </span>
              <span style={{ fontSize: 15, fontWeight: 700, flex: 1, textAlign: "left", lineHeight: 1.2 }}>{m.label}</span>
              {m.soon ? <span style={{ fontSize: 11, fontWeight: 700, color: "#ccc", border: "1px solid #666", borderRadius: 9, padding: "1px 7px", flexShrink: 0 }}>Soon</span> : on && <Check style={{ width: 20, height: 20, flexShrink: 0 }} />}
            </Card>
          );
        })}
      </div>
    );
  } else if (inConfig && !BESPOKE.includes(activeMode)) {
    const n = railCount();
    const noun = adapter.noun ?? "platform";
    foot = { note: plural(n, noun), next: advanceMode };
    if (phase === "suggest") {
      head = { title: adapter.title, sub: `We recommend these ${noun}s based on your address`, stepNo: modeStepNo };
      foot.extra = addOther(`Add other ${noun}s`);
      body = (
        <>
          <Grid2>
            {nearby.length === 0 && <Dim>No {noun}s found near your address. Use “Add other {noun}s”.</Dim>}
            {nearby.map((p) => {
              const on = !!suggestSel[p.key];
              return (
                <Card key={p.key} on={on} onClick={() => toggleSuggestion(p)} testId={`suggest-${p.key}`} style={{ height: 56, gap: 10, padding: "0 12px" }}>
                  <div style={{ flex: 1, minWidth: 0, textAlign: "left" }}>
                    <div style={{ fontSize: 16, fontWeight: 700, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{p.station}</div>
                    <div style={{ fontSize: 12, color: "#a8a8a8", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{p.directionLabel}</div>
                  </div>
                  <div style={{ display: "flex", gap: 4, flexShrink: 0 }}>{p.lines.map((l) => <RouteMark key={l} meta={adapter.routeMeta(l)} size={26} iconOnly />)}</div>
                  {on && <Check style={{ width: 20, height: 20, flexShrink: 0 }} />}
                </Card>
              );
            })}
          </Grid2>
        </>
      );
    } else {
      head = { title: adapter.title, sub: `Pick a ${noun === "landing" ? "route" : "line"} on the left, then a ${noun} and direction on the right`, stepNo: modeStepNo };
      const stations = curLine ? adapter.getRouteStations(curLine) : [];
      const hasAny = (line: string) => buildFavorites().some((f) => groupOf(f.line) === groupOf(line));
      body = (
        <>
          <div style={{ flex: 1, minHeight: 0, display: "grid", gridTemplateColumns: "250px minmax(0, 1fr)", gap: 12 }}>
            <Panel scroll>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignContent: "flex-start", padding: 4 }}>
                {adapter.routes.map((r) => (
                  <button key={r.id} onClick={() => setCurLine(r.id)} aria-pressed={curLine === r.id} aria-label={r.label} data-testid={`line-${r.id}`}
                    style={{ border: "none", background: "none", padding: 0, cursor: "pointer", borderRadius: r.icon && !r.named ? "50%" : 10, boxShadow: curLine === r.id ? `0 0 0 3px ${ROW}, 0 0 0 5px #fff` : "none", opacity: curLine === r.id || hasAny(r.id) ? 1 : 0.5, display: "flex" }}>
                    <RouteMark meta={r} size={40} />
                  </button>
                ))}
              </div>
            </Panel>
            <Panel>
              {!curLine ? <Dim>Tap a {noun === "landing" ? "route" : "line"} to see its {noun}s.</Dim> : (
                <>
                  <Caption>{noun}s on <RouteMark meta={adapter.routeMeta(curLine)} size={18} /></Caption>
                  <ScrollList testId="station-list">
                    {stations.map((st) => {
                      const dirs = adapter.getStopDirections(st.stopId);
                      const sv = adapter.stopValue?.(st) ?? st.name; // what gets saved as the stop
                      const any = dirs.some((d) => platformOn(sv, d, curLine));
                      return (
                        <div key={st.stopId} style={{ display: "flex", alignItems: "center", gap: 8, minHeight: 44, padding: "0 6px 0 8px", borderRadius: 10, backgroundColor: any ? "#2a2a2e" : "transparent", flexShrink: 0 }}>
                          <span style={{ width: 10, height: 10, borderRadius: "50%", backgroundColor: adapter.routeColor(curLine), flexShrink: 0 }} />
                          <span style={{ fontSize: 15, fontWeight: any ? 700 : 400, color: any ? "#fff" : "#d0d0d0", flex: 1, minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{st.name}</span>
                          {dirs.map((d) => <Pill key={d} on={platformOn(sv, d, curLine)} label={adapter.dirLabelFor(d, curLine)} onClick={() => togglePlatform(sv, d, curLine)} testId={`platform-${st.stopId}-${d}`} maxWidth={170} />)}
                        </div>
                      );
                    })}
                  </ScrollList>
                </>
              )}
            </Panel>
          </div>
        </>
      );
    }
  } else if (inConfig && activeMode === "nycbus") {
    foot = { note: plural(Object.keys(busSel).length, "stop"), next: advanceMode };
    if (phase === "suggest") {
      head = { title: "Bus Setup", sub: "Buses near your address", stepNo: modeStepNo };
      foot.extra = addOther("Add other buses");
      body = (
        <>
          <Grid2>
            {busSuggest === null ? <Dim>Finding nearby buses…</Dim> : busSuggest.length === 0 ? <Dim>No nearby buses found. Use “Add other buses”.</Dim> : busSuggest.map((b) => {
              const on = !!busSel[busKey(b)];
              return (
                <Card key={busKey(b)} on={on} onClick={() => busToggle(b)} testId={`bus-suggest-${busKey(b)}`} style={{ height: 56, gap: 10, padding: "0 12px" }}>
                  <BusBadge name={b.shortName} />
                  <div style={{ flex: 1, minWidth: 0, textAlign: "left" }}>
                    <div style={{ fontSize: 16, fontWeight: 700, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{titleCase(b.stopName)}</div>
                    <div style={{ fontSize: 12, color: "#a8a8a8", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{b.headsign ? `To ${titleCase(b.headsign)}` : "Bus"}</div>
                  </div>
                  {on && <Check style={{ width: 20, height: 20, flexShrink: 0 }} />}
                </Card>
              );
            })}
          </Grid2>
        </>
      );
    } else {
      head = { title: "Bus Setup", sub: "Pick a borough and route on the left, then a direction and stop on the right", stepNo: modeStepNo };
      const q = busFilter.trim().toLowerCase();
      const routes = (busRoutes ?? []).filter((r) => !q || r.shortName.toLowerCase().includes(q) || r.longName.toLowerCase().includes(q));
      const routeRow = (r: BusRoute, after?: () => void) => (
        <Line1 key={r.id} on={busRoute?.id === r.id} onClick={() => { setBusRoute(r); setBusDirIdx(0); after?.(); }} testId={`bus-route-${r.shortName}`}>
          <BusBadge name={r.shortName} /><span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.longName || r.shortName}</span>
        </Line1>
      );
      const routeList = !busBorough ? <Dim>Pick a borough.</Dim> : busRoutes === null ? <Dim>Loading routes…</Dim> : routes.length === 0 ? <Dim>No routes match.</Dim> : null;
      body = (
        <>
          <div style={{ flex: 1, minHeight: 0, display: "grid", gridTemplateColumns: "330px minmax(0, 1fr)", gap: 12 }}>
            <Panel>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 5, flexShrink: 0 }}>
                {BUS_BOROUGHS.map((b) => <Pill key={b.id} on={busBorough === b.id} label={b.name} onClick={() => { setBusBorough(b.id); setBusFilter(""); }} testId={`bus-borough-${b.id}`} />)}
              </div>
              {busBorough && <FieldBox value={busFilter} placeholder="Route number or name" onOpen={() => setTyping("bus")} onClear={() => setBusFilter("")} height={40} testId="field-bus-route" />}
              <ScrollList testId="bus-route-list">{routeList ?? routes.map((r) => routeRow(r))}</ScrollList>
            </Panel>
            <Panel>
              {!busRoute ? <Dim>Pick a route to see its stops.</Dim> : busDirs === null ? <Dim>Loading stops…</Dim> : (
                <>
                  <Caption>Stops on <BusBadge name={busRoute.shortName} /></Caption>
                  <div style={{ display: "flex", gap: 6, flexShrink: 0, flexWrap: "wrap" }}>
                    {busDirs.map((d, i) => <Pill key={d.directionId} on={busDirIdx === i} label={`To ${titleCase(d.headsign)}`} onClick={() => setBusDirIdx(i)} testId={`bus-dir-${i}`} maxWidth={200} />)}
                  </div>
                  <ScrollList testId="bus-stop-list">
                    {(busDirs[busDirIdx]?.stops ?? []).map((st) => {
                      const pick: BusPick = { routeId: busRoute.id, shortName: busRoute.shortName, stopId: st.id, stopName: st.name, headsign: busDirs[busDirIdx].headsign };
                      return <Line1 key={st.id} on={!!busSel[busKey(pick)]} check onClick={() => busToggle(pick)} testId={`bus-stop-${st.id}`}>{titleCase(st.name)}</Line1>;
                    })}
                  </ScrollList>
                </>
              )}
            </Panel>
          </div>
        </>
      );
      if (typing === "bus") overlay = (
        <TypeOverlay value={busFilter} onChange={setBusFilter} placeholder="Route number or name" onDone={() => setTyping(null)}>
          {routeList ?? routes.slice(0, 40).map((r) => routeRow(r, () => setTyping(null)))}
        </TypeOverlay>
      );
    }
  } else if (inConfig && activeMode === "njtbus") {
    foot = { note: plural(Object.keys(njbSel).length, "stop"), next: advanceMode };
    head = { title: "NJ Transit Bus Setup", sub: "Find a route on the left, then pick a direction and stop on the right", stepNo: modeStepNo };
    const q = njbFilter.trim().toLowerCase();
    const routes = (njbRoutes ?? []).filter((r) => !q || r.route.toLowerCase().includes(q) || r.description.toLowerCase().includes(q)).slice(0, 80);
    const routeRow = (r: NjbRoute, after?: () => void) => (
      <Line1 key={r.route} on={njbRoute?.route === r.route} onClick={() => { setNjbRoute(r); setNjbDirIdx(0); after?.(); }} testId={`njb-route-${r.route}`}>
        <NjbBadge name={r.route} /><span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{titleCase(r.description || r.route)}</span>
      </Line1>
    );
    const routeList = njbRoutes === null ? <Dim>Loading routes…</Dim> : njbRoutes.length === 0 ? <Dim>NJ Transit routes could not be loaded. Try again in a moment.</Dim> : routes.length === 0 ? <Dim>No routes match.</Dim> : null;
    body = (
      <div style={{ flex: 1, minHeight: 0, display: "grid", gridTemplateColumns: "330px minmax(0, 1fr)", gap: 12 }}>
        <Panel>
          <FieldBox value={njbFilter} placeholder="Route number or name" onOpen={() => setTyping("njb")} onClear={() => setNjbFilter("")} height={40} testId="field-njb-route" />
          <ScrollList testId="njb-route-list">{routeList ?? routes.map((r) => routeRow(r))}</ScrollList>
        </Panel>
        <Panel>
          {!njbRoute ? <Dim>Pick a route to see its stops.</Dim> : njbDirs === null ? <Dim>Loading stops…</Dim> : njbDirs.length === 0 ? <Dim>No stops found for this route.</Dim> : (
            <>
              <Caption>Stops on <NjbBadge name={njbRoute.route} /></Caption>
              <div style={{ display: "flex", gap: 6, flexShrink: 0, flexWrap: "wrap" }}>
                {njbDirs.map((d, i) => <Pill key={d.direction} on={njbDirIdx === i} label={titleCase(d.direction)} onClick={() => setNjbDirIdx(i)} testId={`njb-dir-${i}`} maxWidth={200} />)}
              </div>
              <ScrollList testId="njb-stop-list">
                {(njbDirs[njbDirIdx]?.stops ?? []).map((st) => {
                  const pick: NjbPick = { route: njbRoute.route, stop: st.stop, name: st.name };
                  return <Line1 key={st.stop} on={!!njbSel[njbKey(pick)]} check onClick={() => njbToggle(pick)} testId={`njb-stop-${st.stop}`}>{titleCase(st.name)}</Line1>;
                })}
              </ScrollList>
            </>
          )}
        </Panel>
      </div>
    );
    if (typing === "njb") overlay = (
      <TypeOverlay value={njbFilter} onChange={setNjbFilter} placeholder="Route number or name" onDone={() => setTyping(null)}>
        {routeList ?? routes.slice(0, 40).map((r) => routeRow(r, () => setTyping(null)))}
      </TypeOverlay>
    );
  } else if (inConfig && activeMode === "driving") {
    if (phase === "suggest") {
      const n = driveItems().length;
      head = { title: "Driving Setup", sub: "Each place you pick becomes one drive time on the display", stepNo: modeStepNo };
      foot = { note: `${n} ${n === 1 ? "drive" : "drives"} selected`, next: advanceMode, extra: <GhostButton onClick={() => { setPlaceField("name"); go({ phase: "pick" }); }} testId="button-drive-add-place"><Plus style={{ width: 17, height: 17 }} />Add a place</GhostButton> };
      body = (
        <div style={{ flex: 1, minHeight: 0, display: "grid", gridTemplateColumns: "300px minmax(0, 1fr)", gap: 12 }}>
          <Panel>
            <Caption>From</Caption>
            {address.trim() ? (
              <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 6px" }} data-testid="drive-start">
                <Home style={{ width: 22, height: 22, flexShrink: 0 }} />
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 16, fontWeight: 700 }}>{driveStart.name}</div>
                  <div style={{ fontSize: 12, color: "#a8a8a8", lineHeight: 1.35 }}>{address}</div>
                </div>
              </div>
            ) : (
              <>
                <FieldBox value={driveFrom} placeholder="Starting address" onOpen={() => setTyping("driveFrom")} onClear={() => setDriveFrom("")} height={42} testId="field-drive-from" />
                <div style={{ fontSize: 12, color: "#a8a8a8", padding: "0 4px", lineHeight: 1.4 }}>No address was entered earlier, so type where your drives start.</div>
              </>
            )}
          </Panel>
          <Panel>
            <Caption>To</Caption>
            <ScrollList testId="drive-place-list">
              {drivePlaces.length === 0 && <Dim>Use “Add a place” for somewhere you drive to: work, school, the gym.</Dim>}
              {drivePlaces.map((pl) => {
                const on = driveSel.includes(pl.id);
                return (
                  <Line1 key={pl.id} on={on} check onClick={() => setDriveSel((x) => (on ? x.filter((i) => i !== pl.id) : [...x, pl.id]))} height={48} testId={`drive-place-${pl.name}`}>
                    <Car style={{ width: 20, height: 20, flexShrink: 0 }} />
                    <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{pl.name}<span style={{ color: "#a8a8a8", fontWeight: 400, fontSize: 12, marginLeft: 8 }}>{pl.address}</span></span>
                  </Line1>
                );
              })}
            </ScrollList>
          </Panel>
        </div>
      );
      if (typing === "driveFrom") overlay = (
        <TypeOverlay value={driveFrom} onChange={setDriveFrom} placeholder="Starting address" onDone={() => setTyping(null)}>
          {driveSuggest.map((x, i) => <Line1 key={i} on={false} onClick={() => { drivePicked.current = x; setDriveFrom(x); setDriveSuggest([]); setTyping(null); }} testId={`drive-from-suggestion-${i}`}>{x}</Line1>)}
        </TypeOverlay>
      );
    } else {
      head = { title: "Add a place you drive to", sub: "Give it a short name, then its address", stepNo: modeStepNo };
      const isName = placeField === "name";
      body = (
        <>
          <div style={{ display: "flex", gap: 10, alignItems: "center", flexShrink: 0 }}>
            <div style={{ flex: "0 0 230px", display: "flex" }}><FieldBox inRow value={placeName} placeholder="Name (Work, School…)" active={isName} onOpen={() => setPlaceField("name")} onClear={() => setPlaceName("")} testId="field-place-name" /></div>
            <FieldBox inRow value={placeAddress} placeholder="Address" active={!isName} onOpen={() => setPlaceField("address")} onClear={() => setPlaceAddress("")} testId="field-place-address" />
            <NextButton label="Save" disabled={!placeAddress.trim()} onClick={savePlace} testId="button-save-place" />
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 6, marginTop: 8, minHeight: 78, alignContent: "start" }}>
            {!isName && driveSuggest.map((x, i) => (
              <button key={i} onClick={() => { drivePicked.current = x; setPlaceAddress(x); setDriveSuggest([]); }} data-testid={`place-suggestion-${i}`}
                style={{ ...font, height: 36, borderRadius: 10, backgroundColor: "#2D2C31", border: "none", color: "#fff", padding: "0 12px", fontSize: 14, textAlign: "left", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", cursor: "pointer" }}>{x}</button>
            ))}
            {(isName || driveSuggest.length === 0) && <div style={{ gridColumn: "1 / -1", fontSize: 13, color: "#a8a8a8", padding: "4px 2px" }}>{isName ? "Tap the address field when the name is typed." : "Start typing the address, then pick a match."}</div>}
          </div>
          <div style={{ marginTop: "auto", paddingBottom: 4 }}>
            <OnScreenKeyboard value={isName ? placeName : placeAddress} onChange={(v) => (isName ? setPlaceName(v.slice(0, 40)) : setPlaceAddress(v))} accent="#ffffff" />
          </div>
        </>
      );
    }
  } else if (inConfig && activeMode === "citibike") {
    foot = { note: plural(cbSlots.length, "dock"), next: advanceMode };
    const dockRow = (st: CitibikeStation) => <Line1 key={st.station_id} on={cbHas(st.station_id)} check onClick={() => cbToggle(st)} testId={`dock-${st.station_id}`}>{st.name}</Line1>;
    if (phase === "suggest") {
      head = { title: "Citibike Setup", sub: "Nearby docks based on your address", stepNo: modeStepNo };
      foot.extra = addOther("Add additional docks");
      body = (
        <>
          <Grid2>
            {cbNearby.length === 0 ? <Dim>Finding nearby docks…</Dim> : cbNearby.map((st) => {
              const on = cbHas(st.station_id);
              return (
                <Card key={st.station_id} on={on} onClick={() => cbToggle(st)} testId={`dock-suggest-${st.station_id}`} style={{ height: 52, gap: 10, padding: "0 14px" }}>
                  <span style={{ fontSize: 16, fontWeight: 700, flex: 1, textAlign: "left", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{st.name}</span>
                  {on && <Check style={{ width: 20, height: 20, flexShrink: 0 }} />}
                </Card>
              );
            })}
          </Grid2>
        </>
      );
    } else {
      head = { title: "Citibike Setup", sub: "Pick a borough on the left, then choose docks on the right", stepNo: modeStepNo };
      const empty = cbStations.length === 0 ? <Dim>Loading docks…</Dim> : cbResults.length === 0 ? <Dim>{cbBorough || cbSearch ? "No docks found." : "Pick a borough, or search by name."}</Dim> : null;
      body = (
        <>
          <div style={{ flex: 1, minHeight: 0, display: "grid", gridTemplateColumns: "220px minmax(0, 1fr)", gap: 12 }}>
            <Panel>
              {CB_BOROUGHS.map((b) => <Line1 key={b.id} on={cbBorough === b.id} check onClick={() => setCbBorough(b.id)} height={40} testId={`cb-borough-${b.id}`}>{b.name}</Line1>)}
            </Panel>
            <Panel>
              <FieldBox value={cbSearch} placeholder="Search dock name" onOpen={() => setTyping("citi")} onClear={() => setCbSearch("")} height={40} testId="field-dock-search" />
              <ScrollList testId="dock-list">{empty ?? cbResults.map(dockRow)}</ScrollList>
            </Panel>
          </div>
        </>
      );
      if (typing === "citi") overlay = (
        <TypeOverlay value={cbSearch} onChange={setCbSearch} placeholder="Search dock name" onDone={() => setTyping(null)}>
          {empty ?? cbResults.map(dockRow)}
        </TypeOverlay>
      );
    }
  } else if (step === "done") {
    body = (
      <div style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 16, textAlign: "center" }} data-testid="setup-done">
        <div style={{ width: 84, height: 84, borderRadius: "50%", backgroundColor: "#FFD200", display: "flex", alignItems: "center", justifyContent: "center" }}><Check style={{ width: 50, height: 50, color: "#000" }} /></div>
        <div style={{ fontSize: 28, fontWeight: 700 }}>Your display is ready</div>
        <div style={{ fontSize: 16, color: "#c8c8c8", maxWidth: 460, lineHeight: 1.45 }}>You can change anything later from the gear in the corner, on this screen or on your phone.</div>
        <NextButton label="Show my display" onClick={() => setLocation("/")} testId="button-show-display" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#0b0b0b] flex flex-col items-center justify-center p-8 fullscreen-wrapper">
      <div className="relative fullscreen-container" style={{ transform: `scale(${kioskScale})`, transformOrigin: "center center" }}>
        <main style={{ ...font, position: "relative", width: 800, height: 480, backgroundColor: "#0b0b0b", color: "#fff", boxSizing: "border-box", overflow: "hidden", display: "flex", flexDirection: "column", padding: "12px 20px" }} data-testid="tablet-setup" data-step={step}>
          {step !== "done" && (
            <div style={{ display: "flex", alignItems: "center", gap: 12, height: 46, flexShrink: 0 }}>
              <button onClick={back} aria-label="Back" data-testid="button-setup-back" style={{ width: 46, height: 46, borderRadius: 8, border: "1px solid #3a3a3f", background: "none", color: "#ddd", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, cursor: "pointer", padding: 0 }}><ArrowLeft style={{ width: 22, height: 22 }} /></button>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 21, fontWeight: 700, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }} data-testid="setup-title">{head.title}</div>
                {head.sub && <div style={{ fontSize: 13, color: "#a8a8a8", marginTop: 2, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{head.sub}</div>}
              </div>
              {head.stepNo && !add && <div style={{ fontSize: 13, color: "#a8a8a8", whiteSpace: "nowrap" }} data-testid="setup-step">Step {head.stepNo}{inConfig ? ` of ${totalSteps}` : ""}</div>}
            </div>
          )}
          <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", marginTop: step === "done" ? 0 : 10 }}>{body}</div>
          {foot && (
            <div style={{ display: "flex", alignItems: "center", gap: 12, height: 50, flexShrink: 0, marginTop: 8 }}>
              <div style={{ fontSize: 13, color: "#a8a8a8", flex: 1 }} data-testid="setup-note">{foot.note}</div>
              {foot.extra}
              <NextButton label={foot.label ?? (add && inConfig && !(activeMode === "driving" && phase === "pick") ? "Add" : "Next")} disabled={foot.off || (add && inConfig && buildItems().length === 0)} onClick={() => foot?.next?.()} />
            </div>
          )}
          {overlay}
        </main>
      </div>
    </div>
  );
}

// ---- pieces ----
function Card({ on, onClick, style, children, testId }: { on: boolean; onClick: () => void; style?: React.CSSProperties; children: React.ReactNode; testId?: string }) {
  return (
    <button onClick={onClick} aria-pressed={on} data-testid={testId}
      style={{ ...font, borderRadius: 14, boxSizing: "border-box", backgroundColor: on ? "#2a2a2e" : ROW, border: `2px solid ${on ? "#fff" : "transparent"}`, color: "#fff", display: "flex", alignItems: "center", cursor: "pointer", minWidth: 0, ...style }}>
      {children}
    </button>
  );
}
function NextButton({ label, onClick, disabled, testId = "button-setup-next" }: { label: string; onClick: () => void; disabled?: boolean; testId?: string }) {
  return (
    <button onClick={onClick} disabled={disabled} data-testid={testId}
      style={{ ...font, height: 46, padding: "0 26px", borderRadius: 23, border: "none", backgroundColor: disabled ? "#3a393f" : "#fff", color: disabled ? "#8a8a8a" : "#000", fontSize: 17, fontWeight: 700, flexShrink: 0, cursor: disabled ? "default" : "pointer" }}>{label}</button>
  );
}
function GhostButton({ onClick, children, testId }: { onClick: () => void; children: React.ReactNode; testId?: string }) {
  return (
    <button onClick={onClick} data-testid={testId}
      style={{ ...font, height: 46, padding: "0 18px", borderRadius: 23, border: "1px solid #55545a", backgroundColor: "transparent", color: "#ddd", fontSize: 15, fontWeight: 700, display: "inline-flex", alignItems: "center", gap: 7, flexShrink: 0, cursor: "pointer", whiteSpace: "nowrap" }}>{children}</button>
  );
}
function Pill({ on, label, onClick, testId, maxWidth }: { on: boolean; label: string; onClick: () => void; testId?: string; maxWidth?: number }) {
  return (
    <button onClick={onClick} aria-pressed={on} data-testid={testId}
      style={{ ...font, height: 34, padding: "0 13px", borderRadius: 17, backgroundColor: on ? "#fff" : "#111", color: on ? "#000" : "#bbb", border: `1px solid ${on ? "#fff" : "#55545a"}`, fontSize: 13, fontWeight: 700, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth, flexShrink: 0, cursor: "pointer" }}>{label}</button>
  );
}
function Panel({ children, scroll }: { children: React.ReactNode; scroll?: boolean }) {
  return <div className={scroll ? "show-scrollbar" : undefined} style={{ borderRadius: 14, backgroundColor: ROW, padding: 10, display: "flex", flexDirection: "column", gap: 6, overflow: "hidden", overflowY: scroll ? "auto" : "hidden", minHeight: 0, touchAction: "pan-y" }}>{children}</div>;
}
function ScrollList({ children, testId }: { children: React.ReactNode; testId?: string }) {
  return <div className="show-scrollbar" data-testid={testId} style={{ flex: 1, minHeight: 0, overflowY: "auto", display: "flex", flexDirection: "column", gap: 2, touchAction: "pan-y" }}>{children}</div>;
}
// Two columns of cards that scroll when there are more than fit.
function Grid2({ children }: { children: React.ReactNode }) {
  return (
    <div className="show-scrollbar" style={{ flex: 1, minHeight: 0, overflowY: "auto", touchAction: "pan-y" }}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 8, alignContent: "start" }}>{children}</div>
    </div>
  );
}
function Caption({ children }: { children: React.ReactNode }) {
  return <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: 1, textTransform: "uppercase", color: "#a8a8a8", display: "flex", alignItems: "center", gap: 8, padding: "0 2px", flexShrink: 0 }}>{children}</div>;
}
function Dim({ children }: { children: React.ReactNode }) {
  return <div style={{ gridColumn: "1 / -1", color: "#9a9a9a", fontSize: 14, padding: "18px 6px", textAlign: "center" }}>{children}</div>;
}
// One row of a list inside a panel.
function Line1({ on, onClick, children, check, height = 42, testId }: { on: boolean; onClick: () => void; children: React.ReactNode; check?: boolean; height?: number; testId?: string }) {
  return (
    <button onClick={onClick} aria-pressed={on} data-testid={testId}
      style={{ ...font, height, borderRadius: 10, boxSizing: "border-box", backgroundColor: on ? "#2a2a2e" : "transparent", border: `2px solid ${on ? "#fff" : "transparent"}`, display: "flex", alignItems: "center", gap: 10, padding: "0 10px", fontSize: 15, fontWeight: on ? 700 : 400, color: on ? "#fff" : "#d0d0d0", flexShrink: 0, cursor: "pointer", textAlign: "left", minWidth: 0, width: "100%" }}>
      {children}
      {on && check && <Check style={{ width: 18, height: 18, marginLeft: "auto", flexShrink: 0 }} />}
    </button>
  );
}
// A subway bullet, or a colored chip for routes without one (PATH).
function RouteMark({ meta, size, iconOnly }: { meta: RouteMeta; size: number; iconOnly?: boolean }) {
  if (meta.icon && meta.named && !iconOnly) return (
    <span style={{ ...font, display: "inline-flex", alignItems: "center", gap: Math.round(size * 0.22), height: size, padding: `0 ${Math.round(size * 0.25)}px 0 ${Math.round(size * 0.1)}px`, color: "#fff", fontWeight: 700, fontSize: Math.max(11, Math.round(size * 0.36)), whiteSpace: "nowrap", flexShrink: 0, textTransform: "none", letterSpacing: 0 }}>
      <img src={meta.icon} alt="" style={{ width: Math.round(size * 0.8), height: Math.round(size * 0.8), display: "block" }} />{meta.label}
    </span>
  );
  if (meta.icon) return <img src={meta.icon} alt={meta.label} style={{ width: size, height: size, flexShrink: 0, display: "block" }} />;
  return <span style={{ ...font, height: size, minWidth: size, padding: `0 ${Math.round(size * 0.3)}px`, boxSizing: "border-box", borderRadius: Math.min(8, size / 3), backgroundColor: meta.color, color: "#fff", fontWeight: 700, fontSize: Math.max(10, Math.round(size * 0.34)), display: "inline-flex", alignItems: "center", justifyContent: "center", whiteSpace: "nowrap", flexShrink: 0 }}>{meta.label}</span>;
}
// A text field. Typed into with the on-screen keyboard: `active` shows the
// cursor (a keyboard is on screen); otherwise tapping it opens one (onOpen).
function FieldBox({ value, placeholder, active, onOpen, onClear, height = 46, testId, inRow }: { value: string; placeholder: string; active?: boolean; onOpen?: () => void; onClear?: () => void; height?: number; testId?: string; inRow?: boolean }) {
  return (
    <div onClick={onOpen} role={onOpen ? "button" : undefined} data-testid={testId ?? "field-text"}
      style={{ flex: inRow ? "1 1 0%" : "0 0 auto", minWidth: 0, height, borderRadius: 12, backgroundColor: active ? ROW : "#111", border: `2px solid ${active ? "#fff" : "#2d2d31"}`, display: "flex", alignItems: "center", gap: 10, padding: "0 6px 0 14px", boxSizing: "border-box", cursor: onOpen ? "pointer" : "default" }}>
      <Search style={{ width: 17, height: 17, color: "#a8a8a8", flexShrink: 0 }} />
      <span style={{ flex: 1, minWidth: 0, fontSize: 16, color: value ? "#fff" : "#8a8a8a", whiteSpace: "nowrap", overflow: "hidden" }}>
        {value || (active ? "" : placeholder)}{active && <span className="search-cursor" />}{!value && active && <span style={{ marginLeft: 6 }}>{placeholder}</span>}
      </span>
      {value && onClear && (
        <button onClick={(e) => { e.stopPropagation(); onClear(); }} aria-label="Clear" style={{ width: 34, height: 34, border: "none", background: "none", color: "#a8a8a8", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", flexShrink: 0, padding: 0 }}><X style={{ width: 18, height: 18 }} /></button>
      )}
    </div>
  );
}
// Typing a search: the field at the top, matches in the middle, keyboard below.
function TypeOverlay({ value, onChange, placeholder, onDone, children }: { value: string; onChange: (v: string) => void; placeholder: string; onDone: () => void; children: React.ReactNode }) {
  return (
    <div style={{ position: "absolute", inset: 0, zIndex: 5, backgroundColor: "#0b0b0b", display: "flex", flexDirection: "column", padding: "12px 20px 10px", boxSizing: "border-box" }} data-testid="type-overlay">
      <div style={{ display: "flex", gap: 10, alignItems: "center", flexShrink: 0 }}>
        <FieldBox inRow value={value} placeholder={placeholder} active onClear={() => onChange("")} />
        <NextButton label="Done" onClick={onDone} testId="button-type-done" />
      </div>
      <div className="show-scrollbar" style={{ flex: 1, minHeight: 0, overflowY: "auto", margin: "8px 0", display: "flex", flexDirection: "column", gap: 2, touchAction: "pan-y" }}>{children}</div>
      <OnScreenKeyboard value={value} onChange={onChange} accent="#ffffff" />
    </div>
  );
}
