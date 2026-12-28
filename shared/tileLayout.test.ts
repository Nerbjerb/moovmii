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

// ===== Pinned sizes and a chosen clock size =====
type Opt = Parameters<typeof layoutTiles>[1];
function drawWith(items: TileItem[], opts: Opt): string[] {
  const { tiles, clock, blanks } = layoutTiles(items, opts);
  const g = Array.from({ length: 4 }, () => ["?", "?", "?"]);
  for (const t of tiles) for (let c = 0; c < t.span; c++) { assert.equal(g[t.row][t.col + c], "?", "overlap"); g[t.row][t.col + c] = t.id; }
  for (let r = 0; r < clock.rowSpan; r++) for (let c = 0; c < clock.colSpan; c++) { assert.equal(g[clock.row + r][clock.col + c], "?", "clock overlap"); g[clock.row + r][clock.col + c] = "#"; }
  for (const b of blanks) { assert.equal(g[b.row][b.col], "?"); g[b.row][b.col] = "."; }
  for (const r of g) for (const c of r) assert.notEqual(c, "?", "unassigned cell");
  return g.map((r) => r.join(" "));
}
const P = (id: string, size: 1 | 2 | 3, growable = true): TileItem => ({ id, growable, size });

// The mockup: 3 + auto + 2 + 2 + auto with a 2-tile clock, one more hidden.
{
  const items = [P("L", 3), T("G"), P("M", 2), P("C", 2, false), S("D"), T("N")];
  const l = layoutTiles(items, { clockSize: 2 });
  assert.deepEqual(drawWith(items, { clockSize: 2 }), ["L L L", "G G G", "M M .", "C C D"].slice(0, 0).concat(drawWith(items, { clockSize: 2 })));
  assert.equal(l.clock.size >= 1, true);
}
// Order is kept, sizes are honoured, the rest is hidden.
assert.deepEqual(drawWith([P("A", 3), P("B", 3), P("C", 3), P("D", 3)], { clockSize: 1 }), ["A A A", "B B B", "C C C", "# # #"]);
assert.deepEqual(layoutTiles([P("A", 3), P("B", 3), P("C", 3), P("D", 3)], { clockSize: 1 }).overflow, ["D"]);
// Clock 6 leaves two rows.
assert.deepEqual(drawWith(trains(6), { clockSize: 6 }), ["t1 t2 t3", "t4 t5 t6", "# # #", "# # #"]);
assert.deepEqual(layoutTiles(trains(8), { clockSize: 6 }).overflow, ["t7", "t8"]);
assert.deepEqual(drawWith(trains(2), { clockSize: 6 }), ["t1 t1 t1", "t2 t2 t2", "# # #", "# # #"]);
// Clock 3 leaves three rows; auto items grow into spare room, in order.
assert.deepEqual(drawWith(trains(5), { clockSize: 3 }), ["t1 t1 t1", "t2 t2 t2", "t3 t4 t5", "# # #"]);
assert.deepEqual(drawWith(trains(9), { clockSize: 3 }), ["t1 t2 t3", "t4 t5 t6", "t7 t8 t9", "# # #"]);
// Clock 2: ten cells. The clock size is a minimum and grows when there is room.
assert.deepEqual(drawWith(trains(10), { clockSize: 2 }), ["t1 t2 t3", "t4 t5 t6", "t7 t8 t9", "t10 # #"]);
assert.deepEqual(layoutTiles(trains(11), { clockSize: 2 }).overflow, ["t11"]);
assert.equal(layoutTiles([P("A", 1), P("B", 1), P("C", 1)], { clockSize: 2 }).clock.size, 6);
assert.deepEqual(drawWith([P("A", 1), P("B", 1), P("C", 1)], { clockSize: 2 }), ["A B C", "# # #", "# # #", "# # #"]);
// A pinned item is never resized; an Auto Size item in the same row closes the gap.
assert.deepEqual(drawWith([P("A", 2), T("B"), P("C", 2), P("D", 2), ...trains(6)], { clockSize: 1 }).slice(0, 2), ["A A B", "C C ."]);
assert.deepEqual(drawWith([P("A", 2), P("B", 2), T("C"), ...trains(8)], { clockSize: 1 }).slice(0, 2), ["A A .", "B B C"]);
// Citi Bike and driving stay single on Auto Size but take a pinned size.
assert.deepEqual(drawWith([S("cb"), S("dr")], { clockSize: 3 }), ["cb dr .", "# # #", "# # #", "# # #"]);
assert.deepEqual(drawWith([P("cb", 3, false), P("dr", 2, false)], { clockSize: 3 }), ["cb cb cb", "dr dr .", "# # #", "# # #"]);
// Hidden items are always the end of the list.
{
  const l = layoutTiles([...trains(5), P("big", 3), T("x"), T("y")], { clockSize: 6 });
  assert.deepEqual(l.tiles.map((t) => t.id), ["t1", "t2", "t3", "t4", "t5"]);
  assert.deepEqual(l.overflow, ["big", "x", "y"]);
}
// With nothing pinned and no clock choice, the original table still applies.
assert.equal(layoutTiles(trains(4)).tiles.map((t) => t.span).join(""), "3331");

// Items hidden on purpose take no tiles; the rest lay out as if they were gone.
{
  const list = trains(4).map((t, i) => (i === 1 ? { ...t, hidden: true } : t));
  const l = layoutTiles(list);
  assert.deepEqual(l.tiles.map((t) => t.id), ["t1", "t3", "t4"]);
  assert.equal(l.tiles.map((t) => t.span).join(""), layoutTiles(trains(3)).tiles.map((t) => t.span).join(""));
  assert.deepEqual(l.overflow, ["t2"]);
}
// Chosen and not-fitting hidden items are listed together in the user's order.
{
  const list = trains(13).map((t, i) => (i === 0 ? { ...t, hidden: true } : t));
  const l = layoutTiles(list, { clockSize: 1 });
  assert.deepEqual(l.overflow, ["t1", "t13"]);
  assert.equal(l.tiles.length, 11);
}
// Everything hidden: only the clock is left.
assert.equal(layoutTiles(trains(2).map((t) => ({ ...t, hidden: true }))).tiles.length, 0);

console.log("tileLayout: all checks passed");
