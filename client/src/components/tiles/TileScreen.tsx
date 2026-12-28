// The 800x480 tile display: places items with the shared layout and draws clock
// + weather in whatever space it leaves. Items that do not fit are hidden; a
// swipe on any tile swaps in the next hidden item at that tile's size, and the
// screen returns to the saved layout after a minute without swipes.
import { useEffect, useMemo, useRef, useState } from "react";
import { layoutTiles, type ClockSize, type TileSize } from "@shared/tileLayout";
import { COL_X, ROW_Y, LABEL_Y, font, spanWidth } from "./parts";
import { TrainTile, CitibikeTile, DrivingTile, type TrainData, type CitibikeData, type DrivingData } from "./TransitTiles";
import { useHoldToReset } from "@/lib/holdReset";
import ClockWeatherBlock, { type TileWeather } from "./ClockWeatherBlock";
import AlertPanel from "./AlertPanel";

export type TileScreenItem = { id: string; label: string; size?: TileSize; hidden?: boolean } & (
  | { kind: "train"; data: TrainData }
  | { kind: "citibike"; data: CitibikeData }
  | { kind: "driving"; data: DrivingData }
);

const SNAP_BACK_MS = 60 * 1000;
const SWIPE_PX = 28;
const HINT_KEY = "moovmii_swipe_hint_shown";

export default function TileScreen({ items, weather, clock24 = false, clockSize, alertsFor }: {
  items: TileScreenItem[]; weather: TileWeather; clock24?: boolean; clockSize?: ClockSize;
  // Alert text for a line; a badge with the alert mark opens it when tapped.
  alertsFor?: (line: string) => string[];
}) {
  const layoutKey = items.map((i) => `${i.id}:${i.kind}:${i.size ?? 0}:${i.hidden ? 1 : 0}`).join(",") + `|${clockSize ?? 0}`;
  const layout = useMemo(
    () => layoutTiles(items.map((i) => ({ id: i.id, growable: i.kind === "train", size: i.size, hidden: i.hidden })), clockSize ? { clockSize } : {}),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [layoutKey],
  );
  const byId = new Map(items.map((i) => [i.id, i]));
  const hidden = layout.overflow;
  const { clock } = layout;
  const holdReset = useHoldToReset(); // hold the clock 5 s: back to the default screen size

  // Per tile: 0 = its own item, n = the nth hidden item.
  const [swaps, setSwaps] = useState<Record<string, number>>({});
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => { setSwaps({}); }, [layoutKey]);
  useEffect(() => () => clearTimeout(timer.current), []);
  const swipe = (slot: string, by: 1 | -1) => {
    if (!hidden.length) return;
    const n = hidden.length + 1;
    setSwaps((s) => ({ ...s, [slot]: ((s[slot] ?? 0) + by + n) % n }));
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setSwaps({}), SNAP_BACK_MS);
    setHint(false);
  };
  const start = useRef<{ slot: string; x: number; y: number; alert?: { line: string; bus: boolean } } | null>(null);
  const end = (x: number, y: number) => {
    const s = start.current;
    start.current = null;
    if (!s) return;
    const dx = x - s.x;
    if (Math.abs(dx) >= SWIPE_PX && Math.abs(dx) > Math.abs(y - s.y)) { swiped.current = Date.now(); swipe(s.slot, dx < 0 ? 1 : -1); }
    // A press that began on an alert badge and barely moved is a tap on it.
    // Handled here as well as by the badge's own click, since some touch
    // panels do not deliver the click.
    else if (s.alert && Math.abs(dx) < 14 && Math.abs(y - s.y) < 14) openAlert(s.alert.line, s.alert.bus);
  };

  // Service alerts panel. A swipe that ends on a badge is not a tap.
  const swiped = useRef(0);
  const [alertFor, setAlertFor] = useState<{ line: string; bus: boolean } | null>(null);
  const alertLines = alertFor && alertsFor ? alertsFor(alertFor.line) : [];
  const openAlert = (line: string, bus: boolean) => {
    if (Date.now() - swiped.current < 400 || !alertsFor?.(line).length) return;
    setAlertFor({ line, bus });
  };

  // One-time note that hidden items exist.
  const [hint, setHint] = useState(false);
  useEffect(() => {
    if (!hidden.length || localStorage.getItem(HINT_KEY)) return;
    localStorage.setItem(HINT_KEY, "1");
    setHint(true);
    const t = setTimeout(() => setHint(false), 15000);
    return () => clearTimeout(t);
  }, [hidden.length]);

  return (
    <div style={{ position: "relative", width: 800, height: 480, backgroundColor: "#000", overflow: "hidden" }}>
      <style>{"@keyframes moovmiiTileIn{from{opacity:0;transform:translateX(var(--from))}to{opacity:1;transform:none}}"}</style>
      {layout.tiles.map((t) => {
        const n = swaps[t.id] ?? 0;
        const item = byId.get(n ? hidden[n - 1] : t.id) ?? byId.get(t.id)!;
        return (
          <div
            key={t.id}
            data-testid={`tile-${t.id}`}
            data-showing={item.id}
            style={{ position: "absolute", left: COL_X[t.col], top: LABEL_Y[t.row], width: spanWidth(t.span), height: ROW_Y[t.row] - LABEL_Y[t.row] + 78, touchAction: "none" }}
            onPointerDown={(e) => {
              const line = (e.target as HTMLElement).closest?.("[data-alert-line]")?.getAttribute("data-alert-line");
              start.current = { slot: t.id, x: e.clientX, y: e.clientY, alert: line && item.kind === "train" ? { line, bus: !!item.data.isBus } : undefined };
            }}
            onPointerUp={(e) => end(e.clientX, e.clientY)}
            onPointerCancel={() => { start.current = null; }}
          >
            <div key={item.id} style={{ animation: n || swaps[t.id] !== undefined ? "moovmiiTileIn 0.22s ease-out" : undefined, ["--from" as any]: "24px" }}>
              <div style={{ position: "absolute", left: 9, top: 0, width: spanWidth(t.span) - 9, fontFamily: font, fontSize: 14, fontWeight: 700, color: "#fff", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", lineHeight: "16px" }}>
                {item.label}
              </div>
              <div style={{ position: "absolute", left: 0, top: ROW_Y[t.row] - LABEL_Y[t.row] }}>
                {item.kind === "train" ? <TrainTile data={item.data} span={t.span} onAlert={alertsFor ? (line) => openAlert(line, !!item.data.isBus) : undefined} />
                  : item.kind === "citibike" ? <CitibikeTile data={item.data} span={t.span} />
                  : <DrivingTile data={item.data} span={t.span} clock24={clock24} />}
              </div>
            </div>
          </div>
        );
      })}
      <div {...holdReset} data-testid="clock-hold-area" style={{ position: "absolute", left: COL_X[clock.col], top: ROW_Y[clock.row], touchAction: "none", userSelect: "none", WebkitUserSelect: "none" }}>
        <ClockWeatherBlock size={clock.size} rows={clock.rowSpan} clock24={clock24} weather={weather} />
      </div>
      {alertFor && alertLines.length > 0 && <AlertPanel line={alertFor.line} bus={alertFor.bus} descriptions={alertLines} onClose={() => setAlertFor(null)} />}
      {hint && (
        <div data-testid="swipe-hint" style={{ position: "absolute", left: "50%", bottom: 26, transform: "translateX(-50%)", padding: "8px 18px", borderRadius: 18, backgroundColor: "rgba(255,255,255,0.94)", color: "#000", fontFamily: font, fontSize: 15, fontWeight: 700, whiteSpace: "nowrap", boxShadow: "0 4px 10px rgba(0,0,0,0.5)", pointerEvents: "none", zIndex: 5 }}>
          Swipe any tile sideways to see your other items
        </div>
      )}
    </div>
  );
}
