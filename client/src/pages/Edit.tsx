import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ChevronRight, ChevronUp, ChevronDown, X, Plus, Search, Check } from "lucide-react";
import { SetupFlow, type SetupAddHost } from "@/pages/Setup";
import { pathDirLabel } from "@/lib/pathSuggest";
import { describe, useItemNames, summarize, counterLine, MiniGrid, SizeButtons, HideButton, placeText, sectionsOf, moveInSection, reorderForHide, SectionHeading, CLOCK_OPTIONS, clockName, clockOnlyLayout, itemKey, parseJson, type Item, type Sizes } from "@/lib/displayItems";
import { FERRY_LINES, FERRY_LINE_MAP } from "@/lib/ferryConfig";
import { TIME_OPTIONS, formatTime12, DEFAULT_SCREEN_DIM } from "@/lib/screenDim";
import { pathRouteShort, pathRouteColors } from "@shared/stopMetadata";
import { MAX_ITEMS, type TileSize } from "@shared/tileLayout";
import { COMMUTE_OPTIONS, type DeviceExtra, type ExtraDrivingLocation, type ExtraScreenDim } from "@shared/deviceExtra";
import moovmiiLogo from "@assets/moovmii logo v2 (White).png";

// Phone settings editor. Opened by scanning the QR (or entering the code) that
// the tablet shows under gear → "On Your Phone". The code is traded for a
// temporary pass for that one tablet; no account or sign-in. Every change
// saves immediately and the tablet picks it up within a few seconds.

const font = { fontFamily: "Helvetica, Arial, sans-serif" };
const TOKEN_KEY = "moovmii_edit_token";
const MIN_ITEMS = 2;

type Config = {
  device: { name: string | null };
  settings: { temperatureUnit: string; clockFormat: string; transportRows: number } | null;
  extra: DeviceExtra;
  onboarding: { locationType?: string | null; address?: string | null; lat?: number | null; lon?: number | null } | null;
  preferences: (Item & { row: number })[];
  favorites: Item[];
  tiles: Item[];
};
type Patch = { name?: string; settings?: Partial<NonNullable<Config["settings"]>>; extra?: DeviceExtra; tiles?: Item[]; onboarding?: Partial<NonNullable<Config["onboarding"]>> };
type View = "home" | "items" | "clock" | "display" | "general" | "transport"
  | "add:subway" | "add:path" | "add:nycbus" | "add:citibike" | "add:ferry" | "add:driving";

const ADD_MODES: { view: View; label: string }[] = [
  { view: "add:subway", label: "Subway" },
  { view: "add:nycbus", label: "NYC Bus" },
  { view: "add:citibike", label: "Citi Bike" },
  { view: "add:path", label: "PATH Train" },
  { view: "add:ferry", label: "NYC Ferry" },
  { view: "add:driving", label: "Driving" },
];


// A tablet still on the older row layout has no tile list. Build one from what
// it shows now (its rows, then its saved favorites) so the phone has a starting
// point; saving it is what switches the tablet to tiles.
function rowsToItems(cfg: Config): Item[] {
  const rows = cfg.settings?.transportRows ?? 2;
  const source: Item[] = [
    ...cfg.preferences.filter((p) => p.row <= rows).sort((a, b) => a.row - b.row),
    ...cfg.favorites,
  ];
  const out: Item[] = [];
  const seen = new Set<string>();
  const push = (t: Item) => { const k = itemKey(t); if (!seen.has(k)) { seen.add(k); out.push(t); } };
  for (const p of source) {
    const v = p.line === "CITIBIKE" || p.line === "DRIVING" ? parseJson(p.stop) : null;
    if (p.line === "CITIBIKE" && Array.isArray(v?.slots)) {
      for (const d of v.slots) if (d?.id) push({ line: "CITIBIKE", stop: JSON.stringify({ id: d.id, name: d.name }), direction: "citibike" });
    } else if (p.line === "DRIVING" && Array.isArray(v?.slots)) {
      for (const d of v.slots) if (d?.origin && d?.destination) push({ line: "DRIVING", stop: JSON.stringify(d), direction: "driving" });
    } else {
      push({ line: p.line, stop: p.stop, direction: p.direction });
    }
  }
  return out.slice(0, MAX_ITEMS);
}

export default function Edit() {
  const [phase, setPhase] = useState<"starting" | "code" | "ready" | "ended">("starting");
  const [token, setToken] = useState<string | null>(null);
  const [cfg, setCfg] = useState<Config | null>(null);
  const [view, setView] = useState<View>("home");
  const [codeInput, setCodeInput] = useState("");
  const [codeError, setCodeError] = useState("");
  const [busy, setBusy] = useState(false);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  // Items being edited before they can be saved (a row-layout tablet, or fewer than 2 items)
  const [draftItems, setDraftItems] = useState<Item[] | null>(null);
  const tokenRef = useRef<string | null>(null);

  const sessionOver = (message: string) => {
    sessionStorage.removeItem(TOKEN_KEY);
    tokenRef.current = null;
    setToken(null);
    setCfg(null);
    setCodeError(message);
    setPhase("code");
  };
  const editFetch = (path: string, init: RequestInit = {}) =>
    fetch(path, { ...init, headers: { "content-type": "application/json", "x-edit-token": tokenRef.current || "", ...(init.headers || {}) } });

  const load = async (t: string) => {
    tokenRef.current = t;
    const res = await fetch("/api/edit/config", { headers: { "x-edit-token": t } }).catch(() => null);
    if (!res) { setCodeError("Can't reach moovmii. Check your connection and try again."); setPhase("code"); return; }
    if (res.status === 401) { sessionOver("That editing session has ended. Get a new code from the tablet."); return; }
    if (!res.ok) { setCodeError("Something went wrong. Try the code again."); setPhase("code"); return; }
    setCfg(await res.json());
    setToken(t);
    setPhase("ready");
  };
  const claim = async (code: string) => {
    setBusy(true);
    setCodeError("");
    try {
      const res = await fetch("/api/edit/claim", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j.token) { setCodeError(j.error || "That code didn't work."); setPhase("code"); return; }
      sessionStorage.setItem(TOKEN_KEY, j.token);
      await load(j.token);
    } catch {
      setCodeError("Can't reach moovmii. Check your connection and try again.");
      setPhase("code");
    } finally { setBusy(false); }
  };

  // Start: a code in the link (QR scan), else a pass from earlier in this tab, else ask for the code.
  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get("c");
    window.history.replaceState({ editView: "home" }, "", "/edit");
    const stored = sessionStorage.getItem(TOKEN_KEY);
    if (code) claim(code);
    else if (stored) load(stored);
    else setPhase("code");
    const onPop = (e: PopStateEvent) => setView((e.state?.editView as View) ?? "home");
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Tell the server this page is open, so the tablet shows "Phone is editing"
  // and checks for changes every few seconds.
  useEffect(() => {
    if (phase !== "ready") return;
    const ping = async () => {
      if (document.visibilityState !== "visible") return;
      const res = await editFetch("/api/edit/ping").catch(() => null);
      if (res?.status === 401) sessionOver("That editing session has ended. Get a new code from the tablet.");
    };
    const id = setInterval(ping, 15000);
    document.addEventListener("visibilitychange", ping);
    return () => { clearInterval(id); document.removeEventListener("visibilitychange", ping); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  const go = (v: View) => { window.history.pushState({ editView: v }, ""); setView(v); window.scrollTo(0, 0); };
  const back = () => window.history.back();

  // Saves run one at a time, in order, so a quick series of changes (dragging a
  // slider) can't land out of order. The screen updates first; the server follows.
  const queue = useRef<Promise<void>>(Promise.resolve());
  const pending = useRef(0);
  const save = (patch: Patch) => {
    setCfg((c) => c && {
      ...c,
      device: patch.name !== undefined ? { ...c.device, name: patch.name } : c.device,
      settings: patch.settings ? { temperatureUnit: "fahrenheit", clockFormat: "12hr", transportRows: 2, ...c.settings, ...patch.settings } : c.settings,
      extra: patch.extra ? { ...c.extra, ...patch.extra } : c.extra,
      tiles: patch.tiles ?? c.tiles,
      onboarding: patch.onboarding ? { ...c.onboarding, ...patch.onboarding } : c.onboarding,
    });
    pending.current++;
    setSaveState("saving");
    queue.current = queue.current.then(async () => {
      let ok = false;
      try {
        const res = await editFetch("/api/edit/config", { method: "PUT", body: JSON.stringify(patch) });
        if (res.status === 401) { sessionOver("That editing session has ended. Get a new code from the tablet."); return; }
        ok = res.ok;
      } catch {}
      pending.current--;
      if (!ok) {
        setSaveState("error");
        // Show what the tablet really has
        const fresh = await editFetch("/api/edit/config").then((r) => (r.ok ? r.json() : null)).catch(() => null);
        if (fresh) { setCfg(fresh); setDraftItems(null); }
      } else if (pending.current === 0) setSaveState("saved");
    });
  };

  const finish = async () => {
    await queue.current;
    await editFetch("/api/edit/session", { method: "DELETE" }).catch(() => {});
    sessionStorage.removeItem(TOKEN_KEY);
    tokenRef.current = null;
    setPhase("ended");
  };

  if (phase === "starting") return <Shell><Center>Connecting to your moovmii…</Center></Shell>;
  if (phase === "ended") {
    return (
      <Shell>
        <Center>
          <div style={{ fontSize: "24px", fontWeight: 700, color: "#fff" }}>All done</div>
          <div style={{ marginTop: "10px", lineHeight: 1.45 }}>Your changes are on the display. You can close this page.</div>
        </Center>
      </Shell>
    );
  }
  if (phase === "code" || !cfg) {
    const digits = codeInput.replace(/\D/g, "").slice(0, 6);
    return (
      <Shell>
        <div style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "center", padding: "0 6px" }}>
          <h1 style={{ ...font, fontSize: "24px", fontWeight: 700, margin: "0 0 10px" }}>Edit your moovmii</h1>
          <p style={{ ...font, fontSize: "15px", color: "#bdbdbd", lineHeight: 1.45, margin: "0 0 22px" }}>
            On the tablet, tap the gear, choose <b>On Your Phone</b>, and enter the 6-digit code it shows.
          </p>
          <input value={digits} onChange={(e) => setCodeInput(e.target.value)} inputMode="numeric" autoComplete="one-time-code" placeholder="000000" data-testid="input-edit-code"
            style={{ ...font, height: "60px", borderRadius: "14px", backgroundColor: "#1c1c1f", border: "2px solid #2d2d31", color: "#fff", fontSize: "30px", letterSpacing: "8px", textAlign: "center", outline: "none" }} />
          {codeError && <div style={{ ...font, color: "#ff8a80", fontSize: "14px", marginTop: "12px", lineHeight: 1.4 }} data-testid="text-edit-code-error">{codeError}</div>}
          <button disabled={digits.length !== 6 || busy} onClick={() => claim(digits)} data-testid="button-edit-code-continue"
            style={{ ...primaryButton(digits.length !== 6 || busy), marginTop: "18px" }}>{busy ? "Checking…" : "Continue"}</button>
        </div>
      </Shell>
    );
  }

  // ---- signed in to one tablet ----
  const tileMode = cfg.tiles.length > 0;
  const items = draftItems ?? (tileMode ? cfg.tiles : rowsToItems(cfg));
  const dim: ExtraScreenDim = { ...DEFAULT_SCREEN_DIM, ...(cfg.extra.screenDim ?? {}) };
  const places = cfg.extra.drivingLocations ?? [];
  const sizes: Sizes = cfg.extra.tileSizes ?? {};
  const clockSize = cfg.extra.clockSize ?? 0;
  const hiddenKeys: string[] = cfg.extra.hiddenTiles ?? [];
  const setHide = (t: Item, hide: boolean) => {
    const keys = new Set(items.map(itemKey)); // also drops removed items
    const next = hiddenKeys.filter((k) => keys.has(k) && k !== itemKey(t));
    save({ extra: { hiddenTiles: hide ? [...next, itemKey(t)] : next } });
  };
  const setSize = (t: Item, v: TileSize | undefined) => {
    const next: Sizes = {};
    for (const it of items) { const k = itemKey(it); const s = k === itemKey(t) ? v : sizes[k]; if (s) next[k] = s; } // also drops sizes of removed items
    save({ extra: { tileSizes: next } });
  };
  const coords = cfg.onboarding?.lat != null && cfg.onboarding?.lon != null ? { lat: cfg.onboarding.lat, lon: cfg.onboarding.lon } : null;

  // Change the item list. A row-layout tablet is asked once before its first
  // save, since saving a tile list changes how its whole screen looks.
  const setItems = (next: Item[]): boolean => {
    if (!tileMode && draftItems === null && !window.confirm("This tablet uses the older row layout. Changing items here switches it to the tile layout, which shows your items as tiles on one screen. Continue?")) return false;
    if (next.length >= MIN_ITEMS && next.length <= MAX_ITEMS) {
      save({ tiles: next });
      setDraftItems(tileMode ? null : next);
    } else {
      setDraftItems(next); // can't be saved yet; kept here until it can
    }
    return true;
  };
  const addItems = (picked: Item[]) => {
    const have = new Set(items.map(itemKey));
    const fresh = picked.filter((p) => !have.has(itemKey(p)));
    const room = MAX_ITEMS - items.length;
    if (fresh.length > room) window.alert(`A display can save ${MAX_ITEMS} items. ${room > 0 ? `Only the first ${room} were added.` : "Remove one to add another."}`);
    if (fresh.length && room > 0) setItems([...items, ...fresh.slice(0, room)]);
    back();
  };

  if (view === "add:subway" || view === "add:path" || view === "add:nycbus" || view === "add:citibike") {
    const host: SetupAddHost = { mode: view.slice(4) as SetupAddHost["mode"], coords, onDone: addItems, onCancel: back };
    return <SetupFlow key={view} add={host} />;
  }

  const title: Record<string, string> = {
    items: "What's on the display", clock: "Clock & weather size", display: "Brightness & night dimming", general: "Clock, weather & location",
    transport: "Travel time, Citi Bike & driving", "add:ferry": "Add a ferry", "add:driving": "Add a drive",
  };

  return (
    <Shell>
      <div style={{ display: "flex", alignItems: "center", gap: "6px", minHeight: "44px", marginTop: "6px" }}>
        {view !== "home" && (
          <button onClick={back} aria-label="Back" style={{ background: "none", border: "none", color: "#fff", padding: "10px 8px 10px 0", cursor: "pointer" }} data-testid="button-edit-back">
            <ArrowLeft className="w-6 h-6" />
          </button>
        )}
        <h1 style={{ ...font, fontSize: "20px", fontWeight: 700, margin: 0, flex: 1 }}>{view === "home" ? (cfg.device.name || "Your moovmii") : title[view]}</h1>
        <span style={{ ...font, fontSize: "12px", color: saveState === "error" ? "#ff8a80" : "#8a8a8a" }} data-testid="text-save-state">
          {saveState === "saving" ? "Saving…" : saveState === "saved" ? "Saved ✓" : saveState === "error" ? "Couldn't save" : ""}
        </span>
      </div>

      {view === "home" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "10px", marginTop: "12px", flex: 1 }}>
          <p style={{ ...font, fontSize: "14px", color: "#9a9a9a", margin: "0 0 6px", lineHeight: 1.4 }}>Changes save as you make them and show on the display within a few seconds.</p>
          <NavRow label="What's on the display" detail={`${items.length} item${items.length === 1 ? "" : "s"}`} onClick={() => go("items")} testId="nav-items" />
          <NavRow label="Clock & weather size" detail={clockName(clockSize)} onClick={() => go("clock")} testId="nav-clock" />
          <NavRow label="Brightness & night dimming" detail={dim.enabled ? `Dims ${formatTime12(dim.start)} to ${formatTime12(dim.end)}` : "Night dimming off"} onClick={() => go("display")} testId="nav-display" />
          <NavRow label="Clock, weather & location" detail={`${cfg.settings?.clockFormat === "24hr" ? "24-hour" : "12-hour"} · ${cfg.settings?.temperatureUnit === "celsius" ? "°C" : "°F"}`} onClick={() => go("general")} testId="nav-general" />
          <NavRow label="Travel time, Citi Bike & driving" detail={cfg.extra.commuteMinutes ? `${cfg.extra.commuteMinutes} min to station` : "No travel time set"} onClick={() => go("transport")} testId="nav-transport" />
          <p style={{ ...font, fontSize: "13px", color: "#777", margin: "10px 0 0", lineHeight: 1.45 }}>
            WiFi and screen size are changed on the tablet itself: tap the gear and choose On This Screen.
          </p>
          <div style={{ flex: 1 }} />
          <button onClick={finish} style={primaryButton(false)} data-testid="button-edit-done">Done</button>
        </div>
      )}

      {view === "items" && (
        <ItemsView items={items} tileMode={tileMode} saved={draftItems === null || (items.length >= MIN_ITEMS && tileMode)}
          sizes={sizes} clockSize={clockSize} hiddenKeys={hiddenKeys} onSize={setSize} onHide={setHide} onChange={setItems} onAdd={go} />
      )}

      {view === "clock" && <ClockSizeList clockSize={clockSize} onPick={(size) => save({ extra: { clockSize: size } })} />}

      {view === "add:ferry" && <FerryAdd onAdd={(t) => addItems([t])} />}
      {view === "add:driving" && (
        <DrivingAdd places={places} onPlaces={(next) => save({ extra: { drivingLocations: next } })} onAdd={(t) => addItems([t])} />
      )}

      {view === "display" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "22px", marginTop: "16px" }}>
          {cfg.extra.device?.controls ? (
            <Slider label="Brightness" value={dim.brightness} min={0.05} testId="slider-edit-brightness"
              onCommit={(v) => save({ extra: { screenDim: { ...dim, brightness: v } } })} />
          ) : (
            <Note>Brightness can be set here once the tablet runs moovmii app 1.1 or newer. Night dimming below still works: it darkens the picture instead of the backlight.</Note>
          )}
          <Toggle label="Dim the screen at night" on={dim.enabled} onChange={(v) => save({ extra: { screenDim: { ...dim, enabled: v } } })} testId="toggle-edit-dim" />
          {dim.enabled && (
            <>
              <div style={{ display: "flex", gap: "12px" }}>
                <TimeSelect label="Dim at" value={dim.start} onChange={(v) => save({ extra: { screenDim: { ...dim, start: v } } })} testId="select-edit-dim-start" />
                <TimeSelect label="Back to normal at" value={dim.end} onChange={(v) => save({ extra: { screenDim: { ...dim, end: v } } })} testId="select-edit-dim-end" />
              </div>
              {cfg.extra.device?.controls && (
                <Slider label="Night brightness" value={dim.nightBrightness} min={0.01} testId="slider-edit-night-brightness"
                  onCommit={(v) => save({ extra: { screenDim: { ...dim, nightBrightness: v } } })} />
              )}
              <Note>A tap on the tablet at night returns it to normal brightness for a minute.</Note>
            </>
          )}
        </div>
      )}

      {view === "general" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "22px", marginTop: "16px" }}>
          <Choice label="Clock" value={cfg.settings?.clockFormat === "24hr" ? "24hr" : "12hr"} options={[["12hr", "12-hour"], ["24hr", "24-hour"]]}
            onChange={(v) => save({ settings: { clockFormat: v } })} testId="choice-clock" />
          <Choice label="Temperature" value={cfg.settings?.temperatureUnit === "celsius" ? "celsius" : "fahrenheit"} options={[["fahrenheit", "°F"], ["celsius", "°C"]]}
            onChange={(v) => save({ settings: { temperatureUnit: v } })} testId="choice-temperature" />
          <AddressField label="Display address" hint="Sets the weather location and which stops are suggested as nearby."
            value={cfg.onboarding?.address ?? ""} onPick={(address, c) => save({ onboarding: { address, lat: c?.lat ?? null, lon: c?.lon ?? null } })} />
          <TextField label="Tablet name" hint="Only used to tell your displays apart." value={cfg.device.name ?? ""} placeholder="Front hallway"
            onCommit={(v) => save({ name: v })} testId="input-edit-name" />
        </div>
      )}

      {view === "transport" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "22px", marginTop: "16px" }}>
          <div>
            <Label>Travel time to your station</Label>
            <Hint>Trains leaving sooner than this are hidden, since you couldn't catch them.</Hint>
            <div style={{ display: "flex", flexWrap: "wrap", gap: "8px", marginTop: "10px" }}>
              {COMMUTE_OPTIONS.map((m) => (
                <Chip key={m} on={(cfg.extra.commuteMinutes ?? 0) === m} label={m === 0 ? "Off" : `${m} min`} onClick={() => save({ extra: { commuteMinutes: m } })} testId={`chip-commute-${m}`} />
              ))}
            </div>
          </div>
          <Toggle label="Citi Bike: show open docks" hint="Adds a P with the number of free parking spots." on={!!cfg.extra.citibikeShowParking}
            onChange={(v) => save({ extra: { citibikeShowParking: v } })} testId="toggle-edit-parking" />
          <div>
            <Label>Driving places</Label>
            <Hint>Named addresses used for drive-time items.</Hint>
            <PlaceList places={places} onPlaces={(next) => save({ extra: { drivingLocations: next } })} />
          </div>
        </div>
      )}
    </Shell>
  );
}

// ---- What's on the display ----
// The clock and weather size choices (also the last step of first-time setup).
export function ClockSizeList({ clockSize, onPick }: { clockSize: number; onPick: (size: (typeof CLOCK_OPTIONS)[number]["size"]) => void }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "10px", marginTop: "12px" }}>
      <p style={{ ...font, fontSize: "14px", color: "#9a9a9a", margin: "0 0 4px", lineHeight: 1.4 }}>Blue is the clock and weather. If your transportation does not fill the rest of the screen, the clock grows to use the space.</p>
      {CLOCK_OPTIONS.map((o) => (
        <button key={o.size} onClick={() => onPick(o.size)} aria-pressed={clockSize === o.size} data-testid={`clock-size-${o.size}`}
          style={{ ...rowBox, minHeight: "82px", gap: "16px", cursor: "pointer", textAlign: "left", border: `2px solid ${clockSize === o.size ? "#fff" : "transparent"}` }}>
          <div style={{ backgroundColor: "#000", borderRadius: "8px", padding: "8px" }}>
            {o.size === 0 ? <div style={{ ...font, width: 118, height: 53, display: "flex", alignItems: "center", justifyContent: "center", fontSize: "13px", color: "#9a9a9a" }}>Fits itself</div> : <MiniGrid layout={clockOnlyLayout(o.size)} scale={1.25} clockOnly />}
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ ...font, fontSize: "16px", fontWeight: 700 }}>{o.name}</div>
            <div style={{ ...font, fontSize: "12px", color: "#999", marginTop: "3px", lineHeight: 1.35 }}>{o.detail}</div>
          </div>
        </button>
      ))}
    </div>
  );
}

// The item list: sizes, Hide / Show, order and removal, under Visible and
// Hidden. noAdd: first-time setup shows it without the Add menu.
export function ItemsView({ items, tileMode, saved, sizes, clockSize, hiddenKeys, onSize, onHide, onChange, onAdd, noAdd }: {
  items: Item[]; tileMode: boolean; saved: boolean; sizes: Sizes; clockSize: number; hiddenKeys: string[]; noAdd?: boolean;
  onHide: (t: Item, hide: boolean) => void;
  onSize: (t: Item, v: TileSize | undefined) => void; onChange: (next: Item[]) => boolean; onAdd: (v: View) => void;
}) {
  const [adding, setAdding] = useState(false);
  const names = useItemNames(items);
  const sum = useMemo(() => summarize(items, sizes, clockSize, hiddenKeys), [items, sizes, clockSize, hiddenKeys]);
  const move = (i: number, by: -1 | 1) => { const next = moveInSection(items, sum, i, by); if (next) onChange(next); };
  const sec = sectionsOf(sum, items.length);
  // Hiding sends the item to the end of Hidden; showing, to the end of Visible.
  const hide = (i: number, h: boolean) => { const t = items[i]; if (onChange(reorderForHide(items, sum, i, h))) onHide(t, h); };
  const full = items.length >= MAX_ITEMS;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "8px", marginTop: "10px" }}>
      <div style={{ borderRadius: "14px", border: "1px solid #3a3a3f", padding: "12px", display: "flex", alignItems: "center", gap: "14px" }} data-testid="tile-counter">
        <MiniGrid layout={sum.layout} />
        <div>
          <div style={{ ...font, fontSize: "17px", fontWeight: 700 }} data-testid="text-tile-count">{sum.used} of {sum.total} tiles used</div>
          <div style={{ ...font, fontSize: "12px", color: "#999", marginTop: "2px" }} data-testid="text-tile-detail">{counterLine(sum)}</div>
        </div>
      </div>
      {!tileMode && <Note>This tablet uses the older row layout. These are the items it shows now; changing them here switches it to the tile layout.</Note>}
      {items.length < MIN_ITEMS && <Note>{noAdd ? `The display needs at least ${MIN_ITEMS} items. Go back to add more.` : `The display needs at least ${MIN_ITEMS} items. Add ${MIN_ITEMS - items.length} more to save.`}</Note>}
      {!saved && items.length >= MIN_ITEMS && !tileMode && <Note>Not saved to the tablet yet. Make a change to save.</Note>}
      {items.length > 0 && <SectionHeading kind="visible" empty={sec.visible.length === 0} />}
      {items.length > 0 && [...sec.visible, -1, ...sec.hidden].map((i) => {
        if (i < 0) return <SectionHeading key="hidden-heading" kind="hidden" empty={sec.hidden.length === 0} />;
        const t = items[i];
        const list = sum.hidden.has(i) ? sec.hidden : sec.visible;
        const first = list[0] === i, last = list[list.length - 1] === i;
        const d = describe(t, names);
        const isHidden = sum.hidden.has(i);
        return (
          <div key={itemKey(t)}>
            <div style={{ borderRadius: "14px", backgroundColor: "#1c1c1f", padding: "8px 4px 10px 12px" }} data-testid={`edit-item-${i}`} data-hidden={isHidden ? "1" : "0"}>
              <div style={{ display: "flex", alignItems: "center", gap: "10px", opacity: isHidden ? 0.7 : 1 }}>
                {d.badge}
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ ...font, fontSize: "15px", fontWeight: 700, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{d.title}</div>
                  <div style={{ ...font, fontSize: "12px", color: "#999" }} data-testid={`text-item-size-${i}`}>{d.sub}{placeText(sum, i)}</div>
                </div>
                <button aria-label="Move up" disabled={first} onClick={() => move(i, -1)} style={iconButton(first)}><ChevronUp className="w-5 h-5" /></button>
                <button aria-label="Move down" disabled={last} onClick={() => move(i, 1)} style={iconButton(last)}><ChevronDown className="w-5 h-5" /></button>
                <button aria-label="Remove" disabled={items.length <= MIN_ITEMS} onClick={() => onChange(items.filter((_, k) => k !== i))} style={iconButton(items.length <= MIN_ITEMS)} data-testid={`button-remove-item-${i}`}><X className="w-5 h-5" /></button>
              </div>
              <div style={{ marginTop: "8px", paddingRight: "8px", display: "flex", gap: "8px" }}>
                <div style={{ flex: 1, minWidth: 0 }}><SizeButtons value={sizes[itemKey(t)]} onChange={(v) => onSize(t, v)} testId={`size-${i}`} /></div>
                <HideButton hidden={sum.byChoice.has(i)} disabled={!tileMode || (!sum.byChoice.has(i) && sum.visibleChoices <= 1)} onChange={(h) => hide(i, h)} width={64} height={44} testId={`button-hide-${i}`} />
              </div>
            </div>
          </div>
        );
      })}
      {!noAdd && items.length <= MIN_ITEMS && items.length > 0 && <Hint>The display keeps at least {MIN_ITEMS} items, so add one before removing another.</Hint>}

      {noAdd ? null : !adding ? (
        <button disabled={full} onClick={() => setAdding(true)} style={{ ...primaryButton(full), marginTop: "8px", display: "flex", alignItems: "center", justifyContent: "center", gap: "8px" }} data-testid="button-add-item">
          <Plus className="w-5 h-5" /> {full ? `You have the most items a display can save (${MAX_ITEMS})` : "Add an item"}
        </button>
      ) : (
        <div style={{ marginTop: "8px" }}>
          <Label>What do you want to add?</Label>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px", marginTop: "10px" }}>
            {ADD_MODES.map((m) => (
              <button key={m.view} onClick={() => onAdd(m.view)} style={{ ...rowBox, justifyContent: "center", minHeight: "52px", cursor: "pointer", ...font, fontSize: "15px", fontWeight: 600, color: "#fff" }} data-testid={`button-${m.view.replace(":", "-")}`}>{m.label}</button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function FerryAdd({ onAdd }: { onAdd: (t: Item) => void }) {
  const [routeId, setRouteId] = useState<string | null>(null);
  const [stopId, setStopId] = useState<string | null>(null);
  const [direction, setDirection] = useState<"Inbound" | "Outbound">("Inbound");
  const line = routeId ? FERRY_LINE_MAP[routeId] : null;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "18px", marginTop: "14px" }}>
      <div>
        <Label>Ferry line</Label>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "8px", marginTop: "10px" }}>
          {FERRY_LINES.filter((l) => l.stops.length > 0).map((l) => (
            <Chip key={l.routeId} on={routeId === l.routeId} label={l.name} onClick={() => { setRouteId(l.routeId); setStopId(null); }} />
          ))}
        </div>
      </div>
      {line && (
        <div>
          <Label>Stop</Label>
          <div style={{ display: "flex", flexDirection: "column", gap: "8px", marginTop: "10px" }}>
            {line.stops.map((s) => (
              <button key={s.id} onClick={() => setStopId(s.id)} style={{ ...rowBox, cursor: "pointer", border: `2px solid ${stopId === s.id ? "#fff" : "transparent"}`, ...font, fontSize: "15px", fontWeight: 600, color: "#fff" }}>
                <span style={{ flex: 1, textAlign: "left" }}>{s.name}</span>
                {stopId === s.id && <Check className="w-5 h-5" />}
              </button>
            ))}
          </div>
        </div>
      )}
      {line && stopId && (
        <>
          <Choice label="Direction" value={direction} options={[["Inbound", "Inbound"], ["Outbound", "Outbound"]]} onChange={(v) => setDirection(v as "Inbound" | "Outbound")} />
          <Hint>Inbound is toward Manhattan (Wall St/Pier 11). Outbound is away from Manhattan.</Hint>
          <button style={primaryButton(false)} onClick={() => onAdd({ line: `FERRY-${line.routeId}`, stop: stopId, direction })} data-testid="button-add-ferry">Add to display</button>
        </>
      )}
    </div>
  );
}

function DrivingAdd({ places, onPlaces, onAdd }: { places: ExtraDrivingLocation[]; onPlaces: (next: ExtraDrivingLocation[]) => void; onAdd: (t: Item) => void }) {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const a = places.find((p) => p.id === from);
  const b = places.find((p) => p.id === to);
  const ready = !!a && !!b && a.id !== b.id;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "18px", marginTop: "14px" }}>
      <Hint>Shows the current drive time between two of your places.</Hint>
      {places.length >= 2 && (
        <>
          <PlaceSelect label="From" value={from} places={places} onChange={setFrom} testId="select-drive-from" />
          <PlaceSelect label="To" value={to} places={places} onChange={setTo} testId="select-drive-to" />
          <button disabled={!ready} style={primaryButton(!ready)} data-testid="button-add-drive"
            onClick={() => ready && onAdd({ line: "DRIVING", stop: JSON.stringify({ origin: a.address, destination: b.address, originName: a.name, destName: b.name }), direction: "driving" })}>Add to display</button>
        </>
      )}
      <div>
        <Label>Your places</Label>
        {places.length < 2 && <Hint>Add at least two places (for example Home and Work) to make a drive.</Hint>}
        <PlaceList places={places} onPlaces={onPlaces} />
      </div>
    </div>
  );
}

function PlaceSelect({ label, value, places, onChange, testId }: { label: string; value: string; places: ExtraDrivingLocation[]; onChange: (v: string) => void; testId?: string }) {
  return (
    <div>
      <Label>{label}</Label>
      <select value={value} onChange={(e) => onChange(e.target.value)} style={selectStyle} data-testid={testId}>
        <option value="">Choose a place…</option>
        {places.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
    </div>
  );
}

// Named addresses (Home, Work…) with add and remove.
function PlaceList({ places, onPlaces }: { places: ExtraDrivingLocation[]; onPlaces: (next: ExtraDrivingLocation[]) => void }) {
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const add = () => {
    if (!name.trim() || !address.trim()) return;
    onPlaces([...places, { id: `loc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, name: name.trim(), address: address.trim() }]);
    setName("");
    setAddress("");
  };
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "8px", marginTop: "10px" }}>
      {places.map((p) => (
        <div key={p.id} style={{ ...rowBox, padding: "8px 4px 8px 14px" }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ ...font, fontSize: "15px", fontWeight: 700 }}>{p.name}</div>
            <div style={{ ...font, fontSize: "12px", color: "#999", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{p.address}</div>
          </div>
          <button aria-label={`Remove ${p.name}`} onClick={() => onPlaces(places.filter((x) => x.id !== p.id))} style={iconButton(false)}><X className="w-5 h-5" /></button>
        </div>
      ))}
      {places.length < 20 && (
        <div style={{ borderRadius: "14px", border: "1px solid #2d2d31", padding: "12px", display: "flex", flexDirection: "column", gap: "10px" }}>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="Name (Home, Work…)" style={inputStyle} data-testid="input-place-name" />
          <AddressField value={address} placeholder="Address" keepText onPick={(v) => setAddress(v)} geocode={false} testId="input-place-address" />
          <button disabled={!name.trim() || !address.trim()} onClick={add} style={primaryButton(!name.trim() || !address.trim())} data-testid="button-add-place">Add place</button>
        </div>
      )}
    </div>
  );
}

// Address box with suggestions. With geocode on, onPick also gets coordinates.
function AddressField({ label, hint, value, placeholder, onPick, geocode = true, keepText = false, testId = "input-edit-address" }: {
  label?: string; hint?: string; value: string; placeholder?: string; geocode?: boolean; keepText?: boolean; testId?: string;
  onPick: (address: string, coords: { lat: number; lon: number } | null) => void;
}) {
  const [text, setText] = useState(value);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const typed = useRef(false);
  useEffect(() => { if (!typed.current) setText(value); }, [value]);
  useEffect(() => {
    if (!typed.current || text.trim().length < 3) { setSuggestions([]); return; }
    const t = setTimeout(async () => {
      try {
        const j = await fetch(`/api/driving/autocomplete?input=${encodeURIComponent(text)}`).then((r) => r.json());
        const list = Array.isArray(j) ? j : (j?.predictions ?? []);
        setSuggestions(list.slice(0, 4).map((p: any) => (typeof p === "string" ? p : p?.description ?? p?.label ?? "")).filter(Boolean));
      } catch { setSuggestions([]); }
    }, 300);
    return () => clearTimeout(t);
  }, [text]);
  const choose = async (address: string) => {
    typed.current = false;
    setText(address);
    setSuggestions([]);
    let coords: { lat: number; lon: number } | null = null;
    if (geocode && address) {
      try { const j = await fetch(`/api/geocode?address=${encodeURIComponent(address)}`).then((r) => (r.ok ? r.json() : null)); if (j?.lat != null) coords = { lat: j.lat, lon: j.lon }; } catch {}
    }
    onPick(address, coords);
  };
  return (
    <div>
      {label && <Label>{label}</Label>}
      {hint && <Hint>{hint}</Hint>}
      <div style={{ display: "flex", alignItems: "center", gap: "10px", height: "50px", borderRadius: "12px", backgroundColor: "#1c1c1f", border: "2px solid #2d2d31", padding: "0 14px", marginTop: label ? "10px" : 0 }}>
        <Search className="w-4 h-4" style={{ color: "#888", flexShrink: 0 }} />
        <input value={text} placeholder={placeholder ?? "Start typing an address…"} autoComplete="off" data-testid={testId}
          onChange={(e) => { typed.current = true; setText(e.target.value); if (keepText) onPick(e.target.value, null); }}
          style={{ ...font, flex: 1, minWidth: 0, background: "transparent", border: "none", color: "#fff", fontSize: "15px", outline: "none" }} />
      </div>
      {suggestions.length > 0 && (
        <div style={{ marginTop: "8px", borderRadius: "12px", overflow: "hidden", border: "1px solid #2d2d31" }}>
          {suggestions.map((s, i) => (
            <button key={i} onClick={() => choose(s)} style={{ ...font, width: "100%", textAlign: "left", background: "#141416", border: "none", borderTop: i ? "1px solid #242427" : "none", color: "#ddd", padding: "13px 16px", fontSize: "14px", cursor: "pointer" }}>{s}</button>
          ))}
        </div>
      )}
    </div>
  );
}

// ---- small pieces ----
function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ ...font, height: "100dvh", overflowY: "auto", WebkitOverflowScrolling: "touch", backgroundColor: "#0b0b0b", color: "#fff", display: "flex", flexDirection: "column" }} data-testid="edit-shell">
      <div style={{ display: "flex", justifyContent: "center", paddingTop: "18px", flexShrink: 0 }}>
        <img src={moovmiiLogo} alt="moovmii" style={{ height: "20px", width: "auto" }} />
      </div>
      <div style={{ flex: "1 0 auto", display: "flex", flexDirection: "column", padding: "0 20px calc(22px + env(safe-area-inset-bottom))", width: "100%", maxWidth: "520px", margin: "0 auto", boxSizing: "border-box" }}>{children}</div>
    </div>
  );
}
function Center({ children }: { children: React.ReactNode }) {
  return <div style={{ ...font, flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", textAlign: "center", color: "#9a9a9a", fontSize: "15px" }}>{children}</div>;
}
const rowBox: React.CSSProperties = { minHeight: "56px", borderRadius: "14px", backgroundColor: "#1c1c1f", display: "flex", alignItems: "center", gap: "12px", padding: "0 16px", color: "#fff", border: "2px solid transparent", boxSizing: "border-box", width: "100%" };
const inputStyle: React.CSSProperties = { ...font, height: "50px", borderRadius: "12px", backgroundColor: "#1c1c1f", border: "2px solid #2d2d31", color: "#fff", padding: "0 14px", fontSize: "15px", outline: "none", width: "100%", boxSizing: "border-box" };
const selectStyle: React.CSSProperties = { ...inputStyle, marginTop: "10px", appearance: "auto" };
const primaryButton = (disabled: boolean): React.CSSProperties => ({ ...font, height: "50px", borderRadius: "12px", backgroundColor: disabled ? "#2d2d31" : "#fff", color: disabled ? "#777" : "#000", border: "none", cursor: disabled ? "default" : "pointer", fontSize: "16px", fontWeight: 700, width: "100%" });
const iconButton = (disabled: boolean): React.CSSProperties => ({ background: "none", border: "none", color: "#fff", opacity: disabled ? 0.25 : 1, padding: "10px 6px", cursor: disabled ? "default" : "pointer", flexShrink: 0 });

function NavRow({ label, detail, onClick, testId }: { label: string; detail: string; onClick: () => void; testId: string }) {
  return (
    <button onClick={onClick} style={{ ...rowBox, minHeight: "66px", cursor: "pointer", textAlign: "left" }} data-testid={testId}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ ...font, fontSize: "16px", fontWeight: 700 }}>{label}</div>
        <div style={{ ...font, fontSize: "13px", color: "#999", marginTop: "2px" }}>{detail}</div>
      </div>
      <ChevronRight className="w-5 h-5" style={{ color: "#777", flexShrink: 0 }} />
    </button>
  );
}
function Label({ children }: { children: React.ReactNode }) {
  return <div style={{ ...font, fontSize: "15px", fontWeight: 700, color: "#fff" }}>{children}</div>;
}
function Hint({ children }: { children: React.ReactNode }) {
  return <div style={{ ...font, fontSize: "13px", color: "#8a8a8a", marginTop: "4px", lineHeight: 1.4 }}>{children}</div>;
}
function Note({ children }: { children: React.ReactNode }) {
  return <div style={{ ...font, fontSize: "13px", color: "#cfcfcf", backgroundColor: "#19191b", border: "1px solid #2d2d31", borderRadius: "12px", padding: "12px 14px", lineHeight: 1.45 }}>{children}</div>;
}
function Tag({ color, children }: { color: string; children: React.ReactNode }) {
  return <span style={{ ...font, fontSize: "11px", fontWeight: 700, borderRadius: "6px", padding: "4px 7px", backgroundColor: color, color: "#fff", flexShrink: 0, whiteSpace: "nowrap" }}>{children}</span>;
}
function Chip({ on, label, onClick, testId }: { on: boolean; label: string; onClick: () => void; testId?: string }) {
  return <button onClick={onClick} data-testid={testId} style={{ ...font, height: "42px", padding: "0 16px", borderRadius: "10px", backgroundColor: on ? "#fff" : "#1c1c1f", color: on ? "#000" : "#ccc", border: `2px solid ${on ? "#fff" : "#2d2d31"}`, cursor: "pointer", fontSize: "14px", fontWeight: 600 }}>{label}</button>;
}
function Choice({ label, value, options, onChange, testId }: { label: string; value: string; options: [string, string][]; onChange: (v: string) => void; testId?: string }) {
  return (
    <div data-testid={testId}>
      <Label>{label}</Label>
      <div style={{ display: "flex", gap: "8px", marginTop: "10px" }}>
        {options.map(([v, text]) => (
          <button key={v} onClick={() => v !== value && onChange(v)} data-testid={testId ? `${testId}-${v}` : undefined}
            style={{ ...font, flex: 1, height: "46px", borderRadius: "10px", backgroundColor: v === value ? "#fff" : "#1c1c1f", color: v === value ? "#000" : "#ccc", border: `2px solid ${v === value ? "#fff" : "#2d2d31"}`, cursor: "pointer", fontSize: "15px", fontWeight: 600 }}>{text}</button>
        ))}
      </div>
    </div>
  );
}
function Toggle({ label, hint, on, onChange, testId }: { label: string; hint?: string; on: boolean; onChange: (v: boolean) => void; testId?: string }) {
  return (
    <button onClick={() => onChange(!on)} role="switch" aria-checked={on} data-testid={testId} style={{ background: "none", border: "none", padding: 0, display: "flex", alignItems: "center", gap: "14px", cursor: "pointer", textAlign: "left", color: "#fff", width: "100%" }}>
      <div style={{ flex: 1 }}>
        <Label>{label}</Label>
        {hint && <Hint>{hint}</Hint>}
      </div>
      <span style={{ width: "52px", height: "30px", borderRadius: "15px", backgroundColor: on ? "#fff" : "#555", position: "relative", flexShrink: 0, transition: "background-color 0.15s" }}>
        <span style={{ position: "absolute", top: "3px", left: on ? "25px" : "3px", width: "24px", height: "24px", borderRadius: "50%", backgroundColor: on ? "#000" : "#fff", transition: "left 0.15s" }} />
      </span>
    </button>
  );
}
// Slider that shows the value live and saves shortly after the finger stops.
function Slider({ label, value, min, onCommit, testId }: { label: string; value: number; min: number; onCommit: (v: number) => void; testId?: string }) {
  const [local, setLocal] = useState(value);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const dragging = useRef(false);
  useEffect(() => { if (!dragging.current) setLocal(value); }, [value]);
  const change = (v: number) => {
    dragging.current = true;
    setLocal(v);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { dragging.current = false; onCommit(v); }, 250);
  };
  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between" }}>
        <Label>{label}</Label>
        <span style={{ ...font, fontSize: "14px", fontWeight: 600, color: "#999" }}>{Math.round(local * 100)}%</span>
      </div>
      <input type="range" min={min} max={1} step={0.01} value={local} onChange={(e) => change(Number(e.target.value))} data-testid={testId}
        style={{ width: "100%", height: "36px", accentColor: "#fff", marginTop: "6px" }} />
    </div>
  );
}
function TimeSelect({ label, value, onChange, testId }: { label: string; value: string; onChange: (v: string) => void; testId?: string }) {
  return (
    <div style={{ flex: 1, minWidth: 0 }}>
      <Label>{label}</Label>
      <select value={value} onChange={(e) => onChange(e.target.value)} style={selectStyle} data-testid={testId}>
        {(TIME_OPTIONS.includes(value) ? TIME_OPTIONS : [value, ...TIME_OPTIONS]).map((t) => <option key={t} value={t}>{formatTime12(t)}</option>)}
      </select>
    </div>
  );
}
// Text box that saves when the user leaves it or presses Enter.
function TextField({ label, hint, value, placeholder, onCommit, testId }: { label: string; hint?: string; value: string; placeholder?: string; onCommit: (v: string) => void; testId?: string }) {
  const [text, setText] = useState(value);
  useEffect(() => { setText(value); }, [value]);
  const commit = () => { if (text.trim() !== value) onCommit(text.trim()); };
  return (
    <div>
      <Label>{label}</Label>
      {hint && <Hint>{hint}</Hint>}
      <input value={text} maxLength={60} placeholder={placeholder} onChange={(e) => setText(e.target.value)} onBlur={commit}
        onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} style={{ ...inputStyle, marginTop: "10px" }} data-testid={testId} />
    </div>
  );
}
