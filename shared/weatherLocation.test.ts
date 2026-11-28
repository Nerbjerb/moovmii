// Run with: npx tsx shared/weatherLocation.test.ts
import assert from "node:assert/strict";
import { weatherLocation, DEFAULT_WEATHER_LOCATION as D } from "./weatherLocation";

const addr = { lat: 40.719612, lon: -74.042561 };
assert.deepEqual(weatherLocation(addr, []), { lat: 40.72, lon: -74.04 });                 // address, rounded
assert.deepEqual(weatherLocation(null, [{ line: "PATH-NWK", stop: "Newark" }]), { lat: 40.73, lon: -74.16 });
const subway = weatherLocation(null, [{ line: "N", stop: "Astoria Blvd" }]);
assert.ok(Math.abs(subway.lat - 40.77) < 0.02 && Math.abs(subway.lon + 73.92) < 0.02, JSON.stringify(subway));
const cb = { abc: { lat: 40.6821, lon: -73.9772 } };
assert.deepEqual(weatherLocation(null, [{ line: "CITIBIKE", stop: '{"slots":[null,{"id":"abc"}]}' }], cb), { lat: 40.68, lon: -73.98 });
assert.deepEqual(weatherLocation(null, [{ line: "DRIVING", stop: "{}" }, { line: "PATH-NWK", stop: "Newark" }]).lon, -74.16); // skips driving
assert.deepEqual(weatherLocation({ lat: null, lon: null }, []), D);
assert.deepEqual(weatherLocation(null, [{ line: "N", stop: "Nowhere" }]), D);
console.log("weatherLocation: all checks passed");
