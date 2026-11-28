// Run with: npx tsx shared/precipBadge.test.ts
import assert from "node:assert/strict";
import { precipBadge, formatNyTime, nextNyMidnight } from "./precipBadge";

// New York is UTC-5 on these dates (standard time).
const ny = (day: number, hour: number) => Date.UTC(2026, 11, day, hour + 5); // Dec 2026
const RAIN = 500, SNOW = 601, CLEAR = 800;
// A sample "at" NY hour h covers the 3 hours ending at h.
const s = (day: number, hour: number, id: number) => ({ dt: ny(day, hour) / 1000, weatherId: id });
const day = (d: number, ids: Record<number, number>) =>
  [1, 4, 7, 10, 13, 16, 19, 22].map((h) => s(d, h, ids[h] ?? CLEAR));

assert.equal(formatNyTime(ny(1, 14)), "2PM");
assert.equal(formatNyTime(ny(1, 0)), "12AM");
assert.equal(nextNyMidnight(ny(1, 9)), ny(2, 0));

// Dry day → no badge
assert.equal(precipBadge(day(1, {}), ny(1, 8)), null);

// Rain 1PM–7PM block ends (samples at 4PM and 7PM are wet → covers 1PM–7PM)
const afternoon = day(1, { 16: RAIN, 19: RAIN });
assert.equal(precipBadge(afternoon, ny(1, 8))?.text, "Rain starting at 1PM");   // start of first wet block
assert.equal(precipBadge(afternoon, ny(1, 14))?.text, "Rain ending at 7PM");    // raining now
assert.equal(precipBadge(afternoon, ny(1, 20)), null);                            // over

// Two spells: 7–10AM and 4–7PM. In the dry gap the badge keeps the final end
// time, but only if we know the first rain already happened.
const twoSpells = day(1, { 10: RAIN, 19: RAIN });
assert.equal(precipBadge(twoSpells, ny(1, 6))?.text, "Rain starting at 7AM");
assert.equal(precipBadge(twoSpells, ny(1, 8))?.text, "Rain ending at 7PM");
assert.equal(precipBadge(twoSpells, ny(1, 12), { rain: true })?.text, "Rain ending at 7PM");
assert.equal(precipBadge(twoSpells, ny(1, 12))?.text, "Rain starting at 4PM"); // no memory of the morning

// Rain running past midnight: follow it to the real end (tomorrow 4AM)
const overnight = [...day(1, { 22: RAIN }), ...day(2, { 1: RAIN, 4: RAIN })];
assert.equal(precipBadge(overnight, ny(1, 12))?.text, "Rain starting at 7PM");
assert.equal(precipBadge(overnight, ny(1, 21))?.text, "Rain ending at 4AM");
// ...but rain that only begins tomorrow is not today's rain
assert.equal(precipBadge([...day(1, {}), ...day(2, { 10: RAIN })], ny(1, 12)), null);
// The block ending exactly at midnight belongs to today
assert.equal(precipBadge([...day(1, {}), ...day(2, { 1: RAIN })], ny(1, 12))?.text, "Rain starting at 10PM");

// Snow uses the same rules and wins over rain
const both = day(1, { 10: RAIN, 16: SNOW, 19: SNOW });
assert.equal(precipBadge(both, ny(1, 6))?.text, "Snow starting at 1PM");
assert.equal(precipBadge(both, ny(1, 15))?.text, "Snow ending at 7PM");
assert.equal(precipBadge(day(1, { 16: SNOW }), ny(1, 8))?.kind, "snow");

console.log("precipBadge: all checks passed");
