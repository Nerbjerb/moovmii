// Run: npx tsx server/schedules.test.ts
import { parseEasternTime, buildSchedule, upcomingFrom, mergeScheduled, splitCsv, easternClock, shiftDate } from "./schedules";

let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) { failed++; console.error(`FAIL ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
};

eq("csv quotes", splitCsv('"a,b","c ""d""",e'), ["a,b", 'c "d"', "e"]);
eq("shiftDate over a year end", shiftDate("20261231", 1), "20270101");
eq("eastern clock", easternClock(new Date("2026-12-28T22:06:00Z")), { date: "20261228", seconds: 17 * 3600 + 6 * 60 });

const files = {
  trips: 'route_id,service_id,trip_id,direction_id\n1,MON,t1,1\n1,MON,t2,0\n1,MON,late,1\n1,TUE,t3,1\n1,OLD,t4,1\n',
  stopTimes: [
    "trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type",
    "t1,17:30:00,17:30:00,A,1,0", "t1,18:00:00,18:00:00,Z,2,1",
    "t2,17:20:00,17:20:00,Z,1,0", "t2,17:50:00,17:50:00,A,2,0",
    "late,24:10:00,24:10:00,A,1,0", "late,24:40:00,24:40:00,Z,2,0",
    "t3,00:30:00,00:30:00,A,1,0", "t3,01:00:00,01:00:00,Z,2,0",
    "t4,17:15:00,17:15:00,A,1,0", "t4,17:45:00,17:45:00,Z,2,0",
  ].join("\n"),
  calendarDates: "service_id,date,exception_type\nMON,20261228,1\nTUE,20261229,1\nOLD,20261201,1\n",
};
const data = buildSchedule(files, "20261228");
const at = (iso: string) => new Date(iso);
const all = () => true;

// 5:06 PM ET Monday
let up = upcomingFrom(data, "A", at("2026-12-28T22:06:00Z"), all);
eq("today from A", up.map((d) => [d.minutes, d.last, d.direction]), [[24, "Z", 1], [44, "A", 0]]);
eq("service not running is left out", up.some((d) => d.service === "OLD"), false);
eq("drop-off only stop has no departure", upcomingFrom(data, "Z", at("2026-12-28T22:06:00Z"), all).map((d) => d.minutes), [14]);
// 11:50 PM ET Monday: the 24:10 trip and Tuesday's 00:30
up = upcomingFrom(data, "A", at("2026-12-29T04:50:00Z"), all);
eq("late night", up.map((d) => d.minutes), [20, 40]);
// 12:05 AM ET Tuesday: Monday's 24:10 trip is still found through yesterday's service
up = upcomingFrom(data, "A", at("2026-12-29T05:05:00Z"), all);
eq("after midnight", up.map((d) => d.minutes), [5, 25]);
eq("filter", upcomingFrom(data, "A", at("2026-12-28T22:06:00Z"), (d) => d.direction === 0).map((d) => d.minutes), [44]);

const m = mergeScheduled([{ minutes: 5 }, { minutes: 20 }], [{ minutes: 6 }, { minutes: 22 }, { minutes: 25 }, { minutes: 50 }]);
eq("merge keeps live, adds later timetable times", m.map((x) => [x.minutes, x.scheduled]), [[5, false], [20, false], [25, true], [50, true]]);
eq("merge with no live", mergeScheduled([], [{ minutes: 9 }]).map((x) => [x.minutes, x.scheduled]), [[9, true]]);

eq("eastern time, winter", parseEasternTime("30-Dec-2026 01:32:00 PM")?.toISOString(), "2026-12-30T18:32:00.000Z");
eq("eastern time, summer", parseEasternTime("04-Jul-2026 12:05:00 AM")?.toISOString(), "2026-07-04T04:05:00.000Z");
eq("eastern time, noon", parseEasternTime("04-Jul-2026 12:00:00 PM")?.toISOString(), "2026-07-04T16:00:00.000Z");
eq("eastern time, junk", parseEasternTime("soon"), null);

if (failed) process.exit(1);
console.log("schedules: all checks passed");
