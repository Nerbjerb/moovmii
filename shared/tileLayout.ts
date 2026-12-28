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
// Most items a device can save. Whatever does not fit on screen is "hidden" and
// reached by swiping a tile.
export const MAX_ITEMS = 20;
export type TileSize = 1 | 2 | 3;
export type ClockSize = 1 | 2 | 3 | 6;

// `size` is a size the user pinned; without it the item is "Auto Size".
// `hidden` is an item the user chose to keep off the screen: it takes no tiles
// and is reached by swiping, like the items that do not fit.
export type TileItem = { id: string; growable: boolean; size?: TileSize; hidden?: boolean };
export type PlacedTile = { id: string; row: number; col: number; span: 1 | 2 | 3 };
export type ClockBlock = { row: number; col: number; colSpan: number; rowSpan: number; size: 1 | 2 | 3 | 6 };
export type TileLayout = {
  tiles: PlacedTile[];
  clock: ClockBlock;
  blanks: { row: number; col: number }[];
  overflow: string[]; // items that did not fit, in order (the hidden ones)
};
export type LayoutOptions = { clockSize?: ClockSize };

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

export function layoutTiles(all: TileItem[], opts: LayoutOptions = {}): TileLayout {
  const items = all.filter((i) => !i.hidden);
  if (items.length < all.length) {
    // Lay out the rest as if the hidden items were not there, then list every
    // hidden item (chosen or not fitting) in the user's order.
    const layout = layoutTiles(items, opts);
    const off = new Set(layout.overflow);
    return { ...layout, overflow: all.filter((i) => i.hidden || off.has(i.id)).map((i) => i.id) };
  }
  if (opts.clockSize || items.some((i) => i.size)) return layoutSized(items, opts.clockSize ?? 1);
  return layoutAuto(items);
}

// Columns open to transit items in each row once the clock's minimum size is
// set aside: 6 = the bottom two rows, 3 = the bottom row, 2 / 1 = the right end
// of the bottom row.
const rowCols = (clockMin: ClockSize): number[] =>
  clockMin === 6 ? [3, 3, 0, 0] : clockMin === 3 ? [3, 3, 3, 0] : [3, 3, 3, GRID_COLS - clockMin];

type Sized = { id: string; span: TileSize };
// Flow items left to right, top to bottom, never wrapping one across a row.
// Returns null when they do not all fit.
function flow(list: Sized[], cols: number[]): PlacedTile[] | null {
  const tiles: PlacedTile[] = [];
  let row = 0;
  let col = 0;
  for (const it of list) {
    while (row < GRID_ROWS && col + it.span > cols[row]) { row++; col = 0; }
    if (row >= GRID_ROWS) return null;
    tiles.push({ id: it.id, row, col, span: it.span });
    col += it.span;
  }
  return tiles;
}

// Layout when the user has pinned sizes or chosen a clock size. Items keep the
// user's order. Whatever does not fit is hidden (always the end of the list).
// Auto Size items are single tiles unless everything fits, in which case they
// grow in order to use the spare room, and they stretch to close a gap in
// their own row. The clock size is a minimum: it takes any space left over.
function layoutSized(items: TileItem[], clockMin: ClockSize): TileLayout {
  const cols = rowCols(clockMin);
  const list: Sized[] = items.slice(0, MAX_ITEMS).map((i) => ({ id: i.id, span: i.size ?? 1 }));
  const info = new Map(items.map((i) => [i.id, i]));
  let shown = list.length;
  while (shown > 0 && !flow(list.slice(0, shown), cols)) shown--;
  const visible = list.slice(0, shown);
  const overflow = items.slice(shown).map((i) => i.id);
  const auto = (it: Sized) => { const i = info.get(it.id)!; return !i.size && i.growable; };
  const lastRow = GRID_ROWS - 1;

  if (!overflow.length) {
    // Spare room: grow Auto Size items in order, biggest first. An item in the
    // clock's row stays small so the clock gets that space instead.
    for (const it of visible) {
      if (!auto(it)) continue;
      for (const span of [3, 2] as const) {
        const before = it.span;
        it.span = span;
        const placed = flow(visible, cols);
        const mine = placed?.find((t) => t.id === it.id);
        if (placed && mine && (mine.row < lastRow || cols[lastRow] === 0)) break;
        it.span = before;
      }
    }
  }
  // Close gaps inside a row by stretching an Auto Size item in that row.
  for (let pass = 0; pass < GRID_ROWS; pass++) {
    const placed = flow(visible, cols)!;
    let changed = false;
    for (let r = 0; r < GRID_ROWS && !changed; r++) {
      const inRow = placed.filter((t) => t.row === r);
      const laterRows = placed.some((t) => t.row > r);
      const used = inRow.reduce((n, t) => n + t.span, 0);
      if (!inRow.length || used >= cols[r] || (!laterRows && !overflow.length)) continue;
      const grow = visible.find((v) => inRow.some((t) => t.id === v.id) && auto(v));
      if (!grow) continue;
      const before = grow.span;
      grow.span = Math.min(3, grow.span + cols[r] - used) as TileSize;
      if (flow(visible, cols)) changed = grow.span !== before; else grow.span = before;
    }
    if (!changed) break;
  }

  const tiles = flow(visible, cols) ?? [];
  const blanks: { row: number; col: number }[] = [];
  const endRow = tiles.length ? tiles[tiles.length - 1].row : -1;
  const usedIn = (r: number) => tiles.filter((t) => t.row === r).reduce((n, t) => n + t.span, 0);
  for (let r = 0; r < endRow; r++) for (let c = usedIn(r); c < GRID_COLS; c++) blanks.push({ row: r, col: c });
  let clock: ClockBlock;
  const endUsed = endRow < 0 ? 0 : usedIn(endRow);
  if (endRow === lastRow && endUsed < GRID_COLS) {
    const left = GRID_COLS - endUsed;
    clock = { row: lastRow, col: endUsed, colSpan: left, rowSpan: 1, size: left as 1 | 2 };
  } else {
    for (let c = endUsed; endRow >= 0 && c < GRID_COLS; c++) blanks.push({ row: endRow, col: c });
    const row = endRow + 1;
    const rowsBelow = GRID_ROWS - row;
    clock = { row, col: 0, colSpan: GRID_COLS, rowSpan: rowsBelow, size: rowsBelow >= 2 ? 6 : 3 };
  }
  return { tiles, clock, blanks, overflow };
}

// Smallest number of tiles the items need: pinned sizes, 1 for Auto Size.
export const tilesNeeded = (items: TileItem[]) => items.reduce((n, i) => n + (i.size ?? 1), 0);

function layoutAuto(items: TileItem[]): TileLayout {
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
