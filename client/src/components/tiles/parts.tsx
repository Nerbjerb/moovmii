// Shared building blocks for the 4x3 tile display (Figma page "V3", 800x480).
import { useLayoutEffect, useRef, type CSSProperties } from "react";
import { lineIcons } from "@/components/TrackCard";
import { pathRouteColors, lineToColor } from "@shared/stopMetadata";
import alertTriangle from "@assets/tiles/alert-triangle.svg";
import { ferryIconFor } from "@/lib/railAdapters";

export const font = "Helvetica, Arial, sans-serif";
export const CARD_FILL = "#2d2c31";
export const CARD_H = 78;
export const TILE_W = 246;
export const COL_X = [21, 277, 533];
export const ROW_Y = [34, 147, 261, 375];
export const LABEL_Y = [14, 125, 241, 355];
export const spanWidth = (span: number) => span * TILE_W + (span - 1) * 10;

export const card = (left: number, width: number): CSSProperties => ({
  position: "absolute", left, top: 0, width, height: CARD_H, borderRadius: 20,
  backgroundColor: CARD_FILL, boxShadow: "0 4px 4px rgba(0,0,0,0.25)",
});

// Absolutely positioned single line of text. `maxWidth` shrinks the type to fit.
export function Text({ x, y, size, bold, center, maxWidth, color = "#fff", children }: {
  x: number; y: number; size: number; bold?: boolean; center?: boolean; maxWidth?: number; color?: string; children: string | number;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !maxWidth) return;
    let s = size;
    el.style.fontSize = `${s}px`;
    while (el.scrollWidth > maxWidth && s > 9) el.style.fontSize = `${(s -= 0.5)}px`;
  }, [children, size, maxWidth]);
  return (
    <span ref={ref} style={{
      position: "absolute", left: x, top: y, fontFamily: font, fontSize: size, fontWeight: bold ? 700 : 400,
      color, whiteSpace: "nowrap", lineHeight: 1.15, transform: center ? "translateX(-50%)" : undefined,
      ...(maxWidth ? { maxWidth, overflow: "hidden" } : {}),
    }}>{children}</span>
  );
}

// White alert triangle with its "!" (badges).
export function AlertMark({ size, x, y }: { size: number; x?: number; y?: number }) {
  return (
    <span style={{ position: x === undefined ? "relative" : "absolute", left: x, top: y, width: size, height: size * 0.95, flexShrink: 0 }}>
      <img src={alertTriangle} alt="" style={{ display: "block", width: "100%", height: "100%" }} />
      <span style={{ position: "absolute", left: 0, right: 0, bottom: size * 0.02, textAlign: "center", fontFamily: font, fontWeight: 700, fontSize: size * 0.62, lineHeight: 1.1, color: "#ee352e" }}>!</span>
    </span>
  );
}

// Line bullet with the service-alert marker. Lines without an icon (bus, PATH
// routes, ferry) get a colored circle with a short code.
// With `onAlert`, a badge that carries the alert mark is tappable; small badges
// get a larger invisible touch area.
// LIRR has no line bullets of its own: a rounded square in the branch color
// with the railroad's name on two lines. Too small to read under ~26 px, where
// it is drawn as the plain color block.
export function LirrBadge({ line, size }: { line: string; size: number }) {
  return (
    <div aria-label="Long Island Rail Road" style={{ width: size, height: size, borderRadius: Math.round(size * 0.2), backgroundColor: (lineToColor[line] || "#0039a6").slice(0, 7), display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", fontFamily: font, fontWeight: 700, fontSize: size * 0.166, lineHeight: 1.12, letterSpacing: -0.2, color: "#fff", textAlign: "center", whiteSpace: "nowrap", flexShrink: 0, overflow: "hidden" }}>
      {size >= 26 && <><span>Long Island</span><span>Rail Road</span></>}
    </div>
  );
}

export function Bullet({ line, x, y, size, alert, bus, onAlert }: { line: string; x: number; y: number; size: number; alert?: boolean; bus?: boolean; onAlert?: (line: string) => void }) {
  const icon = line.startsWith("FERRY-") ? ferryIconFor(line) : lineIcons[line];
  const box: CSSProperties = { position: "absolute", left: x, top: y, width: size, height: size };
  const code = (line.split("_").pop() ?? line).replace(/^(PATH|FERRY|NJT|NJB|LIRR|MNR)-/, "").replace(/-?SBS|\+/g, "").slice(0, 4);
  // Covers the alert mark, which hangs off the bottom right corner.
  const tap = alert && onAlert ? Math.max((44 - size) / 2, size * 0.12 + 6) : 0;
  return (
    <div style={box}>
      {alert && onAlert && (
        <button type="button" aria-label="Show service alerts" data-testid={`alert-badge-${line}`} data-alert-line={line} onClick={() => onAlert(line)}
          style={{ position: "absolute", left: -tap, top: -tap, width: size + tap * 2, height: size + tap * 2, padding: 0, border: 0, background: "transparent", cursor: "pointer", zIndex: 1 }} />
      )}
      {bus ? (
        <div style={{ width: "100%", height: "78%", marginTop: "11%", borderRadius: Math.max(3, size * 0.12), backgroundColor: /SBS|\+/.test(line) ? "#00ADEF" : "#0039A6", display: "flex", alignItems: "center", justifyContent: "center", fontFamily: font, fontWeight: 700, color: "#fff", fontSize: Math.min(size * 0.42, (size * (code.length >= 4 ? 0.76 : 0.9)) / (code.length * 0.7)), overflow: "hidden", whiteSpace: "nowrap" }}>
          {code}
        </div>
      ) : line.startsWith("LIRR-") ? (
        <LirrBadge line={line} size={size} />
      ) : icon ? (
        <img src={icon} alt={line} style={{ width: "100%", height: "100%", objectFit: "contain" }} />
      ) : (
        <div style={{ width: "100%", height: "100%", borderRadius: "50%", backgroundColor: pathRouteColors[line] ?? "#0039a6", display: "flex", alignItems: "center", justifyContent: "center", fontFamily: font, fontWeight: 700, fontSize: size * 0.32, color: "#fff" }}>
          {code}
        </div>
      )}
      {alert && (
        <svg viewBox="0 0 24 24" aria-label="service alert" style={{ position: "absolute", right: -size * 0.12, bottom: -size * 0.12, width: Math.max(10, size * 0.46), height: Math.max(10, size * 0.46) }}>
          <path d="M12 2L1 21h22L12 2z" fill="#FFD200" stroke="#000" strokeWidth="1" />
          <path d="M11 9h2v6h-2zM11 16.5h2v2h-2z" fill="#000" />
        </svg>
      )}
    </div>
  );
}
