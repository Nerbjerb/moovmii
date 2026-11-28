// Run with: npx tsx shared/tileLayout.test.ts
import assert from "node:assert/strict";
import { layoutTiles, type TileItem } from "./tileLayout";

const T = (id: string): TileItem => ({ id, growable: true });  // train
const S = (id: string): TileItem => ({ id, growable: false }); // Citibike / driving
const trains = (n: number) => Array.from({ length: n }, (_, i) => T(`t${i + 1}`));

// Compact picture of a layout: one string per row, e.g. "AAA", "BBc", "..C".
// Letters = item ids' first char repeated over the span, "." blank, "#" clock.
function draw(items: TileItem[]): string[] {
  const { tiles, clock, blanks } = layoutTiles(items);
  const g = Array.from({ length: 4 }, () => ["?", "?", "?"]);
  for (const t of tiles) for (let c = 0; c < t.span; c++) {
    assert.equal(g[t.row][t.col + c], "?", `overlap at ${t.row},${t.col + c}`);
    g[t.row][t.col + c] = t.id;
  }
  for (let r = 0; r < clock.rowSpan; r++) for (let c = 0; c < clock.colSpan; c++) {
    assert.equal(g[clock.row + r][clock.col + c], "?", "clock overlaps a tile");
    g[clock.row + r][clock.col + c] = "#";
  }
  for (const b of blanks) { assert.equal(g[b.row][b.col], "?"); g[b.row][b.col] = "."; }
  for (const r of g) for (const c of r) assert.notEqual(c, "?", "unassigned cell");
  return g.map((r) => r.join(" "));
}
const sizes = (items: TileItem[]) => layoutTiles(items).tiles.map((t) => t.span).join("");
const clockSize = (items: TileItem[]) => layoutTiles(items).clock.size;

// --- The count table, all trains ---
const table: [number, string, number][] = [
  [2, "33", 6], [3, "333", 3], [4, "3331", 2], [5, "33311", 1],
  [6, "332111", 1], [7, "3311111", 1], [8, "32111111", 1],
  [9, "311111111", 1], [10, "2111111111", 1], [11, "11111111111", 1],
];
for (const [n, s, c] of table) {
  assert.equal(sizes(trains(n)), s, `sizes for ${n}`);
  assert.equal(clockSize(trains(n)), c, `clock for ${n}`);
  assert.equal(layoutTiles(trains(n)).blanks.length, 0, `no blanks for ${n}`);
  draw(trains(n)); // every cell covered exactly once
}

// --- Exact pictures for a few rows of the table ---
assert.deepEqual(draw(trains(4)), ["t1 t1 t1", "t2 t2 t2", "t3 t3 t3", "t4 # #"]);
assert.deepEqual(draw(trains(6)), ["t1 t1 t1", "t2 t2 t2", "t3 t3 t4", "t5 t6 #"]);
assert.deepEqual(draw(trains(8)), ["t1 t1 t1", "t2 t2 t3", "t4 t5 t6", "t7 t8 #"]);

// --- Swaps: 1-tile-only items never take a big position ---
assert.deepEqual(draw([T("A"), S("cb"), T("B"), T("C")]), ["A A A", "B B B", "C C C", "cb # #"]);
assert.deepEqual(
  draw([S("cb"), T("A"), T("B"), T("C"), T("D"), T("E"), T("F"), T("G")]),
  ["A A A", "B B cb", "C D E", "F G #"],
);

// --- Too few trains: blanks in a partly filled row, clock takes rows below ---
assert.deepEqual(draw([S("d1"), S("d2")]), ["d1 d2 .", "# # #", "# # #", "# # #"]);
assert.equal(clockSize([S("d1"), S("d2")]), 6);
assert.deepEqual(draw([T("A"), T("B"), S("cb")]), ["A A A", "B B B", "cb . .", "# # #"]);
assert.equal(clockSize([T("A"), T("B"), S("cb")]), 3);
// ...but when the items reach the last row, the clock fills what is left of it
assert.deepEqual(
  draw([T("A"), T("B"), S("c1"), S("c2"), S("c3"), S("c4")]),
  ["A A A", "B B B", "c1 c2 c3", "c4 # #"],
);

// --- Overflow beyond 11 is reported, not drawn ---
const twelve = layoutTiles(trains(12));
assert.equal(twelve.tiles.length, 11);
assert.deepEqual(twelve.overflow, ["t12"]);

console.log("tileLayout: all checks passed");
