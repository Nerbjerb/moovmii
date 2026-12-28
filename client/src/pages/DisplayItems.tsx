// Tablet settings: resize, reorder and remove the tile display's items, and pick
// the clock size. Adding items happens on the phone (gear → On Your Phone).
import { useEffect, useMemo, useState } from "react";
import { useLocation } from "wouter";
import { ArrowLeft, ArrowUp, ArrowDown, X, Home } from "lucide-react";
import { getDeviceId } from "@/lib/deviceId";
import { getTiles } from "@/lib/localStorageDB";
import { TILE_SIZES_KEY, CLOCK_SIZE_KEY, HIDDEN_TILES_KEY, getTileSizes, getClockSize, getHiddenTiles, pushLocalConfig } from "@/lib/deviceConfigSync";
import { describe, useItemNames, summarize, counterLine, MiniGrid, SizeButtons, HideButton, placeText, CLOCK_OPTIONS, clockName, clockOnlyLayout, itemKey, type Item, type Sizes } from "@/lib/displayItems";
import type { TileSize } from "@shared/tileLayout";

const font = { fontFamily: "Helvetica, Arial, sans-serif" };
const MIN_ITEMS = 2;
const square: React.CSSProperties = { width: 46, height: 46, borderRadius: 8, border: "1px solid #3a3a3f", background: "none", color: "#ddd", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, cursor: "pointer", padding: 0 };

export default function DisplayItems() {
  const [, setLocation] = useLocation();
  const scaleMap: Record<string, number> = { "800x480": 1, "1024x600": 1.25, "1280x800": 1.6, "1920x1080": 2.25 };
  const [kioskScale] = useState(() => scaleMap[localStorage.getItem("kioskResolution") || "800x480"] || 1);
  const deviceId = getDeviceId();
  const [view, setView] = useState<"items" | "clock">("items");
  const [items, setItemsState] = useState<Item[]>(() => getTiles(deviceId).map((t) => ({ line: t.line, stop: t.stop, direction: t.direction })));
  const [sizes, setSizesState] = useState<Sizes>(getTileSizes);
  const [clockSize, setClockState] = useState<number>(getClockSize);
  const [hiddenKeys, setHiddenState] = useState<string[]>(getHiddenTiles);
  const names = useItemNames(items);
  const sum = useMemo(() => summarize(items, sizes, clockSize, hiddenKeys), [items, sizes, clockSize, hiddenKeys]);

  // Changes are written to the tablet at once; the server copy follows on leaving.
  useEffect(() => () => { pushLocalConfig(); }, []);
  const setItems = (next: Item[]) => {
    setItemsState(next);
    localStorage.setItem(`kiosk_tiles_${deviceId}`, JSON.stringify(next.map((t, i) => ({ id: `t${i}`, position: i, ...t }))));
    const kept: Sizes = {};
    for (const t of next) { const k = itemKey(t); if (sizes[k]) kept[k] = sizes[k]; }
    setSizes(kept);
    const keys = new Set(next.map(itemKey));
    setHidden(hiddenKeys.filter((k) => keys.has(k)));
  };
  const setHidden = (next: string[]) => { setHiddenState(next); localStorage.setItem(HIDDEN_TILES_KEY, JSON.stringify(next)); };
  const setHide = (t: Item, hide: boolean) => setHidden(hide ? [...hiddenKeys.filter((k) => k !== itemKey(t)), itemKey(t)] : hiddenKeys.filter((k) => k !== itemKey(t)));
  const setSizes = (next: Sizes) => { setSizesState(next); localStorage.setItem(TILE_SIZES_KEY, JSON.stringify(next)); };
  const setSize = (t: Item, v: TileSize | undefined) => {
    const next = { ...sizes };
    if (v) next[itemKey(t)] = v; else delete next[itemKey(t)];
    setSizes(next);
  };
  const setClock = (v: number) => { setClockState(v); localStorage.setItem(CLOCK_SIZE_KEY, String(v)); };
  const move = (i: number, by: -1 | 1) => {
    const j = i + by;
    if (j < 0 || j >= items.length) return;
    const next = [...items];
    [next[i], next[j]] = [next[j], next[i]];
    setItems(next);
  };
  const firstHidden = sum.firstHidden;

  return (
    <div className="min-h-screen bg-[#0b0b0b] flex flex-col items-center justify-center p-8 fullscreen-wrapper">
      <div className="relative fullscreen-container" style={{ transform: `scale(${kioskScale})`, transformOrigin: "center center" }}>
        <main className="bg-[#0b0b0b] flex flex-col relative" style={{ ...font, width: 800, height: 480, padding: "10px 18px 0", boxSizing: "border-box", color: "#fff", overflow: "hidden" }} data-testid="display-items">
          <div style={{ height: 50, display: "flex", alignItems: "center", gap: 12, flexShrink: 0 }}>
            <button style={square} aria-label="Back" onClick={() => (view === "clock" ? setView("items") : setLocation("/settings-menu?view=display"))} data-testid="button-items-back"><ArrowLeft className="w-6 h-6" /></button>
            <div style={{ fontSize: 22, fontWeight: 700, flex: 1 }}>{view === "items" ? "What's on the Display" : "Clock & Weather Size"}</div>
            {view === "items" && (
              <>
                <MiniGrid layout={sum.layout} scale={0.8} />
                <div style={{ textAlign: "right" }}>
                  <div style={{ fontSize: 16, fontWeight: 700 }} data-testid="text-tile-count">{sum.used} of {sum.total} tiles used</div>
                  <div style={{ fontSize: 11, color: "#999" }} data-testid="text-tile-detail">{counterLine(sum)}</div>
                </div>
              </>
            )}
            <button style={square} aria-label="Home" onClick={() => setLocation("/")} data-testid="button-items-home"><Home className="w-5 h-5" /></button>
          </div>

          {view === "items" && (
            <div className="show-scrollbar" style={{ flex: 1, minHeight: 0, overflowY: "auto", display: "flex", flexDirection: "column", gap: 6, padding: "6px 0 12px", touchAction: "pan-y" }} data-testid="items-scroll">
              <button onClick={() => setView("clock")} style={{ ...font, height: 52, borderRadius: 14, backgroundColor: "#1c1c1f", border: "none", color: "#fff", display: "flex", alignItems: "center", gap: 12, padding: "0 14px", flexShrink: 0, cursor: "pointer", textAlign: "left" }} data-testid="button-clock-size">
                <span style={{ fontSize: 17, fontWeight: 700, flex: 1 }}>Clock & Weather Size</span>
                <span style={{ fontSize: 14, color: "#999" }}>{clockName(clockSize)} ›</span>
              </button>
              {items.length === 0 && <div style={{ fontSize: 15, color: "#9a9a9a", padding: "20px 4px", lineHeight: 1.5 }}>This tablet has no tile items yet. Tap the gear on the main screen and choose On Your Phone to add some.</div>}
              {items.map((t, i) => {
                const d = describe(t, names, 32);
                const isHidden = sum.hidden.has(i);
                return (
                  <div key={itemKey(t)} style={{ flexShrink: 0 }}>
                    {i === firstHidden && <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: 1, textTransform: "uppercase", color: "#a8a8a8", margin: "4px 0 6px" }} data-testid="hidden-divider">Hidden · swipe a tile on the main screen to see these</div>}
                    <div style={{ height: 60, borderRadius: 14, backgroundColor: "#1c1c1f", display: "flex", alignItems: "center", gap: 8, padding: "0 8px 0 10px" }} data-testid={`display-item-${i}`}>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, flex: 1, minWidth: 0, opacity: isHidden ? 0.7 : 1 }}>
                        {d.badge}
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontSize: 17, fontWeight: 700, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{d.title}</div>
                          <div style={{ fontSize: 12, color: "#999", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }} data-testid={`text-item-size-${i}`}>{d.sub}{placeText(sum, i)}</div>
                        </div>
                      </div>
                      <SizeButtons value={sizes[itemKey(t)]} onChange={(v) => setSize(t, v)} width={54} height={46} testId={`size-${i}`} />
                      <HideButton hidden={sum.byChoice.has(i)} disabled={!sum.byChoice.has(i) && sum.visibleChoices <= 1} onChange={(h) => setHide(t, h)} testId={`button-hide-${i}`} />
                      <div style={{ width: 4 }} />
                      <button style={{ ...square, opacity: i === 0 ? 0.3 : 1 }} disabled={i === 0} aria-label="Move up" onClick={() => move(i, -1)} data-testid={`button-up-${i}`}><ArrowUp className="w-5 h-5" /></button>
                      <button style={{ ...square, opacity: i === items.length - 1 ? 0.3 : 1 }} disabled={i === items.length - 1} aria-label="Move down" onClick={() => move(i, 1)} data-testid={`button-down-${i}`}><ArrowDown className="w-5 h-5" /></button>
                      <button style={{ ...square, opacity: items.length <= MIN_ITEMS ? 0.3 : 1 }} disabled={items.length <= MIN_ITEMS} aria-label="Remove" onClick={() => setItems(items.filter((_, k) => k !== i))} data-testid={`button-remove-${i}`}><X className="w-5 h-5" /></button>
                    </div>
                  </div>
                );
              })}
              {items.length > 0 && <div style={{ fontSize: 13, color: "#777", padding: "6px 4px 0", flexShrink: 0 }}>To add something new, tap the gear on the main screen and choose On Your Phone.</div>}
            </div>
          )}

          {view === "clock" && (
            <>
              <div style={{ fontSize: 14, color: "#9a9a9a", margin: "8px 0 12px" }}>Blue is the clock and weather. If your transportation does not fill the rest, the clock grows to use the space.</div>
              <div style={{ display: "flex", gap: 8 }}>
                {CLOCK_OPTIONS.map((o) => (
                  <button key={o.size} onClick={() => setClock(o.size)} aria-pressed={clockSize === o.size} data-testid={`clock-size-${o.size}`}
                    style={{ ...font, flex: 1, borderRadius: 14, backgroundColor: "#1c1c1f", border: `2px solid ${clockSize === o.size ? "#fff" : "transparent"}`, color: "#fff", padding: "14px 6px", display: "flex", flexDirection: "column", alignItems: "center", gap: 10, textAlign: "center", cursor: "pointer", minWidth: 0 }}>
                    <div style={{ backgroundColor: "#000", borderRadius: 8, padding: 8 }}>
                      {o.size === 0 ? <div style={{ width: 96, height: 39, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12, color: "#9a9a9a" }}>Fits itself</div> : <MiniGrid layout={clockOnlyLayout(o.size)} clockOnly />}
                    </div>
                    <div style={{ fontSize: 17, fontWeight: 700 }}>{o.name}</div>
                    <div style={{ fontSize: 12, color: "#999", lineHeight: 1.35 }}>{o.detail.split(" · ").map((l, k) => <div key={k}>{l}</div>)}</div>
                  </button>
                ))}
              </div>
            </>
          )}
        </main>
      </div>
    </div>
  );
}
