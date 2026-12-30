// /tiles-preview — the tile display with sample data, for checking the look on a
// real screen. Tap the top half to change the item count, the bottom half to
// cycle the rain badge. URL: ?n=7&badge=starting|ending|none
import { useKioskScale } from "@/lib/kioskScale";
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

// ?sched=1 marks later times as timetable times (gray) to check that look.
if (new URLSearchParams(window.location.search).get("sched")) {
  const marks: Record<string, boolean[]> = { a: [false, true, true], b: [true, true, true], d: [false, false, true], f: [false, true, true], h: [true, true, true] };
  for (const item of SAMPLE) if (item.kind === "train" && marks[item.id]) (item.data as any).arrivalScheduled = marks[item.id];
}

// ?rail=1 shows LIRR, Metro-North and NJ Transit tiles at each size.
if (new URLSearchParams(window.location.search).get("rail")) {
  const rail = (id: string, label: string, line: string, size: 1 | 2 | 3, destination: string, subtitle: string, direction = "Inbound"): TileScreenItem => ({
    id, label, kind: "train", size,
    data: { direction, destination, subtitle, arrivalMinutes: [12, 44, 74], arrivalLines: [line, line, line], arrivalScheduled: [false, false, true], arrivalTimes: [12, 44, 74].map((m) => Math.floor(Date.now() / 1000) + m * 60) },
  });
  SAMPLE.splice(0, SAMPLE.length,
    rail("r1", "Rockville Centre", "LIRR-1", 1, "Manhattan", "Penn Station"),
    rail("r2", "Roslyn", "LIRR-3", 2, "Queens", "Jamaica"),
    rail("r3", "Great Neck", "LIRR-9", 3, "Manhattan", "Penn Station"),
    rail("r4", "Yonkers", "MNR-1", 1, "Manhattan", "Grand Central"),
    rail("r5", "Metropark", "NJT-NE", 1, "New York", "Metropark"),
    rail("r6", "Hempstead", "LIRR-2", 1, "Manhattan", "Penn Station"),
  );
}

// ?citibike=1 shows one Citi Bike station at each tile size.
if (new URLSearchParams(window.location.search).get("citibike")) {
  SAMPLE.splice(0, SAMPLE.length,
    { id: "cb1", label: "W 21 St & 6 Ave", kind: "citibike", size: 1, data: { ebikes: 4, bikes: 7, docks: 15 } },
    train("x", "72 St", ["1", "3", "1"], [26, 38, 66]),
    train("y", "West 4th St", ["C", "A", "C"], [6, 12, 19]),
    { id: "cb2", label: "W 21 St & 6 Ave", kind: "citibike", size: 2, data: { ebikes: 12, bikes: 18, docks: 23 } },
    { id: "cb1p", label: "Broadway & 31 St", kind: "citibike", size: 1, data: { ebikes: 12, bikes: 18, docks: 23, docksOn1: true } },
    { id: "cb3", label: "W 21 St & 6 Ave", kind: "citibike", size: 3, data: { ebikes: 4, bikes: 7, docks: 15 } },
  );
}

const BADGES = ["none", "starting", "ending"] as const;
const TEXT = { none: null, starting: "Rain starting at 2PM", ending: "Rain ending at 8PM" };

export default function TilesPreview() {
  const q = new URLSearchParams(window.location.search);
  const [n, setN] = useState(Math.min(11, Math.max(2, Number(q.get("n")) || 7)));
  const [badge, setBadge] = useState<(typeof BADGES)[number]>(BADGES.find((b) => b === q.get("badge")) ?? "none");
  const scale = useKioskScale();
  return (
    <div className="h-screen bg-black flex items-center justify-center overflow-hidden">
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
