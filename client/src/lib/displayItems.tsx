// Shared pieces for the "What's on the display" lists (phone editor and the
// tablet's own settings): how an item is named and badged, the size buttons,
// the tile counter and the clock size options.
import { LirrBadge } from "@/components/tiles/parts";
import { useEffect, useRef, useState } from "react";
import { LINE_ICONS } from "@/lib/lineIcons";
import { pathDirLabel } from "@/lib/pathSuggest";
import { FERRY_LINE_MAP } from "@/lib/ferryConfig";
import { ferryIconFor } from "@/lib/railAdapters";
import { NJT_LINES } from "@/lib/njtStations";
import { pathRouteShort, pathRouteColors, lineToColor } from "@shared/stopMetadata";
import { layoutTiles, GRID_COLS, GRID_ROWS, type ClockSize, type TileLayout, type TileSize } from "@shared/tileLayout";
import citibikeLogo from "@assets/tiles/citibike-logo.png";
import carIcon from "@assets/tiles/car.png";
import shieldNarrow from "@assets/interstate-shield.png";
import shieldWide from "@assets/interstate-shield-wide.png";

const font = { fontFamily: "Helvetica, Arial, sans-serif" };
export type Item = { line: string; stop: string; direction: string };
export type ItemNames = { bus: Record<string, { stop: string; to: string }>; interstate: Record<string, string | null> };
export const itemKey = (t: Item) => `${t.line}|${t.stop}|${t.direction}`;
export const parseJson = (s: string): any => { try { return JSON.parse(s); } catch { return null; } };
export const isBusLine = (line: string) => line.startsWith("MTA NYCT_") || line.startsWith("MTABC_") || line.startsWith("BUS-");
const titleCase = (t: string) => t.toLowerCase().replace(/(^|[\s/(-])([a-z])/g, (_, a, b) => a + b.toUpperCase());

// Bus items store only ids and driving items only addresses: look up each bus
// stop's name and each drive's highway once, for display.
export function useItemNames(items: Item[]): ItemNames {
  const [names, setNames] = useState<ItemNames>({ bus: {}, interstate: {} });
  const asked = useRef(new Set<string>());
  useEffect(() => {
    for (const t of items) {
      const k = itemKey(t);
      if (asked.current.has(k)) continue;
      if (isBusLine(t.line)) {
        asked.current.add(k);
        fetch(`/api/bus/arrivals?stopId=${encodeURIComponent(t.stop)}&routeId=${encodeURIComponent(t.line)}`)
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => { if (d) setNames((n) => ({ ...n, bus: { ...n.bus, [k]: { stop: d.stopName || "", to: d.arrivals?.[0]?.destinationName || "" } } })); })
          .catch(() => {});
      } else if (t.line === "DRIVING") {
        const v = parseJson(t.stop) ?? {};
        if (!v.origin || !v.destination) continue;
        asked.current.add(k);
        fetch(`/api/driving/route?origin=${encodeURIComponent(v.origin)}&destination=${encodeURIComponent(v.destination)}`)
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => { if (d) setNames((n) => ({ ...n, interstate: { ...n.interstate, [k]: d.isInterstate ? String(d.interstateNumber) : null } })); })
          .catch(() => {});
      }
    }
  }, [items]);
  return names;
}

// The mark shown at the start of a row: the same one the display tile uses.
function Badge({ t, names, d }: { t: Item; names: ItemNames; d: number }) {
  const slot = (inner: React.ReactNode) => <div style={{ width: d * 1.45, height: d, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>{inner}</div>;
  const box = (text: string, color: string) => slot(
    <div style={{ ...font, width: d * 1.4, height: d * 0.82, borderRadius: 5, backgroundColor: color, color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 700, whiteSpace: "nowrap", fontSize: Math.min(d * 0.45, (d * 1.4 * 0.72) / (Math.max(2, text.length) * 0.62)) }}>{text}</div>,
  );
  if (t.line === "CITIBIKE") return slot(<img src={citibikeLogo} alt="Citi Bike" style={{ width: d * 1.45, height: "auto" }} />);
  if (t.line === "DRIVING") {
    const n = names.interstate[itemKey(t)];
    if (!n) return slot(<img src={carIcon} alt="Driving" style={{ width: d * 1.2, height: d * 0.72, objectFit: "cover" }} />);
    return slot(
      <div style={{ position: "relative", width: d * 1.12, height: d * 1.12 }}>
        <img src={n.length >= 3 ? shieldWide : shieldNarrow} alt={`Interstate ${n}`} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "contain" }} />
        <span style={{ ...font, position: "absolute", left: 0, right: 0, top: d * 0.4, textAlign: "center", fontWeight: 700, fontSize: d * (n.length >= 3 ? 0.37 : 0.46), lineHeight: 1.15, color: "#fff" }}>{n}</span>
      </div>,
    );
  }
  if (t.line.startsWith("FERRY-")) return slot(<img src={ferryIconFor(t.line)} alt="NYC Ferry" style={{ width: d * 1.08, height: d * 1.08 }} />);
  if (t.line.startsWith("NJB-")) return box(t.line.replace("NJB-", ""), "#1A2B57");
  if (t.line.startsWith("LIRR-")) return slot(<LirrBadge line={t.line} size={d * 1.08} />);
  if (RAIL_BADGE.test(t.line)) {
    // Metro-North and NJ Transit have real line icons; fall back to initials.
    if (LINE_ICONS[t.line]) return slot(<img src={LINE_ICONS[t.line]} alt={t.line} style={{ width: d * 1.08, height: d * 1.08, objectFit: "contain" }} />);
    const [sys, color] = railMark(t.line);
    return box(sys, color);
  }
  if (t.line.startsWith("PATH-")) return box(pathRouteShort[t.line] || "PATH", pathRouteColors[t.line] || "#8a8a8a");
  if (isBusLine(t.line)) return box((t.line.split("_")[1] || t.line.replace("BUS-", "")).replace(/-?SBS|\+/g, ""), /SBS|\+/.test(t.line) ? "#00ADEF" : "#0039A6");
  const icon = LINE_ICONS[t.line];
  return icon ? slot(<img src={icon} alt={t.line} style={{ width: d, height: d }} />) : box(t.line.replace(/^[A-Z]+-/, "").slice(0, 6), "#555");
}

// Commuter rail: the system's initials on the line's color.
const RAIL_BADGE = /^(LIRR-|MNR-|NJT-)/;
const RAIL_NAMES: Record<string, string[]> = {
  LIRR: ["Babylon", "Hempstead", "Oyster Bay", "Ronkonkoma", "Montauk", "Long Beach", "Far Rockaway", "West Hempstead", "Port Washington", "Port Jefferson"],
  MNR: ["Hudson", "Harlem", "New Haven", "New Canaan", "Danbury", "Waterbury"],
};
export const railMark = (line: string): [string, string] => {
  const sys = line.split("-")[0];
  const njt = NJT_LINES.find((l) => l.id === line);
  return [sys, njt?.color ?? (lineToColor[line] || "#555").slice(0, 7)];
};
export const railLineName = (line: string) => {
  const [sys, n] = line.split("-");
  return NJT_LINES.find((l) => l.id === line)?.name ?? (RAIL_NAMES[sys]?.[Number(n) - 1] ? `${RAIL_NAMES[sys][Number(n) - 1]} ${sys === "LIRR" ? "Branch" : "Line"}` : sys);
};
const railDir = (line: string, dir: string) =>
  line === "SIR" ? (dir === "Uptown" ? "To St George" : "To Tottenville")
    : line.startsWith("MNR-") ? (dir === "Downtown" ? "To Grand Central" : "From Grand Central")
    : line === "NJT-AC" ? (dir === "Uptown" ? "To Philadelphia" : "To Atlantic City")
    : dir === "Uptown" ? "To New York" : "From New York";

export function describe(t: Item, names: ItemNames, badgeSize = 28): { badge: React.ReactNode; title: string; sub: string; growable: boolean } {
  const badge = <Badge t={t} names={names} d={badgeSize} />;
  if (t.line === "CITIBIKE") return { badge, title: (parseJson(t.stop) ?? {}).name ?? "Citi Bike dock", sub: "Citi Bike", growable: false };
  if (t.line === "DRIVING") {
    const v = parseJson(t.stop) ?? {};
    return { badge, title: `${v.originName || v.origin || "?"} to ${v.destName || v.destination || "?"}`, sub: "Driving", growable: false };
  }
  if (t.line.startsWith("FERRY-")) {
    const line = FERRY_LINE_MAP[t.line.replace("FERRY-", "")];
    return { badge, title: line?.stops.find((s) => s.id === t.stop)?.name ?? t.stop, sub: `${line?.name ?? "NYC"} ferry · ${t.direction === "Inbound" ? "To Wall St/Pier 11" : "Away from Wall St"}`, growable: true };
  }
  if (t.line.startsWith("NJB-")) return { badge, title: titleCase(t.direction || "Bus stop"), sub: "NJ Transit bus", growable: true };
  if (RAIL_BADGE.test(t.line) || t.line === "SIR") return { badge, title: t.stop, sub: `${t.line === "SIR" ? "Staten Island Railway" : railLineName(t.line)} · ${railDir(t.line, t.direction)}`, growable: true };
  if (t.line.startsWith("PATH-")) return { badge, title: t.stop, sub: `PATH · ${pathDirLabel(t.direction as "Uptown" | "Downtown")}`, growable: true };
  if (isBusLine(t.line)) {
    const n = names.bus[itemKey(t)];
    return { badge, title: n?.stop ? titleCase(n.stop) : "Bus stop", sub: n?.to ? `To ${titleCase(n.to).replace(/Select Bus /i, "").replace(/ Via /g, " via ")}` : "Bus", growable: true };
  }
  const inOut = ["7", "L", "J", "Z"].includes(t.line);
  const dir = inOut ? (t.direction === "Uptown" ? "Outbound" : t.direction === "Downtown" ? "Inbound" : t.direction) : t.direction;
  return { badge, title: t.stop, sub: dir, growable: true };
}

// Where everything lands for a list of items, their pinned sizes and the clock choice.
export type Sizes = Record<string, TileSize>;
// `chosen` lists the keys of items the user hid on purpose.
export function summarize(items: Item[], sizes: Sizes, clockSize: number, chosen: string[] = []) {
  const off = new Set(chosen);
  const layout: TileLayout = layoutTiles(
    items.map((t, i) => ({ id: String(i), growable: describeGrowable(t), size: sizes[itemKey(t)], hidden: off.has(itemKey(t)) })),
    clockSize ? { clockSize: clockSize as ClockSize } : {},
  );
  const span = new Map(layout.tiles.map((x) => [Number(x.id), x.span]));
  const hidden = new Set(layout.overflow.map(Number));
  const itemTiles = layout.tiles.reduce((n, t) => n + t.span, 0);
  const clockMin = clockSize || 1;
  // byChoice: hidden with the Hide button (the others in `hidden` did not fit).
  const byChoice = new Set(items.map((t, i) => (off.has(itemKey(t)) ? i : -1)).filter((i) => i >= 0));
  // Hidden items are listed under one heading only when they are the end of the list.
  const firstHidden = items.findIndex((_, i) => hidden.has(i));
  const hiddenAtEnd = firstHidden >= 0 && items.every((_, i) => i < firstHidden || hidden.has(i));
  return { layout, span, hidden, byChoice, firstHidden: hiddenAtEnd ? firstHidden : -1, shown: items.length - hidden.size, visibleChoices: items.length - byChoice.size, itemTiles, clockMin, used: Math.min(GRID_ROWS * GRID_COLS, itemTiles + clockMin), total: GRID_ROWS * GRID_COLS };
}
const describeGrowable = (t: Item) => t.line !== "CITIBIKE" && t.line !== "DRIVING";
export const counterLine = (s: ReturnType<typeof summarize>) =>
  `Items ${s.itemTiles} · Clock ${s.clockMin}${s.hidden.size ? ` · ${s.hidden.size} hidden` : s.used < s.total ? " · clock fills the rest" : ""}`;

// Small picture of the 4x3 screen: white = items, blue = clock, outline = empty.
export function MiniGrid({ layout, scale = 1, clockOnly }: { layout: TileLayout; scale?: number; clockOnly?: boolean }) {
  const cells: string[] = Array(GRID_ROWS * GRID_COLS).fill("-");
  if (!clockOnly) for (const t of layout.tiles) for (let c = 0; c < t.span; c++) cells[t.row * GRID_COLS + t.col + c] = "x";
  const k = layout.clock;
  for (let r = 0; r < k.rowSpan; r++) for (let c = 0; c < k.colSpan; c++) cells[(k.row + r) * GRID_COLS + k.col + c] = "c";
  return (
    <div style={{ display: "grid", gridTemplateColumns: `repeat(${GRID_COLS}, ${30 * scale}px)`, gap: 3 * scale, flexShrink: 0 }} aria-hidden="true">
      {cells.map((c, i) => (
        <div key={i} style={{ height: 11 * scale, borderRadius: 3 * scale, boxSizing: "border-box", backgroundColor: c === "c" ? "#5b8def" : c === "x" ? "#fff" : "transparent", border: `1px solid ${c === "-" ? "#555" : "transparent"}` }} />
      ))}
    </div>
  );
}

// What a row says about its place on the screen.
export const placeText = (s: ReturnType<typeof summarize>, i: number) => {
  if (s.byChoice.has(i)) return " · hidden";
  if (s.hidden.has(i)) return " · hidden, no room";
  const span = s.span.get(i);
  return span ? ` · ${span} tile${span > 1 ? "s" : ""}` : "";
};

// Hide / Show for one item. The last item left on screen cannot be hidden.
export function HideButton({ hidden, disabled, onChange, width = 56, height = 46, testId }: { hidden: boolean; disabled?: boolean; onChange: (hide: boolean) => void; width?: number; height?: number; testId: string }) {
  return (
    <button onClick={() => onChange(!hidden)} disabled={disabled} aria-pressed={hidden} data-testid={testId}
      style={{ ...font, width, height, borderRadius: 8, flexShrink: 0, cursor: disabled ? "default" : "pointer", padding: 0, fontSize: 15, fontWeight: 700, opacity: disabled ? 0.3 : 1, backgroundColor: hidden ? "#fff" : "#111", color: hidden ? "#000" : "#bbb", border: `1px solid ${hidden ? "#fff" : "#3a3a3f"}` }}>
      {hidden ? "Show" : "Hide"}
    </button>
  );
}

// Auto Size / 1 Tile / 2 Tiles / 3 Tiles.
const SIZE_OPTIONS: [TileSize | 0, string, string][] = [[0, "Auto", "Size"], [1, "1", "Tile"], [2, "2", "Tiles"], [3, "3", "Tiles"]];
export function SizeButtons({ value, onChange, width, height = 44, testId }: { value: TileSize | undefined; onChange: (v: TileSize | undefined) => void; width?: number; height?: number; testId: string }) {
  return (
    <div style={{ display: "flex", gap: 4, flexShrink: 0 }} data-testid={testId}>
      {SIZE_OPTIONS.map(([v, a, b]) => {
        const on = (value ?? 0) === v;
        return (
          <button key={v} onClick={() => onChange(v === 0 ? undefined : v)} aria-pressed={on} aria-label={`${a} ${b}`} data-testid={`${testId}-${v}`}
            style={{ ...font, flex: width ? undefined : 1, width, height, borderRadius: 8, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", lineHeight: 1.1, cursor: "pointer", padding: 0, backgroundColor: on ? "#fff" : "#111", color: on ? "#000" : "#bbb", border: `1px solid ${on ? "#fff" : "#3a3a3f"}` }}>
            <span style={{ fontSize: 16, fontWeight: 700 }}>{a}</span>
            <span style={{ fontSize: 11 }}>{b}</span>
          </button>
        );
      })}
    </div>
  );
}

export const CLOCK_OPTIONS: { size: 0 | ClockSize; name: string; detail: string }[] = [
  { size: 0, name: "Automatic", detail: "As large as the space your items leave" },
  { size: 6, name: "Large", detail: "6 tiles · leaves 6 for transportation" },
  { size: 3, name: "Wide", detail: "3 tiles · leaves 9 for transportation" },
  { size: 2, name: "Medium", detail: "2 tiles · leaves 10 for transportation" },
  { size: 1, name: "Small", detail: "1 tile · leaves 11 for transportation" },
];
export const clockName = (size: number) => CLOCK_OPTIONS.find((o) => o.size === size)?.name ?? "Automatic";
// The clock alone at a given minimum size, for the option pictures.
export const clockOnlyLayout = (size: 0 | ClockSize): TileLayout => {
  const s = size || 6;
  const clock = s === 6 ? { row: 2, col: 0, colSpan: 3, rowSpan: 2 } : s === 3 ? { row: 3, col: 0, colSpan: 3, rowSpan: 1 } : { row: 3, col: 3 - s, colSpan: s, rowSpan: 1 };
  return { tiles: [], blanks: [], overflow: [], clock: { ...clock, size: s } };
};

// ---- Visible / Hidden sections ----
// The list is shown in two parts: what is on screen, then what is not (hidden
// on purpose, or no room). Both keep the user's order.
export function sectionsOf(sum: ReturnType<typeof summarize>, count: number) {
  const visible: number[] = [], hidden: number[] = [];
  for (let i = 0; i < count; i++) (sum.hidden.has(i) ? hidden : visible).push(i);
  return { visible, hidden };
}
// Move an item one place within its own section.
export function moveInSection<T>(items: T[], sum: ReturnType<typeof summarize>, i: number, by: -1 | 1): T[] | null {
  const { visible, hidden } = sectionsOf(sum, items.length);
  const sec = sum.hidden.has(i) ? hidden : visible;
  const j = sec[sec.indexOf(i) + by];
  if (j === undefined) return null;
  const next = [...items];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}
// Where an item goes when it is hidden (end of the list, so last under Hidden)
// or shown again (just after the last item that is on screen).
export function reorderForHide<T>(items: T[], sum: ReturnType<typeof summarize>, i: number, hide: boolean): T[] {
  const next = items.filter((_, k) => k !== i);
  if (hide) return [...next, items[i]];
  let at = 0;
  items.forEach((_, k) => { if (k !== i && !sum.hidden.has(k)) at = next.indexOf(items[k]) + 1; });
  next.splice(at, 0, items[i]);
  return next;
}
const SECTION_TEXT = {
  visible: ["Visible", "These transportation items are always visible on your display"],
  hidden: ["Hidden", "These transportation items are hidden, and can be temporarily displayed by swiping on any on-screen item"],
} as const;
export function SectionHeading({ kind, empty }: { kind: "visible" | "hidden"; empty?: boolean }) {
  return (
    <div style={{ ...font, margin: kind === "hidden" ? "10px 2px 2px" : "4px 2px 2px", flexShrink: 0 }} data-testid={`section-${kind}`}>
      <div style={{ fontSize: 13, fontWeight: 700, letterSpacing: 1, textTransform: "uppercase", color: "#fff" }}>{SECTION_TEXT[kind][0]}</div>
      <div style={{ fontSize: 12.5, color: "#a8a8a8", lineHeight: 1.35, marginTop: 2 }}>{SECTION_TEXT[kind][1]}</div>
      {empty && <div style={{ fontSize: 13, color: "#777", marginTop: 8 }} data-testid={`section-${kind}-empty`}>{kind === "hidden" ? "Nothing hidden" : "Nothing visible"}</div>}
    </div>
  );
}
