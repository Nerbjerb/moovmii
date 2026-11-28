// Tile grid auto-layout for the kiosk display.
//
// The screen is a 4-row x 3-column grid (12 tiles). Transit items are 1, 2 or
// 3 tiles wide; clock + weather always take at least 1 tile. Sizes come from a
// fixed table keyed by item count, and the big positions go to the first
// growable items (trains) in the user's order. Citibike and driving are 1-tile
// only, so they never take a big position.
//
// Sizes and positions are never stored — they are derived from the ordered
// item list every time, so the table can change without touching saved data.

export const GRID_ROWS = 4;
export const GRID_COLS = 3;
export const MAX_TRANSIT_TILES = GRID_ROWS * GRID_COLS - 1; // clock keeps 1

export type TileItem = { id: string; growable: boolean };
export type PlacedTile = { id: string; row: number; col: number; span: 1 | 2 | 3 };
export type ClockBlock = { row: number; col: number; colSpan: number; rowSpan: number; size: 1 | 2 | 3 | 6 };
export type TileLayout = {
  tiles: PlacedTile[];
  clock: ClockBlock;
  blanks: { row: number; col: number }[];
  overflow: string[]; // item ids beyond the 11th (setup should prevent this)
};

// Big (2- or 3-tile) positions available for each item count; every other
// item is a single tile.
const BIG_SLOTS: Record<number, (2 | 3)[]> = {
  1: [3],
  2: [3, 3],
  3: [3, 3, 3],
  4: [3, 3, 3],
  5: [3, 3, 3],
  6: [3, 3, 2],
  7: [3, 3],
  8: [3, 2],
  9: [3],
  10: [2],
  11: [],
};

export function layoutTiles(items: TileItem[]): TileLayout {
  const shown = items.slice(0, MAX_TRANSIT_TILES);
  const overflow = items.slice(MAX_TRANSIT_TILES).map((i) => i.id);

  // Hand the big positions to the first growable items in the user's order;
  // everything else keeps its relative order as single tiles. A big position
  // with no train to fill it is simply dropped.
  const slots = BIG_SLOTS[shown.length] ?? [];
  const growable = shown.filter((i) => i.growable);
  const big = growable.slice(0, slots.length);
  const bigIds = new Set(big.map((i) => i.id));
  const ordered: { id: string; span: 1 | 2 | 3 }[] = [
    ...big.map((i, n) => ({ id: i.id, span: slots[n] })),
    ...shown.filter((i) => !bigIds.has(i.id)).map((i) => ({ id: i.id, span: 1 as const })),
  ];

  // Flow left to right, top to bottom; an item never wraps across a row.
  const tiles: PlacedTile[] = [];
  let row = 0;
  let col = 0;
  for (const it of ordered) {
    if (col + it.span > GRID_COLS) { row++; col = 0; }
    tiles.push({ id: it.id, row, col, span: it.span });
    col += it.span;
    if (col === GRID_COLS) { row++; col = 0; }
  }

  // Clock + weather. If the items reach the last row, the clock takes what is
  // left of it. Otherwise it takes the full rows below, and any cells left in
  // a partly filled row stay blank.
  const blanks: { row: number; col: number }[] = [];
  let clock: ClockBlock;
  if (row === GRID_ROWS - 1 && col > 0) {
    const left = GRID_COLS - col;
    clock = { row, col, colSpan: left, rowSpan: 1, size: left as 1 | 2 };
  } else {
    if (col > 0) {
      for (let c = col; c < GRID_COLS; c++) blanks.push({ row, col: c });
      row++;
    }
    const rowsBelow = GRID_ROWS - row;
    clock = { row, col: 0, colSpan: GRID_COLS, rowSpan: rowsBelow, size: rowsBelow >= 2 ? 6 : 3 };
  }

  return { tiles, clock, blanks, overflow };
}
