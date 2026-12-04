// Citi Bike dock search. The borough rectangles are rough (Williamsburg and
// Greenpoint fall outside Brooklyn's), so typing searches every dock, with the
// chosen borough's docks listed first. Every word typed must appear in the name.
export type BoroughBounds = { minLat: number; maxLat: number; minLng: number; maxLng: number };
type Dock = { name: string; lat: number; lon: number };

const norm = (s: string) => s.toLowerCase().replace(/&/g, " ").replace(/\s+/g, " ").trim();

export function searchDocks<T extends Dock>(stations: T[], bounds: BoroughBounds | undefined, query: string, limit = 30): T[] {
  const inBorough = (s: T) =>
    !!bounds && s.lat >= bounds.minLat && s.lat <= bounds.maxLat && s.lon >= bounds.minLng && s.lon <= bounds.maxLng;
  const words = norm(query).split(" ").filter(Boolean);
  if (!words.length) return stations.filter(inBorough).slice(0, limit);
  const matches = stations.filter((s) => {
    const name = norm(s.name);
    return words.every((w) => name.includes(w));
  });
  return [...matches.filter(inBorough), ...matches.filter((s) => !inBorough(s))].slice(0, limit);
}
