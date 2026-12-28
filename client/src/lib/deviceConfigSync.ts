import { getDeviceId } from "./deviceId";
import { getSettings, getPreferences, getFavorites, getTiles } from "./localStorageDB";
import { getScreenDimSettings, saveScreenDimSettings } from "./screenDim";
import { getDrivingLocations, saveDrivingLocations } from "./drivingLocations";
import { hasDeviceControls, shellInfo } from "./shell";
import { getOnboardingProfile } from "./onboarding";
import type { DeviceExtra } from "@shared/deviceExtra";

// Device config sync (tablet side). When this device is paired, its config is
// the server's. We mirror the server config into the SAME localStorage keys the
// kiosk already reads, so the kiosk needs no changes and localStorage doubles as
// the offline cache. Unpaired tablets (no device token) keep using localStorage
// as before — zero change for the existing beta units.
const TOKEN_KEY = "moovmii_device_token";
const SYNCED_VERSION_KEY = "moovmii_synced_config_version";
// Set once this tablet has uploaded its own config for phone editing. From then
// on the server copy is trustworthy even if the tablet was never paired to an
// account, so it syncs like a paired one.
const UPLOADED_KEY = "moovmii_config_uploaded";
const COMMUTE_KEY = "commuteTimeToStation";
const PARKING_KEY = "citibike_show_parking";

// True while a phone is editing this tablet (as of the last sync check). The
// kiosk checks for changes every few seconds while this is on.
let editActive = false;
export const isEditActive = () => editActive;

export function getDeviceToken(): string | null {
  try { return localStorage.getItem(TOKEN_KEY); } catch { return null; }
}

// Returns true if local config changed (so the caller can refresh the kiosk).
export async function syncDeviceConfig(): Promise<boolean> {
  const token = getDeviceToken();
  if (!token) return false; // not a paired tablet
  // Setup done on this tablet has not reached the server yet: send it before
  // reading, or the server's older copy would replace it.
  if (localStorage.getItem(SETUP_PENDING_KEY) === "1" && !(await saveSetupToServer())) return false;
  try {
    const stateRes = await fetch("/api/device/state", { headers: { "x-device-token": token } });
    if (!stateRes.ok) return false;
    const state = await stateRes.json();
    editActive = !!state?.editActive;
    if (!state?.paired && localStorage.getItem(UPLOADED_KEY) !== "1") return false;

    const synced = Number(localStorage.getItem(SYNCED_VERSION_KEY) ?? "-1");
    if (state.configVersion === synced) return false; // already up to date

    const cfgRes = await fetch("/api/device/config", { headers: { "x-device-token": token } });
    if (!cfgRes.ok) return false;
    const cfg = await cfgRes.json();
    const id = getDeviceId();

    if (cfg.settings) {
      localStorage.setItem(`kiosk_settings_${id}`, JSON.stringify({
        id: "local", kioskId: id,
        temperatureUnit: cfg.settings.temperatureUnit,
        clockFormat: cfg.settings.clockFormat,
        transportRows: cfg.settings.transportRows,
      }));
    }
    const prefs = (cfg.preferences ?? []).map((p: any) => ({
      id: `${id}-${p.row}`, kioskId: id, row: p.row, stop: p.stop, direction: p.direction, line: p.line,
    }));
    localStorage.setItem(`kiosk_preferences_${id}`, JSON.stringify(prefs));
    const favs = (cfg.favorites ?? []).map((f: any, i: number) => ({
      id: `${id}-fav-${i}`, kioskId: id, line: f.line, stop: f.stop, direction: f.direction,
    }));
    localStorage.setItem(`kiosk_favorites_${id}`, JSON.stringify(favs));

    // Tile display: only devices with a saved tile list get this key, and the
    // kiosk shows the tile screen only when it exists. Row devices never do.
    const tiles = (cfg.tiles ?? []).map((t: any, i: number) => ({
      id: `${id}-tile-${i}`, position: i, line: t.line, stop: t.stop, direction: t.direction,
    }));
    if (tiles.length) localStorage.setItem(`kiosk_tiles_${id}`, JSON.stringify(tiles));
    else localStorage.removeItem(`kiosk_tiles_${id}`);

    applyExtra(cfg.extra);

    localStorage.setItem(SYNCED_VERSION_KEY, String(state.configVersion));
    return true;
  } catch {
    return false; // offline / server down → keep the cached localStorage config
  }
}

// Settings without a server column of their own: each one present in the server
// copy replaces the tablet's; ones the server has never been given are left alone.
function applyExtra(extra: DeviceExtra | null | undefined) {
  if (!extra) return;
  if (extra.screenDim) saveScreenDimSettings({ ...getScreenDimSettings(), ...extra.screenDim });
  if (extra.commuteMinutes !== undefined) localStorage.setItem(COMMUTE_KEY, String(extra.commuteMinutes));
  if (extra.citibikeShowParking !== undefined) localStorage.setItem(PARKING_KEY, String(extra.citibikeShowParking));
  if (extra.drivingLocations) saveDrivingLocations(extra.drivingLocations);
  if (extra.tileSizes) localStorage.setItem(TILE_SIZES_KEY, JSON.stringify(extra.tileSizes));
  if (extra.clockSize !== undefined) localStorage.setItem(CLOCK_SIZE_KEY, String(extra.clockSize));
  if (extra.hiddenTiles) localStorage.setItem(HIDDEN_TILES_KEY, JSON.stringify(extra.hiddenTiles));
}

// Tile display sizes (see DeviceExtra): pinned item sizes and the clock size.
export const TILE_SIZES_KEY = "kiosk_tile_sizes";
export const CLOCK_SIZE_KEY = "kiosk_clock_size";
export const HIDDEN_TILES_KEY = "kiosk_hidden_tiles";
export function getHiddenTiles(): string[] {
  try { const v = JSON.parse(localStorage.getItem(HIDDEN_TILES_KEY) || "[]"); return Array.isArray(v) ? v.filter((k) => typeof k === "string") : []; } catch { return []; }
}
export function getTileSizes(): Record<string, 1 | 2 | 3> {
  try { return JSON.parse(localStorage.getItem(TILE_SIZES_KEY) || "{}") || {}; } catch { return {}; }
}
export function getClockSize(): 0 | 1 | 2 | 3 | 6 {
  const n = Number(localStorage.getItem(CLOCK_SIZE_KEY));
  return n === 1 || n === 2 || n === 3 || n === 6 ? n : 0;
}

// Register this tablet if it has no token yet (tablets set up before accounts
// existed never needed one). Returns null when it can't be done here.
async function ensureDeviceToken(): Promise<string | null> {
  const existing = getDeviceToken();
  if (existing) return existing;
  const reg = await fetch("/api/devices/register", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ deviceId: getDeviceId() }),
  }).then((r) => r.json()).catch(() => null);
  if (reg?.deviceToken) {
    localStorage.setItem(TOKEN_KEY, reg.deviceToken);
    return reg.deviceToken;
  }
  return null;
}

export type EditCode = { code: string; expiresAt: string };
export type EditStartResult = { ok: true; token: string; edit: EditCode } | { ok: false; reason: "offline" | "needs-setup" };

// Send this tablet's own copy of its config to the server.
async function uploadLocalConfig(token: string, onboarding?: Record<string, unknown>): Promise<Response> {
  const id = getDeviceId();
  const st = getSettings(id);
  const commute = localStorage.getItem(COMMUTE_KEY);
  const extra: DeviceExtra = {
      screenDim: getScreenDimSettings(),
      commuteMinutes: commute !== null ? parseInt(commute, 10) || 0 : 0,
      citibikeShowParking: localStorage.getItem(PARKING_KEY) === "true",
      drivingLocations: getDrivingLocations(id),
      tileSizes: getTileSizes(),
      clockSize: getClockSize(),
      hiddenTiles: getHiddenTiles(),
      device: { controls: hasDeviceControls(), app: shellInfo().versionName || "" },
    };
  const item = (x: { line: string; stop: string; direction: string }) => ({ line: x.line, stop: x.stop, direction: x.direction });
    return fetch("/api/device/config", {
      method: "PUT", headers: { "content-type": "application/json", "x-device-token": token },
      body: JSON.stringify({
        settings: { temperatureUnit: st.temperatureUnit, clockFormat: st.clockFormat, transportRows: st.transportRows },
        extra,
        favorites: getFavorites(id).map(item),
        preferences: getPreferences(id).map((p) => ({ row: p.row, ...item(p) })),
        tiles: getTiles(id).map(item),
        ...(onboarding ? { onboarding } : {}),
      }),
    });
}

// After first-time setup done on the tablet itself: the tablet's storage already
// holds the result; this gives the server the same (with the address, which sets
// the weather location) so phone editing works later. If it cannot be reached
// now, it is retried at the next sync.
const SETUP_PENDING_KEY = "moovmii_setup_pending";
export async function saveSetupToServer(): Promise<boolean> {
  localStorage.setItem(SETUP_PENDING_KEY, "1");
  try {
    const token = await ensureDeviceToken();
    if (!token) return false;
    const o = getOnboardingProfile();
    const up = await uploadLocalConfig(token, {
      locationType: o.locationType ?? null, otherLabel: o.otherLabel ?? null, address: o.address ?? null,
      lat: o.lat ?? null, lon: o.lon ?? null, modes: o.modes ?? [], completedAt: new Date().toISOString(),
    });
    if (!up.ok) return false;
    const { configVersion } = await up.json();
    localStorage.setItem(UPLOADED_KEY, "1");
    localStorage.setItem(SYNCED_VERSION_KEY, String(configVersion));
    localStorage.removeItem(SETUP_PENDING_KEY);
    return true;
  } catch {
    return false;
  }
}

// After a change made on the tablet's own settings screens: keep the server copy
// in step, for tablets that already sync with it. Best effort; the tablet's
// localStorage stays the working copy either way.
export async function pushLocalConfig(): Promise<void> {
  const token = getDeviceToken();
  if (!token || localStorage.getItem(SYNCED_VERSION_KEY) === null) return;
  try {
    const up = await uploadLocalConfig(token);
    if (!up.ok) return;
    const { configVersion } = await up.json();
    localStorage.setItem(SYNCED_VERSION_KEY, String(configVersion));
  } catch {}
}

// Start "Edit on phone": make the server match this tablet, then get a code for
// a phone to enter. Settings changed on the tablet itself live only on the
// tablet, so they are uploaded first; otherwise the phone would show (and then
// write back) older values.
export async function startPhoneEdit(): Promise<EditStartResult> {
  let token: string | null;
  try { token = await ensureDeviceToken(); } catch { return { ok: false, reason: "offline" }; }
  if (!token) return { ok: false, reason: navigator.onLine === false ? "offline" : "needs-setup" };
  try {
    await syncDeviceConfig(); // take any phone setup we haven't pulled yet before uploading
    const up = await uploadLocalConfig(token);
    if (up.status === 401) return { ok: false, reason: "needs-setup" };
    if (!up.ok) return { ok: false, reason: "offline" };
    const { configVersion } = await up.json();
    localStorage.setItem(UPLOADED_KEY, "1");
    localStorage.setItem(SYNCED_VERSION_KEY, String(configVersion));
    const edit = await requestEditCode(token);
    return edit ? { ok: true, token, edit } : { ok: false, reason: "offline" };
  } catch {
    return { ok: false, reason: "offline" };
  }
}

export async function requestEditCode(token: string): Promise<EditCode | null> {
  const res = await fetch("/api/device/edit-session", { method: "POST", headers: { "x-device-token": token } }).catch(() => null);
  if (!res?.ok) return null;
  const j = await res.json();
  return j?.code ? { code: j.code, expiresAt: j.expiresAt } : null;
}

// Has a phone entered the code yet?
export async function checkEditActive(token: string): Promise<boolean> {
  const st = await fetch("/api/device/state", { headers: { "x-device-token": token } }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  editActive = !!st?.editActive;
  return editActive;
}

// Stop phone editing from the tablet: every code and phone pass stops working.
export async function endPhoneEdit(): Promise<void> {
  const token = getDeviceToken();
  editActive = false;
  if (!token) return;
  await fetch("/api/device/edit-session", { method: "DELETE", headers: { "x-device-token": token } }).catch(() => {});
}
