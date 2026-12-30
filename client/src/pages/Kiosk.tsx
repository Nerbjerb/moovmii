import { useState, useRef, useEffect, useMemo } from "react";
import { useKioskScale, useDisplayLock } from "@/lib/kioskScale";
import { useHoldToReset } from "@/lib/holdReset";
import { useQuery, useQueries } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { usePressScroll } from "@/hooks/use-press-scroll";
import { Settings, Star } from "lucide-react";
import TrackCard from "@/components/TrackCard";
import CitibikeDockRow from "@/components/CitibikeDockRow";
import type { CitibikeStation } from "@/components/CitibikeDockRow";
import DrivingRouteCard from "@/components/DrivingRouteCard";
import type { DrivingSlot } from "@/pages/DrivingSettings";
import ClockDisplay from "@/components/ClockDisplay";
import WeatherTile from "@/components/WeatherTile";
import type { SubwayArrival, KioskPreference, KioskSettings, KioskFavorite } from "@shared/schema";
import { queryClient } from "@/lib/queryClient";
import type { WeatherIconName } from "@shared/weatherIconMapper";
import { getStopId, getSameColorLines, lineServesStop } from "@shared/stopMetadata";
import moovmiiLogoV2 from "@assets/moovmii logo v2 (White).png";
import { getDeviceId } from "@/lib/deviceId";
import { syncDeviceConfig, getDeviceToken, isEditActive, endPhoneEdit, getTileSizes, getClockSize, getHiddenTiles } from "@/lib/deviceConfigSync";
import SettingsLauncher, { getGearChoice } from "@/components/SettingsLauncher";
import { savePreference, toggleFavorite as toggleStoredFavorite } from "@/lib/localStorageDB";
import { getCitibikeShowParking } from "@/pages/CitibikePreferences";
import { getScreenDimSettings, isDimActive, currentBrightness } from "@/lib/screenDim";
import { hasDeviceControls, setDeviceBrightness, shellInfo, fetchLatestShellRelease, canSelfUpdate, requestShellUpdate } from "@/lib/shell";
import { FERRY_LINE_MAP, getFerryRoutesForStop } from "@/lib/ferryConfig";
import type { KioskTile } from "@/lib/localStorageDB";
import TileScreen, { type TileScreenItem } from "@/components/tiles/TileScreen";

function EditOverlay({ label, borderRadius = "12px", style }: { label: string; borderRadius?: string; style?: React.CSSProperties }) {
  return (
    <div
      className="absolute inset-0 flex items-center justify-center pointer-events-none"
      style={{ backgroundColor: "rgba(0, 0, 0, 0.7)", borderRadius, zIndex: 50, ...style }}
    >
      <span style={{ fontFamily: "Helvetica, Arial, sans-serif", fontSize: "16px", fontWeight: 700, color: "#ffffff" }}>
        {label}
      </span>
    </div>
  );
}

// What kind of thing this row shows, for the "Favorite this ___" label
function favoriteWord(line?: string): string {
  if (!line) return "Subway";
  if (line.startsWith("FERRY-")) return "Ferry";
  if (line.startsWith("LIRR-") || line.startsWith("MNR-") || line.startsWith("NJT-") || line.startsWith("PATH-")) return "Train";
  if (line.startsWith("MTA NYCT_") || line.startsWith("MTABC_") || line.startsWith("BUS-") || line.startsWith("NJB-")) return "Bus";
  return "Subway";
}

function FavoriteBox({ favorited, label, onClick, standalone }: { favorited: boolean; label: string; onClick: () => void; standalone?: boolean }) {
  return (
    <div
      onClick={(e) => { e.stopPropagation(); onClick(); }}
      className="cursor-pointer"
      style={{
        display: "flex", alignItems: "center", gap: "6px",
        backgroundColor: "#2D2C31", borderRadius: "6px", padding: "3px 10px",
        marginLeft: standalone ? "0" : "10px",
        alignSelf: standalone ? "flex-start" : undefined,
        // standalone = inline replacement for a card label inside the row; keep it above the edit scrim
        ...(standalone ? { position: "relative" as const, zIndex: 60 } : {}),
      }}
      data-testid="favorite-box"
    >
      <Star size={14} color={favorited ? "#FFD200" : "#ffffff"} fill={favorited ? "#FFD200" : "none"} />
      <span style={{ fontFamily: "Helvetica, Arial, sans-serif", fontSize: "13px", fontWeight: 600, color: "#ffffff", whiteSpace: "nowrap" }}>
        {label}
      </span>
    </div>
  );
}

export default function Kiosk() {
  const [isEditMode, setIsEditMode] = useState(false);
  // Bumped whenever settings arrive from the server (phone editing), so values
  // read straight from the tablet's storage are read again.
  const [configEpoch, setConfigEpoch] = useState(0);
  const showParking = getCitibikeShowParking();

  // Gear button: ask whether to edit here or on a phone (or go straight to the
  // remembered choice). While a phone is editing, a small marker shows on the
  // display and changes are picked up every few seconds.
  const [launcher, setLauncher] = useState<null | "choose" | "phone">(null);
  const [phoneEditing, setPhoneEditing] = useState(false);
  const fastSyncUntil = useRef(0);
  const syncNow = useRef<() => void>(() => {});

  // Brightness + night dim schedule. Tablets with device controls set the real
  // backlight (normal level, or the night level inside the dim window); others
  // get a dark overlay at night. Any tap during the night wakes the screen to
  // normal brightness for 60s, then it re-dims while still inside the window.
  const deviceControls = hasDeviceControls();
  const [isDimmed, setIsDimmed] = useState(false);
  const dimWakeUntil = useRef(0);
  useEffect(() => {
    const evaluate = () => {
      const s = getScreenDimSettings();
      const dimmed = isDimActive(s) && Date.now() > dimWakeUntil.current;
      setIsDimmed(dimmed);
      setDeviceBrightness(dimmed ? s.nightBrightness : s.brightness);
    };
    evaluate();
    const id = setInterval(evaluate, 5000);
    return () => clearInterval(id);
  }, [configEpoch]);
  const wakeScreen = () => {
    dimWakeUntil.current = Date.now() + 60_000;
    setIsDimmed(false);
    setDeviceBrightness(getScreenDimSettings().brightness);
  };

  // Android app updates: Device Owner tablets install a newer app release by
  // themselves between 2 and 5 AM (the app restarts for a few seconds). Other
  // tablets need a person to confirm Android's prompt, so they update only
  // from the button in settings. At most one attempt per day.
  useEffect(() => {
    if (!shellInfo().owner) return;
    const tick = async () => {
      const hour = new Date().getHours();
      if (hour < 2 || hour >= 5) return;
      const last = Number(localStorage.getItem("shellUpdateAttemptAt") || 0);
      if (Date.now() - last < 20 * 60 * 60 * 1000) return;
      const latest = await fetchLatestShellRelease();
      if (!canSelfUpdate(latest)) return;
      localStorage.setItem("shellUpdateAttemptAt", String(Date.now()));
      requestShellUpdate(latest);
    };
    const id = setInterval(tick, 30 * 60 * 1000);
    return () => clearInterval(id);
  }, []);

  // Auto-update: kiosks run this page indefinitely, so poll /api/version every
  // minute and reload when the served bundle changes (a deploy) or the server's
  // FORCE_RELOAD epoch changes (manual fleet-wide refresh from the Render
  // dashboard). No-op in dev (no hashed bundle); deferred during edit mode.
  const editModeRef = useRef(isEditMode);
  editModeRef.current = isEditMode;
  useEffect(() => {
    const currentBundle = document
      .querySelector('script[type="module"][src*="assets/index"]')
      ?.getAttribute("src");
    if (!currentBundle) return;
    let baselineEpoch: string | null = null;
    const id = setInterval(async () => {
      if (editModeRef.current) return; // don't reload mid-interaction; retry next tick
      try {
        const res = await fetch(`/api/version?t=${Date.now()}`, { cache: "no-store" });
        if (!res.ok) return;
        const v = (await res.json()) as { bundle?: string; epoch?: string };
        if (baselineEpoch === null) baselineEpoch = v.epoch ?? "";
        else if ((v.epoch ?? "") !== baselineEpoch) return window.location.reload();
        if (v.bundle && !currentBundle.endsWith(v.bundle)) window.location.reload();
      } catch {} // offline or server mid-deploy — try again next tick
    }, 60 * 1000);
    return () => clearInterval(id);
  }, []);
  const [, setLocation] = useLocation();

  // ?reset escape hatch — clears stored resolution and reloads at default scale
  if (typeof window !== "undefined" && window.location.search.includes("reset")) {
    localStorage.removeItem("kioskResolution");
    window.location.replace("/");
  }
  const holdReset = useHoldToReset(); // hold the clock 5 s: back to the default screen size
  const mainRef = useRef<HTMLDivElement>(null);
  usePressScroll(mainRef);

  const kioskScale = useKioskScale();
  useDisplayLock(); // the display never scrolls or pinch-zooms
  const deviceId = getDeviceId();

  // Paired tablets pull their config from the server (mirrored into localStorage,
  // which stays the offline cache). Polls config_version; re-renders on change.
  // No-op for unpaired tablets (the existing beta units) — they keep localStorage.
  // Checks every 20s normally, every 3s while a phone is editing this tablet.
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    let running = false;
    const run = async () => {
      if (running) return;
      running = true;
      clearTimeout(timer);
      const changed = await syncDeviceConfig();
      running = false;
      if (!alive) return;
      if (changed) {
        queryClient.invalidateQueries({ queryKey: ['/api/preferences', deviceId] });
        queryClient.invalidateQueries({ queryKey: ['/api/tiles', deviceId] });
        queryClient.invalidateQueries({ queryKey: ['/api/favorites', deviceId] });
        queryClient.invalidateQueries({ queryKey: ['/api/weather'] });
        queryClient.invalidateQueries({ queryKey: ['/api/settings', deviceId] });
        setConfigEpoch((e) => e + 1);
      }
      const editing = isEditActive();
      setPhoneEditing(editing);
      timer = setTimeout(run, editing || Date.now() < fastSyncUntil.current ? 3000 : 20000);
    };
    syncNow.current = run;
    run();
    return () => { alive = false; clearTimeout(timer); };
  }, [deviceId]);

  const openSettingsOnScreen = (rowLayout: boolean) => {
    setLauncher(null);
    if (rowLayout) setIsEditMode(true); else setLocation('/settings-menu');
  };
  const onGear = (rowLayout: boolean) => {
    const choice = getGearChoice();
    if (choice === "screen") openSettingsOnScreen(rowLayout);
    else setLauncher(choice === "phone" ? "phone" : "choose");
  };
  const stopPhoneEditing = async () => {
    setPhoneEditing(false);
    await endPhoneEdit();
  };
  const launcherFor = (rowLayout: boolean) => (
    <>
      {launcher && (
        <SettingsLauncher
          view={launcher}
          onView={setLauncher}
          onClose={() => setLauncher(null)}
          onScreen={() => openSettingsOnScreen(rowLayout)}
          onPhoneConnected={() => {
            setLauncher(null);
            setPhoneEditing(true);
            fastSyncUntil.current = Date.now() + 60_000;
            syncNow.current();
          }}
        />
      )}
      {phoneEditing && !launcher && (
        <button onClick={stopPhoneEditing} className="absolute cursor-pointer" style={{ left: '50%', bottom: 4, transform: 'translateX(-50%)', zIndex: 150, backgroundColor: 'rgba(45,44,49,0.92)', border: 'none', borderRadius: 12, padding: '4px 12px', fontFamily: 'Helvetica, Arial, sans-serif', fontSize: 12, fontWeight: 600, color: '#fff', whiteSpace: 'nowrap' }} data-testid="button-stop-phone-editing">
          Phone is editing · tap to stop
        </button>
      )}
    </>
  );

  // Fetch preferences
  const { data: preferences } = useQuery<KioskPreference[]>({
    queryKey: ['/api/preferences', deviceId],
  });

  // Tile display: a device whose setup saved a tile list shows the 4x3 tile
  // grid instead of rows. Devices without one keep the row screen.
  const { data: tilesData } = useQuery<KioskTile[]>({
    queryKey: ['/api/tiles', deviceId],
  });
  const tileList = tilesData ?? [];
  const tileMode = tileList.length > 0;

  // Empty-state routing: a device with no configured rows shouldn't show the old
  // Broadway N/W default. First try pulling config from the server (a paired
  // device may have config we haven't synced yet); if that brings rows we render
  // the kiosk, otherwise we send the user to the pairing screen. "checking" shows
  // a neutral splash while we decide. Configured devices skip all this.
  const [emptyScreen, setEmptyScreen] = useState<"none" | "checking" | "pair">("checking");
  useEffect(() => {
    if (preferences === undefined || tilesData === undefined) { setEmptyScreen("checking"); return; }
    if (preferences.length > 0 || tilesData.length > 0) { setEmptyScreen("none"); return; }
    let alive = true;
    setEmptyScreen("checking");
    (async () => {
      const changed = await syncDeviceConfig();
      if (!alive) return;
      if (changed) {
        // sync pulled new config -> refetch; this effect re-runs with the new rows
        queryClient.invalidateQueries({ queryKey: ['/api/preferences', deviceId] });
        queryClient.invalidateQueries({ queryKey: ['/api/tiles', deviceId] });
        queryClient.invalidateQueries({ queryKey: ['/api/favorites', deviceId] });
        queryClient.invalidateQueries({ queryKey: ['/api/weather'] });
        queryClient.invalidateQueries({ queryKey: ['/api/settings', deviceId] });
        return;
      }
      setEmptyScreen("pair"); // genuinely no config -> pairing screen
    })();
    return () => { alive = false; };
  }, [preferences, tilesData]);
  useEffect(() => { if (emptyScreen === "pair") setLocation("/pair-device"); }, [emptyScreen, setLocation]);

  // Fetch favorites pool (saved row configs) — used for the star boxes and swipe
  // cycling. Served from device localStorage (see queryClient) so deploys can't wipe it.
  const { data: favorites } = useQuery<KioskFavorite[]>({
    queryKey: ['/api/favorites', deviceId],
  });

  // Fetch service alerts with descriptions
  const { data: alertsData } = useQuery<{ alertsByRoute: Record<string, { hasAlert: boolean; descriptions: string[] }> }>({
    queryKey: ['/api/alerts'],
    refetchInterval: 60 * 1000, // Refresh every minute
  });

  // Fetch settings
  const { data: settings } = useQuery<KioskSettings>({
    queryKey: ['/api/settings', deviceId],
  });

  const transportRows = settings?.transportRows ?? 2;

  // Read commute time to station — 0 means N/A (no filtering)
  const commuteMinutes = useMemo(() => {
    const stored = localStorage.getItem("commuteTimeToStation");
    return stored !== null ? parseInt(stored, 10) || 0 : 0;
  }, [configEpoch]);

  // Keep only trains the rider can still catch (>= commute time), then the
  // nearest 3 of those. The server now returns a deep list, so frequent
  // services (e.g. PATH every few minutes) surface the next catchable trains
  // instead of blanking when the nearest few are all inside the commute window.
  const applyCommuteFilter = (arrival: SubwayArrival): SubwayArrival => {
    const mapped = arrival.arrivalMinutes.map((mins, i) => ({ mins, line: arrival.arrivalLines[i], scheduled: !!arrival.arrivalScheduled?.[i], at: arrival.arrivalTimes?.[i] ?? null }));
    const catchable = mapped.filter(({ mins }) => mins >= commuteMinutes); // commuteMinutes 0 keeps all
    // Fall back to the nearest trains when none are catchable, so a row never
    // blanks — e.g. PATH publishes only ~2 trains, which can all sit inside the
    // commute window even though service is every few minutes.
    const kept = (catchable.length ? catchable : mapped).slice(0, 3);
    return {
      ...arrival,
      arrivalMinutes: kept.map(f => f.mins),
      arrivalLines: kept.map(f => f.line),
      arrivalScheduled: kept.map(f => f.scheduled),
      arrivalTimes: kept.map(f => f.at),
    };
  };

  // Pad every row to 3 arrival cards; the 99 sentinel renders as a dash in
  // TrackCard (same convention buses already use), keeping layouts uniform
  // when a mode's feed offers fewer than 3 upcoming arrivals (PATH, ferry...)
  const padArrivals = (arrival: SubwayArrival): SubwayArrival => {
    const mins = [...arrival.arrivalMinutes];
    const lines = [...arrival.arrivalLines];
    const fallbackLine = lines[lines.length - 1] || arrival.line;
    while (mins.length < 3) {
      mins.push(99);
      lines.push(fallbackLine);
    }
    return { ...arrival, arrivalMinutes: mins, arrivalLines: lines, arrivalScheduled: mins.map((_, i) => !!arrival.arrivalScheduled?.[i]), arrivalTimes: mins.map((_, i) => arrival.arrivalTimes?.[i] ?? null) };
  };

  // Get preferences for each row
  const row1Pref = preferences?.find(p => p.row === 1);
  const row2Pref = preferences?.find(p => p.row === 2);
  const row3Pref = preferences?.find(p => p.row === 3);
  const row4Pref = preferences?.find(p => p.row === 4);
  const rowPrefs = [row1Pref, row2Pref, row3Pref, row4Pref];

  // --- Favorites: config snapshots + swipe cycling ---
  type RowConfig = { line: string; stop: string; direction: string };

  // Default rows (no saved pref) show Broadway N/W
  const effectiveRowConfig = (rowIdx: number): RowConfig => {
    const pref = rowPrefs[rowIdx];
    if (pref) return { line: pref.line, stop: pref.stop, direction: pref.direction };
    return { line: 'N', stop: 'Broadway', direction: rowIdx % 2 === 0 ? 'Uptown' : 'Downtown' };
  };

  const configMatches = (a: RowConfig, b: RowConfig) =>
    a.line === b.line && a.stop === b.stop && a.direction === b.direction;

  const isRowFavorited = (rowIdx: number) =>
    !!favorites?.some((f) => configMatches(f, effectiveRowConfig(rowIdx)));

  const toggleFavorite = (rowIdx: number) => {
    toggleStoredFavorite(effectiveRowConfig(rowIdx), deviceId);
    queryClient.invalidateQueries({ queryKey: ['/api/favorites', deviceId] });
  };

  // Favorites not currently displayed on any visible row
  const getUnshownFavorites = (): KioskFavorite[] => {
    if (!favorites || favorites.length === 0) return [];
    const displayedConfigs = Array.from({ length: transportRows }, (_, i) => effectiveRowConfig(i));
    return favorites.filter((f) => !displayedConfigs.some((d) => configMatches(f, d)));
  };

  // Swipe a row to cycle through favorites not currently displayed on any row
  const cycleFavorite = (rowIdx: number, dir: 1 | -1) => {
    if (!favorites) return;
    const unshown = getUnshownFavorites();
    if (unshown.length === 0) return;

    const cur = effectiveRowConfig(rowIdx);
    const curIdx = favorites.findIndex((f) => configMatches(f, cur));
    let target: KioskFavorite | undefined;
    if (curIdx === -1) {
      target = dir === 1 ? unshown[0] : unshown[unshown.length - 1];
    } else {
      const n = favorites.length;
      for (let step = 1; step <= n; step++) {
        const cand = favorites[(((curIdx + dir * step) % n) + n) % n];
        if (unshown.some((u) => u.id === cand.id)) { target = cand; break; }
      }
    }
    if (!target) return;

    savePreference({ row: rowIdx + 1, stop: target.stop, direction: target.direction, line: target.line }, deviceId);
    queryClient.invalidateQueries({ queryKey: ['/api/preferences', deviceId] });
  };

  // --- Drag-to-swipe with carousel animation ---
  // The whole row (label + cards) follows the finger; on release past the
  // threshold, it slides out and the next favorite slides in from the other side.
  const COMMIT_THRESHOLD = 80;

  const dragRef = useRef<{ row: number; startX: number; startY: number; active: boolean } | null>(null);
  const dragBusy = useRef(false); // true while the out/in animation plays
  const [drag, setDrag] = useState<{ row: number; dx: number } | null>(null);
  // Committed animations run as CSS keyframes (deterministic start/end positions,
  // no dependence on React paint timing). dir 1 = swiped left, -1 = swiped right.
  // The outgoing row is a DOM clone that slides out in parallel (true carousel).
  const [anim, setAnim] = useState<{ row: number; phase: "enter" | "return"; dir: 1 | -1; fromDx: number } | null>(null);

  const onRowPointerDown = (rowIdx: number) => (e: React.PointerEvent) => {
    if (isEditMode || dragBusy.current) return;
    dragRef.current = { row: rowIdx, startX: e.clientX, startY: e.clientY, active: false };
  };

  const onRowPointerMove = (rowIdx: number) => (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d || d.row !== rowIdx) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (!d.active) {
      if (Math.abs(dy) > 14 && Math.abs(dy) > Math.abs(dx)) { dragRef.current = null; return; } // vertical → press-scroll's gesture
      if (Math.abs(dx) < 12 || Math.abs(dx) <= Math.abs(dy)) return; // not horizontal enough yet
      if (getUnshownFavorites().length === 0) { dragRef.current = null; return; } // nothing to cycle to
      d.active = true;
      try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch {}
    }
    setDrag({ row: rowIdx, dx });
  };

  const onRowPointerUp = (rowIdx: number) => (e: React.PointerEvent) => {
    const d = dragRef.current;
    dragRef.current = null;
    if (!d || !d.active) return;
    const dx = e.clientX - d.startX;
    setDrag(null);
    if (Math.abs(dx) >= COMMIT_THRESHOLD) {
      commitSwipe(rowIdx, dx, e.currentTarget as HTMLElement);
    } else {
      // Spring back from the released finger position
      setAnim({ row: rowIdx, phase: "return", dir: 1, fromDx: dx });
      setTimeout(() => setAnim(null), 220);
    }
  };

  const commitSwipe = (rowIdx: number, dx: number, rowEl: HTMLElement) => {
    dragBusy.current = true;
    const dir: 1 | -1 = dx < 0 ? 1 : -1;

    // Clone the outgoing row so it stays fully visible while it slides out of
    // frame, in parallel with the incoming row (true carousel)
    const parent = rowEl.parentElement;
    if (parent) {
      const ghost = rowEl.cloneNode(true) as HTMLElement;
      ghost.style.position = "absolute";
      ghost.style.left = `${rowEl.offsetLeft}px`;
      ghost.style.top = `${rowEl.offsetTop}px`;
      ghost.style.width = `${rowEl.offsetWidth}px`;
      ghost.style.margin = "0";
      ghost.style.pointerEvents = "none";
      ghost.style.zIndex = "40";
      ghost.style.setProperty("--drag-x", `${dx}px`);
      ghost.style.animation = `${dir === 1 ? "row-exit-left" : "row-exit-right"} 0.6s ease-in-out both`;
      parent.appendChild(ghost);
      setTimeout(() => ghost.remove(), 650);
    }

    // Real row swaps to the new favorite and slides in from the opposite side
    cycleFavorite(rowIdx, dir);
    setAnim({ row: rowIdx, phase: "enter", dir, fromDx: 0 });
    setTimeout(() => { setAnim(null); dragBusy.current = false; }, 640);
  };

  const rowDragStyle = (rowIdx: number): React.CSSProperties => {
    if (drag?.row === rowIdx) return { transform: `translateX(${drag.dx}px)` };
    if (anim?.row === rowIdx) {
      if (anim.phase === "enter") {
        // Swiped left → new row enters from the right, and vice versa
        return { animation: `${anim.dir === 1 ? "row-enter-right" : "row-enter-left"} 0.6s ease-in-out both` };
      }
      return {
        ["--drag-x" as any]: `${anim.fromDx}px`,
        animation: "row-return 0.2s ease-out both",
      };
    }
    return {};
  };

  // Fetch citibike station data when any row is configured as citibike
  const hasCitibikeRow = rowPrefs.some(p => p?.line === 'CITIBIKE') || tileList.some(t => t.line === 'CITIBIKE');
  const { data: citibikeStations = [] } = useQuery<CitibikeStation[]>({
    queryKey: ['/api/citibike/stations'],
    refetchInterval: 30 * 1000,
    enabled: hasCitibikeRow,
  });

  // Build query parameters for dynamic arrivals (subway, PATH, or bus)
  const getArrivalsQueryKey = (pref: KioskPreference | undefined, rowNum: number) => {
    // Default fallback to Broadway-Astoria N/W
    const defaultStopId = "R05";
    const defaultDirection = rowNum === 1 ? "Uptown" : "Downtown";
    const defaultLines = "N,W";
    
    if (!pref) {
      return ['/api/subway/arrivals', { stopId: defaultStopId, direction: defaultDirection, lines: defaultLines, isPATH: false, isBus: false }];
    }

    if (pref.line === 'CITIBIKE') {
      return ['/api/citibike/noop', { isCitibike: true }];
    }

    if (pref.line === 'DRIVING') {
      return ['/api/citibike/noop', { isDriving: true }];
    }

    // Check if this is a Ferry line
    if (pref.line.startsWith('FERRY-')) {
      const routeIds = getFerryRoutesForStop(pref.stop).join(',') || pref.line.replace('FERRY-', '');
      return ['/api/ferry/arrivals', { routeIds, stopId: pref.stop, direction: pref.direction || 'Inbound', isFerry: true }];
    }

    // Check if this is an NJT line
    if (pref.line.startsWith('NJT-')) {
      return ['/api/njt/arrivals', { stop: pref.stop, direction: pref.direction, line: pref.line, isNJT: true }];
    }

    // Check if this is a PATH line
    const isPATH = pref.line.startsWith('PATH-');

    // Check if this is a bus line (bus lines start with "MTA NYCT_" or "MTABC_")
    // NJ Transit bus: stop number in pref.stop, stop name stashed in pref.direction
    if (pref.line.startsWith('NJB-')) {
      return ['/api/njtbus/arrivals', { stop: pref.stop, direction: pref.direction, line: pref.line, isNJB: true }];
    }

    const isBus = pref.line.startsWith('MTA NYCT_') || pref.line.startsWith('MTABC_') || pref.line.startsWith('BUS-');

    if (isBus) {
      // For buses, the stop ID is stored directly in pref.stop
      return ['/api/bus/arrivals', { stopId: pref.stop, routeId: pref.line, isBus: true }];
    }
    
    const stopId = getStopId(pref.stop, pref.line);
    // Only merge same-color lines that actually serve THIS platform. Otherwise an
    // empty row could borrow a non-serving sibling's identity — e.g. an E row at
    // Queens Plaza mislabeling itself as the A to Far Rockaway (A is express here).
    const serving = getSameColorLines(pref.line).filter((l) => lineServesStop(pref.stop, l));
    const sameColorLines = serving.length ? serving : [pref.line];

    // If stop ID not found in metadata, fall back to defaults
    if (!stopId) {
      console.warn(`Stop ID not found for ${pref.stop} on ${pref.line}, using default`);
      return ['/api/subway/arrivals', { stopId: defaultStopId, direction: defaultDirection, lines: defaultLines, isPATH: false, isBus: false }];
    }
    
    // For PATH, convert direction: Uptown -> "To NY", Downtown -> "To NJ"
    const pathDirection = pref.direction === 'Uptown' ? 'To NY' : 'To NJ';
    
    if (isPATH) {
      return ['/api/path/arrivals', { station: stopId, direction: pathDirection, line: pref.line, isPATH: true, isBus: false }];
    }
    
    return ['/api/subway/arrivals', { stopId, direction: pref.direction, lines: sameColorLines.join(','), line: pref.line, isPATH: false, isBus: false }];
  };

  // Fetch real weather data from OpenWeatherMap
  const { data: weatherData } = useQuery<{
    icon: WeatherIconName;
    temperature: string;
    description: string;
    rainToday: boolean;
    snowToday: boolean;
    precipBadge?: { kind: string; phase: string; text: string } | null;
  }>({
    queryKey: ['/api/weather'],
    // Paired devices identify themselves so weather matches their setup location.
    queryFn: async () => {
      const token = getDeviceToken();
      const res = await fetch('/api/weather', token ? { headers: { 'x-device-token': token } } : undefined);
      if (!res.ok) throw new Error(`weather ${res.status}`);
      return res.json();
    },
    refetchInterval: 10 * 60 * 1000, // Refresh every 10 minutes
  });

  // Helper function to transform bus arrivals to SubwayArrival format
  const transformBusArrivals = async (params: { stopId?: string; routeId?: string }): Promise<SubwayArrival> => {
    // Pass routeId to backend for filtering to only show selected route's arrivals
    const url = `/api/bus/arrivals?stopId=${encodeURIComponent(params.stopId || '')}&routeId=${encodeURIComponent(params.routeId || '')}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error('Failed to fetch bus arrivals');
    const data = await res.json();
    const arrivals = data.arrivals || [];
    const mainArrival = arrivals[0];
    const secondArrival = arrivals[1];
    const thirdArrival = arrivals[2];
    // Use the stored route ID (e.g., "MTA NYCT_M31") for stable identification
    // TrackCard will extract the short name (e.g., "M31") for display using getBusRouteNumber
    const savedRouteId = params.routeId || '';
    // Use the API's short name if available, otherwise extract from saved route ID
    const getDisplayLine = (arrival: any) => arrival?.routeShortName || savedRouteId.split('_')[1] || 'Bus';
    return {
      direction: 'Bus',
      line: savedRouteId || mainArrival?.routeShortName || 'Bus',
      destination: mainArrival?.destinationName || 'Bus Service',
      subtitle: data.stopName || '',
      arrivalMinutes: [mainArrival?.arrivalMinutes ?? 99, secondArrival?.arrivalMinutes ?? 99, thirdArrival?.arrivalMinutes ?? 99],
      arrivalLines: [getDisplayLine(mainArrival), getDisplayLine(secondArrival), getDisplayLine(thirdArrival)],
      isBus: true,
    };
  };

  const makeArrivalQueryFn = (queryKey: any[]) => async () => {
    const params = queryKey[1] as { stopId?: string; stop?: string; station?: string; direction?: string; lines?: string; line?: string; routeId?: string; routeIds?: string; isPATH?: boolean; isBus?: boolean; isCitibike?: boolean; isFerry?: boolean; isNJT?: boolean; isNJB?: boolean };
    if (params.isCitibike) return null as unknown as SubwayArrival;
    if (params.isBus) return transformBusArrivals(params);
    if (params.isFerry) {
      const url = `/api/ferry/arrivals?routeIds=${encodeURIComponent(params.routeIds || '')}&stopId=${encodeURIComponent(params.stopId || '')}&direction=${encodeURIComponent(params.direction || 'Inbound')}`;
      const res = await fetch(url);
      if (!res.ok) throw new Error('Failed to fetch ferry arrivals');
      return res.json();
    }
    if (params.isNJB) {
      const url = `/api/njtbus/arrivals?stop=${encodeURIComponent(params.stop || '')}&stopName=${encodeURIComponent(params.direction || '')}`;
      const res = await fetch(url);
      if (!res.ok) throw new Error('Failed to fetch NJT bus arrivals');
      return res.json();
    }
    if (params.isNJT) {
      const url = `/api/njt/arrivals?stop=${encodeURIComponent(params.stop || '')}&direction=${encodeURIComponent(params.direction || '')}&line=${encodeURIComponent(params.line || '')}`;
      const res = await fetch(url);
      if (!res.ok) throw new Error('Failed to fetch NJT arrivals');
      return res.json();
    }
    const url = params.isPATH
      ? `/api/path/arrivals?station=${params.station}&direction=${encodeURIComponent(params.direction || '')}&line=${params.line}`
      : `/api/subway/arrivals?stopId=${params.stopId}&direction=${params.direction}&lines=${encodeURIComponent(params.lines || '')}&line=${encodeURIComponent(params.line || '')}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error('Failed to fetch arrivals');
    return res.json();
  };

  const isNonFetchableRow = (line?: string) => !line || line === 'CITIBIKE' || line === 'DRIVING';

  // Fetch real-time arrivals for row 1 (subway, PATH, bus, or ferry)
  const row1QueryKey = getArrivalsQueryKey(row1Pref, 1);
  const { data: row1Arrivals } = useQuery<SubwayArrival>({
    queryKey: row1QueryKey,
    queryFn: makeArrivalQueryFn(row1QueryKey),
    refetchInterval: 30 * 1000,
    enabled: !isNonFetchableRow(row1Pref?.line),
  });

  // Fetch real-time arrivals for row 2 (subway, PATH, bus, or ferry)
  const row2QueryKey = getArrivalsQueryKey(row2Pref, 2);
  const { data: row2Arrivals } = useQuery<SubwayArrival>({
    queryKey: row2QueryKey,
    queryFn: makeArrivalQueryFn(row2QueryKey),
    refetchInterval: 30 * 1000,
    enabled: !isNonFetchableRow(row2Pref?.line),
  });

  // Fetch real-time arrivals for row 3
  const row3QueryKey = getArrivalsQueryKey(row3Pref, 3);
  const { data: row3Arrivals } = useQuery<SubwayArrival>({
    queryKey: row3QueryKey,
    queryFn: makeArrivalQueryFn(row3QueryKey),
    refetchInterval: 30 * 1000,
    enabled: transportRows >= 3 && !isNonFetchableRow(row3Pref?.line),
  });

  // Fetch real-time arrivals for row 4
  const row4QueryKey = getArrivalsQueryKey(row4Pref, 4);
  const { data: row4Arrivals } = useQuery<SubwayArrival>({
    queryKey: row4QueryKey,
    queryFn: makeArrivalQueryFn(row4QueryKey),
    refetchInterval: 30 * 1000,
    enabled: transportRows >= 4 && !isNonFetchableRow(row4Pref?.line),
  });

  // --- Tile display data: one arrivals query per train tile, one route query
  // per driving tile (same sources and refresh rates as the row screen).
  // Results are looked up by query key, and each key is requested once: two
  // tiles for the same stop would otherwise shift every later tile's data.
  const trainTiles = tileList.filter((t) => !isNonFetchableRow(t.line));
  const tileKeyOf = (t: KioskTile) => getArrivalsQueryKey(t as unknown as KioskPreference, 1);
  const tileKeys = Array.from(new Map(trainTiles.map((t) => { const k = tileKeyOf(t); return [JSON.stringify(k), k] as const; })).values());
  const tileArrivalResults = useQueries({
    queries: tileKeys.map((key) => ({ queryKey: key, queryFn: makeArrivalQueryFn(key), refetchInterval: 30 * 1000 })),
  });
  const tileArrivalsByKey = new Map(tileKeys.map((k, i) => [JSON.stringify(k), tileArrivalResults[i]?.data as SubwayArrival | undefined]));
  const parseJson = (s: string): any => { try { return JSON.parse(s); } catch { return null; } };
  const drivingTiles = tileList.filter((t) => t.line === 'DRIVING');
  const drivingSlots = Array.from(new Map(drivingTiles.map((t) => [t.stop, parseJson(t.stop) ?? {}] as const)).entries());
  const tileRoutes = useQueries({
    queries: drivingSlots.map(([, slot]) => {
      return {
        queryKey: ['/api/driving/route', slot.origin, slot.destination],
        queryFn: async () => {
          const res = await fetch(`/api/driving/route?origin=${encodeURIComponent(slot.origin ?? '')}&destination=${encodeURIComponent(slot.destination ?? '')}`);
          if (!res.ok) throw new Error('Route fetch failed');
          return res.json();
        },
        refetchInterval: 5 * 60 * 1000,
        enabled: !!slot.origin && !!slot.destination,
      };
    }),
  });

  // Check if any line in the same-color group has an alert
  const hasAlertForLine = (line: string): boolean => {
    if (!alertsData?.alertsByRoute) return false;
    
    // For PATH, LIRR, MNR - check specific line
    if (line.startsWith('PATH-') || line.startsWith('LIRR-') || line.startsWith('MNR-')) {
      return !!alertsData.alertsByRoute[line]?.hasAlert;
    }
    
    // For subway, check all same-color lines
    const sameColorLines = getSameColorLines(line);
    return sameColorLines.some(l => alertsData.alertsByRoute[l]?.hasAlert);
  };

  // Get all alert descriptions for a line and same-color group
  const getAlertDescriptions = (line: string): string[] => {
    if (!alertsData?.alertsByRoute) return [];
    
    const allDescriptions: string[] = [];
    
    // For PATH, LIRR, MNR - get specific line alerts only
    if (line.startsWith('PATH-') || line.startsWith('LIRR-') || line.startsWith('MNR-')) {
      const alert = alertsData.alertsByRoute[line];
      if (alert?.descriptions) {
        allDescriptions.push(...alert.descriptions);
      }
      return allDescriptions;
    }
    
    // For subway, collect alerts from all same-color lines
    const sameColorLines = getSameColorLines(line);
    for (const l of sameColorLines) {
      const alert = alertsData.alertsByRoute[l];
      if (alert?.descriptions) {
        allDescriptions.push(...alert.descriptions);
      }
    }
    
    // Remove duplicates
    return Array.from(new Set(allDescriptions));
  };

  // Combine arrivals for display
  const fallback = (pref: typeof rowPrefs[0], defaultLine: string): SubwayArrival => ({
    direction: "Loading",
    line: pref?.line ?? defaultLine,
    destination: "Loading...",
    subtitle: "",
    arrivalMinutes: [],
    arrivalLines: [],
  });
  const subwayData: SubwayArrival[] = [
    padArrivals(applyCommuteFilter(row1Arrivals || fallback(row1Pref, "N"))),
    padArrivals(applyCommuteFilter(row2Arrivals || fallback(row2Pref, "W"))),
    ...(transportRows >= 3 ? [padArrivals(applyCommuteFilter(row3Arrivals || fallback(row3Pref, "N")))] : []),
    ...(transportRows >= 4 ? [padArrivals(applyCommuteFilter(row4Arrivals || fallback(row4Pref, "W")))] : []),
  ];

  // Heights account for the station label rendered above each card
  const labelHeight = transportRows === 4 ? 16 : 20;
  const labelOverhead = labelHeight + 3; // font height + gap below label
  const rowHeight = transportRows >= 3
    ? Math.floor((400 - (transportRows - 1) * 9 - transportRows * labelOverhead) / transportRows)
    : 115 - labelOverhead;

  const getStationLabel = (pref: typeof rowPrefs[0], track: SubwayArrival): string | null => {
    if (!pref || pref.line === 'CITIBIKE' || pref.line === 'DRIVING') return null;
    if (track.isBus) return track.subtitle || null;
    if (pref.line.startsWith('FERRY-')) {
      const routeId = pref.line.replace('FERRY-', '');
      const stop = FERRY_LINE_MAP[routeId]?.stops.find(s => s.id === pref.stop);
      return stop?.name ?? pref.stop ?? null;
    }
    return pref.stop || null;
  };

  // Fallback weather data while loading
  const defaultWeather = { icon: "day-sunny" as WeatherIconName, temperature: "--°", description: "Loading", rainToday: false, snowToday: false };

  // Convert temperature based on settings
  const convertTemperature = (tempStr: string): string => {
    if (!settings || settings.temperatureUnit === "fahrenheit") {
      return tempStr;
    }
    const match = tempStr.match(/(-?\d+)/);
    if (match) {
      const fahrenheit = parseInt(match[1], 10);
      const celsius = Math.round((fahrenheit - 32) * 5 / 9);
      return `${celsius}°`;
    }
    return tempStr;
  };

  const w = weatherData || defaultWeather;
  const displayWeather = { ...w, temperature: convertTemperature(w.temperature) };


  const handleRowClick = (rowIndex: number) => {
    if (isEditMode) {
      // Navigate to settings with edit context
      // Row 1 is index 0, Row 2 is index 1
      const rowNumber = rowIndex + 1;
      setLocation(`/settings?editRow=${rowNumber}`);
    }
  };

  // Bus feeds send names in capitals; show them like the row screen does
  // ("STEINWAY ST/31 AV" -> "Steinway St/31 Av"), keeping common abbreviations.
  const KEEP_UPPER = ['LES', 'JFK', 'NYC', 'WTC', 'NJ', 'NY', 'SBS', 'LIRR', 'MNR', 'PATH'];
  const busCase = (text: string) =>
    text.toLowerCase().replace(/[a-z0-9']+/g, (w) => (KEEP_UPPER.includes(w.toUpperCase()) ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1)))
      .replace(/ Via /g, ' via ').replace(/Select Bus/gi, 'SBS');

  // Direction wording per mode (same rules as TrackCard).
  const tileDirection = (line: string, direction: string) => {
    if (line.startsWith('PATH-')) return direction === 'Uptown' || direction === 'To NY' ? 'To NY' : 'To NJ';
    if (line.startsWith('LIRR') || line.startsWith('NJT-')) return direction === 'Uptown' ? 'Inbound' : direction === 'Downtown' ? 'Outbound' : direction;
    if (line.startsWith('MNR') || ['7', 'L', 'J', 'Z'].includes(line)) return direction === 'Uptown' ? 'Outbound' : direction === 'Downtown' ? 'Inbound' : direction;
    return direction;
  };
  const tileSizes = useMemo(() => getTileSizes(), [configEpoch, tilesData]);
  const clockSizeChoice = useMemo(() => getClockSize(), [configEpoch, tilesData]);
  const hiddenTileKeys = useMemo(() => new Set(getHiddenTiles()), [configEpoch, tilesData]);
  const tileItems: TileScreenItem[] = tileList.map((t) => {
    const id = `${t.position}`;
    const size = tileSizes[`${t.line}|${t.stop}|${t.direction}`];
    const hidden = hiddenTileKeys.has(`${t.line}|${t.stop}|${t.direction}`);
    if (t.line === 'CITIBIKE') {
      const v = parseJson(t.stop) ?? {};
      const dockId = v.id ?? v.slots?.find((x: any) => x?.id)?.id;
      const st = citibikeStations.find((s) => s.station_id === dockId);
      const ebikes = st?.ebikes_available ?? 0;
      return {
        id, size, hidden, kind: 'citibike', label: v.name ?? v.slots?.find((x: any) => x?.id)?.name ?? 'Citi Bike',
        // Open docks (the P) always show on 2 and 3 tiles; the Citi Bike
        // "Show parking" switch adds them to 1-tile cards
        data: { ebikes, bikes: Math.max(0, (st?.bikes_available ?? 0) - ebikes), docks: st ? (st.docks_available ?? 0) : null, docksOn1: showParking },
      };
    }
    if (t.line === 'DRIVING') {
      const slot = parseJson(t.stop) ?? {};
      const route: any = tileRoutes[drivingSlots.findIndex(([stop]) => stop === t.stop)]?.data;
      const label = slot.originName && slot.destName ? `${slot.originName} to ${slot.destName}` : route ? `${route.originCity} to ${route.destCity}` : 'Driving';
      return {
        id, size, hidden, kind: 'driving', label,
        data: {
          via: route?.mainRoute ?? '…',
          minutes: route ? Math.round(route.durationTrafficSeconds / 60) : 0,
          interstate: route?.isInterstate ? route.interstateNumber : null,
          delayed: !!route?.hasTrafficDelay,
        },
      };
    }
    const pref = t as unknown as KioskPreference;
    const raw = tileArrivalsByKey.get(JSON.stringify(tileKeyOf(t)));
    const track = padArrivals(applyCommuteFilter(raw || fallback(pref, t.line)));
    const lines = track.arrivalLines.length ? track.arrivalLines : [t.line];
    const fix = (text: string) => (track.isBus ? busCase(text) : text);
    return {
      id, size, hidden, kind: 'train', label: fix(getStationLabel(pref, track) ?? t.stop),
      data: {
        direction: track.isBus ? 'Bus' : tileDirection(t.line, track.direction === 'Loading' ? t.direction : track.direction),
        destination: fix(track.destination.split('-')[0].trim()),
        subtitle: fix(track.subtitle),
        arrivalMinutes: track.arrivalMinutes,
        arrivalLines: lines,
        arrivalScheduled: track.arrivalScheduled,
        arrivalTimes: track.arrivalTimes,
        alertLines: Array.from(new Set([t.line, ...lines])).filter((l) => hasAlertForLine(l)),
        isBus: !!track.isBus,
      },
    };
  });

  // Empty state (replaces the old Broadway N/W default): neutral splash while
  // deciding / redirecting to the pairing screen.
  if (emptyScreen === "checking" || emptyScreen === "pair") {
    return (
      <div className="min-h-screen bg-[#0b0b0b] flex flex-col items-center justify-center p-8 fullscreen-wrapper">
        <div className="relative fullscreen-container" style={{ transform: `scale(${kioskScale})`, transformOrigin: 'center center' }}>
          <main className="bg-[#0b0b0b] relative flex items-center justify-center" style={{ width: '800px', height: '480px' }}>
            <img src={moovmiiLogoV2} alt="moovmii" style={{ height: 42 }} />
          </main>
        </div>
      </div>
    );
  }

  if (tileMode) {
    return (
      <div className="min-h-screen bg-black flex flex-col items-center justify-center p-8 fullscreen-wrapper">
        <div className="relative fullscreen-container" style={{ transform: `scale(${kioskScale})`, transformOrigin: 'center center' }}>
          <main className="relative" style={{ width: '800px', height: '480px' }} data-testid="kiosk-tiles">
            <TileScreen
              items={tileItems}
              clock24={settings?.clockFormat === '24hr'}
              clockSize={clockSizeChoice || undefined}
              alertsFor={getAlertDescriptions}
              weather={{ icon: displayWeather.icon, temperature: displayWeather.temperature, description: displayWeather.description, badge: weatherData?.precipBadge?.text ?? null }}
            />
            {/* moovmii logo, bottom center in the strip below the last tile row */}
            <div className="absolute pointer-events-none" style={{ left: '50%', bottom: 6, transform: 'translateX(-50%)', lineHeight: 0 }} data-testid="tile-logo">
              <img src={moovmiiLogoV2} alt="moovmii" style={{ height: 14 }} />
            </div>
            {/* Settings: asks whether to edit on this screen or on a phone */}
            <button onClick={() => onGear(false)} className="absolute cursor-pointer" style={{ right: 0, bottom: 0, padding: 6, opacity: 0.5 }} data-testid="button-settings">
              <Settings className="w-5 h-5 text-white" />
            </button>
            {launcherFor(false)}
          </main>
        </div>
        {isDimmed && (
          <div onPointerDown={(e) => { e.stopPropagation(); wakeScreen(); }} style={{ position: "fixed", inset: 0, backgroundColor: deviceControls ? "transparent" : "rgba(0, 0, 0, 0.75)", zIndex: 300 }} data-testid="screen-dim-overlay" />
        )}
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#0b0b0b] flex flex-col items-center justify-center p-8 fullscreen-wrapper">
      <div className="relative fullscreen-container" style={{ transform: `scale(${kioskScale})`, transformOrigin: 'center center' }}>
        <main
          ref={mainRef}
          className="bg-[#0b0b0b] shadow-[0_6px_20px_rgba(0,0,0,0.25)] p-6 flex flex-col -z-11 relative"
          style={{ width: '800px', height: '480px', overflow: 'auto' }}
          data-testid="kiosk-main"
        >
        {/* Settings/Edit mode toggle - bottom right corner */}
        <div className="absolute bottom-[-5px] right-[-1px] z-20">
          {isEditMode ? (
            <button
              onClick={() => setIsEditMode(false)}
              className="block p-4 cursor-pointer"
              data-testid="button-cancel-edit"
            >
              <div
                className="rounded-[6px] flex items-center justify-center hover:opacity-80 transition-opacity"
                style={{ height: '28px', padding: '0 14px', backgroundColor: '#2D2C31' }}
              >
                <span style={{ fontFamily: 'Helvetica, Arial, sans-serif', fontSize: '14px', fontWeight: 600, color: '#ffffff' }}>
                  Done
                </span>
              </div>
            </button>
          ) : (
            <button
              onClick={() => onGear(true)}
              className="block p-4 cursor-pointer"
              data-testid="button-enter-edit"
            >
              <Settings className="w-6 h-6 text-white" data-testid="button-settings" />
            </button>
          )}
        </div>

        {transportRows >= 3 ? (
          /* 3 or 4 row mode: fill entire content area, no clock/weather */
          <section
            className="relative flex flex-col items-start justify-center"
            style={{ gap: '9px', height: '400px' }}
            data-testid="section-tracks"
          >
            {subwayData.map((track, idx) => {
              const pref = rowPrefs[idx];
              const isCitibikeRow = pref?.line === 'CITIBIKE';
              const isDrivingRow = pref?.line === 'DRIVING';
              const citibikeSlots = isCitibikeRow ? (() => { try { return JSON.parse(pref!.stop).slots; } catch { return [null, null, null]; } })() : null;
              const drivingSlots: (DrivingSlot | null)[] = isDrivingRow ? (() => { try { return JSON.parse(pref!.stop).slots; } catch { return [null, null, null]; } })() : [null, null, null];
              const stationLabel = getStationLabel(pref, track);
              return (
              <div
                key={idx}
                onPointerDown={onRowPointerDown(idx)}
                onPointerMove={onRowPointerMove(idx)}
                onPointerUp={onRowPointerUp(idx)}
                onPointerCancel={onRowPointerUp(idx)}
                style={{ display: 'flex', flexDirection: 'column', gap: '3px', height: `${labelHeight + 3 + rowHeight}px`, touchAction: 'pan-y', ...rowDragStyle(idx) }}
              >
                {stationLabel && !isDrivingRow && (
                  <div style={{ display: 'flex', alignItems: 'center', height: `${labelHeight}px` }}>
                    <span style={{ fontFamily: 'Helvetica, Arial, sans-serif', fontSize: `${labelHeight}px`, fontWeight: 700, color: '#ffffff', lineHeight: `${labelHeight}px`, whiteSpace: 'nowrap' }}>
                      {stationLabel}
                    </span>
                    {isEditMode && (
                      <FavoriteBox
                        favorited={isRowFavorited(idx)}
                        label={`Favorite this ${favoriteWord(pref?.line)}`}
                        onClick={() => toggleFavorite(idx)}
                      />
                    )}
                  </div>
                )}
                <div
                  onClick={() => handleRowClick(idx)}
                  className={`relative ${isEditMode ? 'cursor-pointer edit-mode-outline' : ''}`}
                  data-testid={`track-row-${idx}`}
                >
                  {isCitibikeRow ? (
                    <CitibikeDockRow slots={citibikeSlots} stations={citibikeStations} rowHeight={rowHeight} labelHeight={labelHeight} showParking={showParking} firstLabelOverride={isEditMode ? <FavoriteBox standalone favorited={isRowFavorited(idx)} label="Favorite these Docks" onClick={() => toggleFavorite(idx)} /> : undefined} />
                  ) : isDrivingRow ? (
                    <DrivingRouteCard slots={drivingSlots} rowHeight={rowHeight} labelHeight={labelHeight} firstLabelOverride={isEditMode ? <FavoriteBox standalone favorited={isRowFavorited(idx)} label="Favorite these Routes" onClick={() => toggleFavorite(idx)} /> : undefined} />
                  ) : (
                    <TrackCard
                      direction={track.direction}
                      line={track.line}
                      destination={track.destination}
                      subtitle={track.subtitle}
                      arrivalMinutes={track.arrivalMinutes}
                      arrivalLines={track.arrivalLines}
                      isDowntown={idx % 2 === 1}
                      hasAlert={hasAlertForLine(track.line)}
                      alertDescriptions={getAlertDescriptions(track.line)}
                      isBus={track.isBus}
                      rowHeight={rowHeight}
                    />
                  )}
                  {isEditMode && <EditOverlay label={`Edit Row ${idx + 1}`} />}
                </div>
              </div>
              );
            })}
          </section>
        ) : (
          /* 2 row mode: original layout with clock and weather */
          <section className="relative flex flex-col gap-4 mb-6 items-start" data-testid="section-tracks">
            {subwayData.map((track, idx) => {
              const pref = rowPrefs[idx];
              const isCitibikeRow = pref?.line === 'CITIBIKE';
              const isDrivingRow = pref?.line === 'DRIVING';
              const citibikeSlots = isCitibikeRow ? (() => { try { return JSON.parse(pref!.stop).slots; } catch { return [null, null, null]; } })() : null;
              const drivingSlots: (DrivingSlot | null)[] = isDrivingRow ? (() => { try { return JSON.parse(pref!.stop).slots; } catch { return [null, null, null]; } })() : [null, null, null];
              const stationLabel = getStationLabel(pref, track);
              return (
              <div
                key={idx}
                onPointerDown={onRowPointerDown(idx)}
                onPointerMove={onRowPointerMove(idx)}
                onPointerUp={onRowPointerUp(idx)}
                onPointerCancel={onRowPointerUp(idx)}
                style={{ display: 'flex', flexDirection: 'column', gap: '3px', height: `${labelHeight + 3 + rowHeight}px`, touchAction: 'pan-y', ...rowDragStyle(idx) }}
              >
                {stationLabel && !isDrivingRow && (
                  <div style={{ display: 'flex', alignItems: 'center', height: `${labelHeight}px` }}>
                    <span style={{ fontFamily: 'Helvetica, Arial, sans-serif', fontSize: `${labelHeight}px`, fontWeight: 700, color: '#ffffff', lineHeight: `${labelHeight}px`, whiteSpace: 'nowrap' }}>
                      {stationLabel}
                    </span>
                    {isEditMode && (
                      <FavoriteBox
                        favorited={isRowFavorited(idx)}
                        label={`Favorite this ${favoriteWord(pref?.line)}`}
                        onClick={() => toggleFavorite(idx)}
                      />
                    )}
                  </div>
                )}
                <div
                  onClick={() => handleRowClick(idx)}
                  className={`relative ${isEditMode ? 'cursor-pointer edit-mode-outline' : ''}`}
                  data-testid={`track-row-${idx}`}
                >
                  {isCitibikeRow ? (
                    <CitibikeDockRow slots={citibikeSlots} stations={citibikeStations} rowHeight={rowHeight} labelHeight={labelHeight} showParking={showParking} firstLabelOverride={isEditMode ? <FavoriteBox standalone favorited={isRowFavorited(idx)} label="Favorite these Docks" onClick={() => toggleFavorite(idx)} /> : undefined} />
                  ) : isDrivingRow ? (
                    <DrivingRouteCard slots={drivingSlots} rowHeight={rowHeight} labelHeight={labelHeight} firstLabelOverride={isEditMode ? <FavoriteBox standalone favorited={isRowFavorited(idx)} label="Favorite these Routes" onClick={() => toggleFavorite(idx)} /> : undefined} />
                  ) : (
                    <TrackCard
                      direction={track.direction}
                      line={track.line}
                      destination={track.destination}
                      subtitle={track.subtitle}
                      arrivalMinutes={track.arrivalMinutes}
                      arrivalLines={track.arrivalLines}
                      isDowntown={idx === 1}
                      hasAlert={hasAlertForLine(track.line)}
                      alertDescriptions={getAlertDescriptions(track.line)}
                      isBus={track.isBus}
                      rowHeight={rowHeight}
                    />
                  )}
                  {isEditMode && <EditOverlay label={`Edit Row ${idx + 1}`} />}
                </div>
              </div>
              );
            })}
          </section>
        )}

        {transportRows < 3 && <section className="relative flex-1">
          <div className="flex flex-col justify-center items-start h-full">
            <div style={{ display: 'flex', alignItems: 'flex-end', gap: '25px', ...(isEditMode ? { width: '537px' } : {}) }}>
              <div
                className={`relative inline-flex items-center flex-shrink-0 ${isEditMode ? 'cursor-pointer' : ''}`}
                style={{
                  transform: 'translateY(-2px)',
                  padding: '8px 12px',
                  height: '169px',
                  borderRadius: '12px',
                  ...(isEditMode ? { boxShadow: '0 0 0 3px #FFFFFF' } : {})
                }}
                onClick={() => isEditMode && setLocation('/clock-settings')}
                {...holdReset}
                data-testid="clock-edit-area"
              >
                <ClockDisplay
                  format={settings?.clockFormat === "24hr" ? "24" : "12"}
                  hideAmPm={isEditMode}
                />
                {isEditMode && <EditOverlay label="Edit Clock" />}
              </div>
              {isEditMode && (
                <div
                  className="cursor-pointer"
                  style={{
                    flex: 1,
                    height: '30px',
                    borderRadius: '8px',
                    boxShadow: '0 0 0 3px #FFFFFF',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    padding: '0 20px',
                    transform: 'translateX(20px) translateY(-2px)',
                    position: 'relative',
                    zIndex: 50,
                  }}
                  onClick={() => setLocation('/settings-menu')}
                  data-testid="other-settings-edit-area"
                >
                  <div style={{ fontFamily: 'Helvetica, Arial, sans-serif', fontSize: '19px', fontWeight: 600, color: '#FFFFFF', whiteSpace: 'nowrap' }}>
                    Other Settings
                  </div>
                </div>
              )}
            </div>
          </div>

          <div data-testid="section-weather">
            <div
              className="absolute"
              style={{
                left: '562px',
                top: '50%',
                transform: 'translateY(calc(-50% - 3px))'
              }}
            >
              <div
                className={`relative flex items-center justify-center ${isEditMode ? 'cursor-pointer' : ''}`}
                style={{ width: '169px', height: '169px' }}
                onClick={() => isEditMode && setLocation('/weather-settings')}
                data-testid="weather-edit-area"
              >
                <WeatherTile
                  icon={displayWeather.icon}
                  temperature={displayWeather.temperature}
                  description={displayWeather.description}
                  rainToday={isEditMode ? false : displayWeather.rainToday}
                  snowToday={isEditMode ? false : displayWeather.snowToday}
                />
                {isEditMode && <EditOverlay label="Edit Weather" style={{ left: '-24px', bottom: '66px', boxShadow: '0 0 0 3px #FFFFFF' }} />}
              </div>
            </div>
          </div>
        </section>}
        {!isEditMode && (
          <div className="absolute bottom-[1px] left-1/2 -translate-x-1/2 pointer-events-none">
            <img src={moovmiiLogoV2} alt="moovmii" style={{ height: 18 }} />
          </div>
        )}
        {launcherFor(true)}
        </main>
      </div>

      {/* Screen dim overlay — first tap wakes, doesn't click through */}
      {isDimmed && (
        <div
          onPointerDown={(e) => { e.stopPropagation(); wakeScreen(); }}
          style={{ position: "fixed", inset: 0, backgroundColor: deviceControls ? "transparent" : "rgba(0, 0, 0, 0.75)", zIndex: 300 }}
          data-testid="screen-dim-overlay"
        />
      )}
    </div>
  );
}
