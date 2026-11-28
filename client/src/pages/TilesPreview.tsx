// /tiles-preview — the tile display with sample data, for checking the look on a
// real screen. Tap the top half to change the item count, the bottom half to
// cycle the rain badge. URL: ?n=7&badge=starting|ending|none
import { useState } from "react";
import TileScreen, { type TileScreenItem } from "@/components/tiles/TileScreen";

const train = (id: string, label: string, lines: string[], mins: number[], extra: Partial<{ alertLines: string[]; destination: string; subtitle: string; direction: string }> = {}): TileScreenItem => ({
  id, label, kind: "train",
  data: { direction: "Downtown", destination: "Brooklyn", subtitle: "8th Ave", arrivalMinutes: mins, arrivalLines: lines, ...extra },
});

const SAMPLE: TileScreenItem[] = [
  train("a", "72 St", ["1", "3", "1"], [26, 38, 66]),
  train("b", "West 4th St", ["C", "A", "C"], [6, 12, 19], { alertLines: ["A"] }),
  { id: "c", label: "Vesey St & Church St", kind: "citibike", data: { ebikes: 0, bikes: 12, docks: 8 } },
  train("d", "Port Authority - 42nd St", ["C", "A", "A"], [36, 42, 91]),
  { id: "e", label: "Jamaica to Midtown", kind: "driving", data: { via: "I-278 W", minutes: 58, interstate: "278" } },
  train("f", "Grove Street", ["PATH-NWK", "PATH-JSQ", "PATH-NWK"], [3, 9, 15], { direction: "To NY", destination: "World Trade Center", subtitle: "PATH" }),
  { id: "g", label: "Jamaica to LaGuardia", kind: "driving", data: { via: "Grand Central", minutes: 72 } },
  train("h", "Astoria Blvd", ["N", "W", "N"], [2, 8, 14], { destination: "Manhattan", subtitle: "Broadway" }),
  { id: "i", label: "Jamaica to West Hampton", kind: "driving", data: { via: "I-495 W", minutes: 80, interstate: "495", delayed: true } },
  train("j", "Bedford Av", ["L", "L", "L"], [1, 5, 11], { direction: "Inbound", destination: "Manhattan", subtitle: "14 St" }),
  { id: "k", label: "W 21 St & 6 Ave", kind: "citibike", data: { ebikes: 4, bikes: 7, docks: 15 } },
];

const BADGES = ["none", "starting", "ending"] as const;
const TEXT = { none: null, starting: "Rain starting at 2PM", ending: "Rain ending at 8PM" };
const SCALE: Record<string, number> = { "800x480": 1, "1024x600": 1.25, "1280x800": 1.6, "1920x1080": 2.25 };

export default function TilesPreview() {
  const q = new URLSearchParams(window.location.search);
  const [n, setN] = useState(Math.min(11, Math.max(2, Number(q.get("n")) || 7)));
  const [badge, setBadge] = useState<(typeof BADGES)[number]>(BADGES.find((b) => b === q.get("badge")) ?? "none");
  const scale = SCALE[localStorage.getItem("kioskResolution") || "800x480"] || 1;
  return (
    <div className="min-h-screen bg-black flex items-center justify-center overflow-hidden">
      <div
        style={{ transform: `scale(${scale})` }}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          if (e.clientY - r.top < r.height / 2) setN((v) => (v >= 11 ? 2 : v + 1));
          else setBadge((b) => BADGES[(BADGES.indexOf(b) + 1) % BADGES.length]);
        }}
      >
        <TileScreen items={SAMPLE.slice(0, n)} weather={{ icon: "day-sunny", temperature: "61°", description: "Sunny", badge: TEXT[badge] }} />
      </div>
    </div>
  );
}
