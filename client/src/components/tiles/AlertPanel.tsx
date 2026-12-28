// Service alerts for one line, shown as a card over the dimmed tile display.
// Opened by tapping a line badge that carries the alert mark; any tap closes it.
import { useEffect, useRef } from "react";
import { lineIcons } from "@/components/TrackCard";
import { Bullet, font, CARD_FILL } from "./parts";

const TEXT = 22;

// "[L]" in MTA alert text becomes the line's icon.
function alertText(text: string) {
  return text.split(/(\[[A-Z0-9]+\])/g).map((part, i) => {
    const icon = lineIcons[part.match(/^\[([A-Z0-9]+)\]$/)?.[1] ?? ""];
    return icon
      ? <img key={i} src={icon} alt={part} style={{ width: TEXT + 2, height: TEXT + 2, display: "inline-block", verticalAlign: -5, margin: "0 2px" }} />
      : <span key={i}>{part}</span>;
  });
}

export default function AlertPanel({ line, bus, descriptions, onClose }: { line: string; bus?: boolean; descriptions: string[]; onClose: () => void }) {
  // Long alerts scroll slowly, pausing at the top and the bottom, then repeat.
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const PAUSE = 3000;
    const SPEED = 12; // px per second
    let frame = 0;
    let timer: ReturnType<typeof setTimeout>;
    let pos = 0;
    let last = 0;
    const step = (now: number) => {
      const max = el.scrollHeight - el.clientHeight;
      if (max <= 0) return;
      pos += last ? ((now - last) / 1000) * SPEED : 0;
      last = now;
      if (pos >= max) {
        el.scrollTop = max;
        timer = setTimeout(() => { pos = 0; last = 0; el.scrollTop = 0; timer = setTimeout(() => { frame = requestAnimationFrame(step); }, PAUSE); }, PAUSE);
        return;
      }
      el.scrollTop = pos;
      frame = requestAnimationFrame(step);
    };
    timer = setTimeout(() => { frame = requestAnimationFrame(step); }, PAUSE);
    return () => { clearTimeout(timer); cancelAnimationFrame(frame); };
  }, [descriptions.join("\n")]);

  // The tap that opened the panel must not also close it.
  const opened = useRef(Date.now());
  return (
    <div data-testid="alert-panel" onClick={() => { if (Date.now() - opened.current > 500) onClose(); }} style={{ position: "absolute", inset: 0, zIndex: 10, backgroundColor: "rgba(0,0,0,0.72)", cursor: "pointer" }}>
      <div style={{ position: "absolute", left: 70, top: 44, width: 660, height: 392, borderRadius: 24, backgroundColor: CARD_FILL, boxShadow: "0 10px 30px rgba(0,0,0,0.6)", boxSizing: "border-box", padding: "22px 28px 14px", display: "flex", flexDirection: "column", gap: 16, fontFamily: font, color: "#fff" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <div style={{ position: "relative", width: 46, height: 46, flexShrink: 0 }}><Bullet line={line} x={0} y={0} size={46} bus={bus} /></div>
          <div style={{ flexGrow: 1, fontSize: 26, fontWeight: 700 }}>Service alerts</div>
          <svg viewBox="0 0 24 24" width={34} height={34} aria-hidden="true" style={{ flexShrink: 0 }}>
            <path d="M12 2L1 21h22L12 2z" fill="#FFD200" stroke="#000" strokeWidth="1" />
            <path d="M11 9h2v6h-2zM11 16.5h2v2h-2z" fill="#000" />
          </svg>
        </div>
        <div ref={scroller} data-testid="alert-text" style={{ flexGrow: 1, minHeight: 0, overflow: "hidden", fontSize: TEXT, lineHeight: 1.35 }}>
          {descriptions.map((d, i) => (
            <div key={i} style={i ? { borderTop: "1px solid #55545a", marginTop: 14, paddingTop: 14 } : undefined}>{alertText(d)}</div>
          ))}
        </div>
        <div style={{ fontSize: 15, color: "#c8c8c8", textAlign: "center" }}>Tap anywhere to close</div>
      </div>
    </div>
  );
}
