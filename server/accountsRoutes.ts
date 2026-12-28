// Accounts, devices, and pairing routes (phone + tablet).
// Phone requests use requireAuth (Supabase user token, Authorization: Bearer).
// Tablet requests use requireDevice (device token, X-Device-Token header).
import type { Express, Request, Response, NextFunction } from "express";
import crypto from "crypto";
import { and, eq, gt, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import { db, pool } from "./db";
import { requireAuth } from "./auth";
import {
  devices, pairingCodes,
  deviceSettings, deviceOnboarding, deviceFavorites, devicePreferences, deviceTiles, deviceEditSessions,
} from "@shared/authSchema";
import { MAX_ITEMS } from "@shared/tileLayout";
import { sanitizeExtra } from "@shared/deviceExtra";

// Database changes for editing on a phone (same statements as
// migrations/0004_phone_edit.sql). Additive and safe to repeat, so the server
// applies them at startup and a deploy never runs ahead of the database.
export async function ensurePhoneEditSchema() {
  await pool.query(`ALTER TABLE device_settings ADD COLUMN IF NOT EXISTS extra jsonb`);
  await pool.query(`CREATE TABLE IF NOT EXISTS device_edit_sessions (
    id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
    device_id varchar NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    code varchar NOT NULL UNIQUE,
    code_expires_at timestamptz NOT NULL,
    token_hash text UNIQUE,
    token_expires_at timestamptz,
    last_seen_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS device_edit_sessions_device_idx ON device_edit_sessions (device_id)`);
}

// Full config for a device (by internal uuid). Shape mirrors the kiosk's needs.
async function loadDeviceConfig(deviceUuid: string) {
  const [dev] = await db.select().from(devices).where(eq(devices.id, deviceUuid)).limit(1);
  if (!dev) return null;
  const [settings] = await db.select().from(deviceSettings).where(eq(deviceSettings.deviceId, deviceUuid)).limit(1);
  const [onboarding] = await db.select().from(deviceOnboarding).where(eq(deviceOnboarding.deviceId, deviceUuid)).limit(1);
  const favorites = await db
    .select({ line: deviceFavorites.line, stop: deviceFavorites.stop, direction: deviceFavorites.direction, position: deviceFavorites.position })
    .from(deviceFavorites).where(eq(deviceFavorites.deviceId, deviceUuid)).orderBy(deviceFavorites.position);
  const preferences = await db
    .select({ row: devicePreferences.row, line: devicePreferences.line, stop: devicePreferences.stop, direction: devicePreferences.direction })
    .from(devicePreferences).where(eq(devicePreferences.deviceId, deviceUuid)).orderBy(devicePreferences.row);
  // Ordered tile list; non-empty means this device uses the tile display.
  const tiles = await db
    .select({ position: deviceTiles.position, line: deviceTiles.line, stop: deviceTiles.stop, direction: deviceTiles.direction })
    .from(deviceTiles).where(eq(deviceTiles.deviceId, deviceUuid)).orderBy(deviceTiles.position);
  return {
    device: { id: dev.id, deviceId: dev.deviceId, name: dev.name, pairedAt: dev.pairedAt },
    configVersion: dev.configVersion,
    settings: settings
      ? { temperatureUnit: settings.temperatureUnit, clockFormat: settings.clockFormat, transportRows: settings.transportRows }
      : null,
    extra: (settings?.extra ?? {}) as Record<string, unknown>,
    onboarding: onboarding
      ? { locationType: onboarding.locationType, otherLabel: onboarding.otherLabel, address: onboarding.address, lat: onboarding.lat, lon: onboarding.lon, modes: onboarding.modes, completedAt: onboarding.completedAt }
      : null,
    favorites,
    preferences,
    tiles,
  };
}

// --- tablet auth: a device presents its token ---
export async function requireDevice(req: Request, res: Response, next: NextFunction) {
  try {
    const token = (req.header("x-device-token") || "").trim();
    if (!token) return res.status(401).json({ error: "Missing device token" });
    const rows = await db.select().from(devices).where(eq(devices.deviceToken, token)).limit(1);
    if (!rows[0]) return res.status(401).json({ error: "Unknown device" });
    req.device = rows[0];
    // best-effort last-seen touch
    db.update(devices).set({ lastSeenAt: new Date() }).where(eq(devices.id, rows[0].id)).catch(() => {});
    next();
  } catch (e) {
    console.error("[device-auth] error:", e);
    res.status(500).json({ error: "Device auth failed" });
  }
}

// Pairing codes: 6-digit numeric (easy to read/type), single-use, 10-min TTL.
const genCode = () => String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
const genDeviceToken = () => crypto.randomBytes(32).toString("base64url");
const PAIR_TTL_MS = 10 * 60 * 1000;


// ---- Edit on phone: tokens, presence, guess limiting ----
const EDIT_TOKEN_TTL_MS = 2 * 60 * 60 * 1000; // an edit pass works for 2 hours
const EDIT_PRESENCE_MS = 45 * 1000;           // phone counts as "editing now" if seen this recently
const hashToken = (t: string) => crypto.createHash("sha256").update(t).digest("hex");

declare global {
  namespace Express {
    interface Request {
      editDeviceId?: string;  // set by requireEdit: the device this phone may edit
      editSessionId?: string;
    }
  }
}

// Phone auth for editing: a token obtained by entering the tablet's code.
async function requireEdit(req: Request, res: Response, next: NextFunction) {
  try {
    const token = (req.header("x-edit-token") || "").trim();
    if (!token) return res.status(401).json({ error: "Missing edit token" });
    const [row] = await db.select().from(deviceEditSessions)
      .where(and(eq(deviceEditSessions.tokenHash, hashToken(token)), gt(deviceEditSessions.tokenExpiresAt, new Date()))).limit(1);
    if (!row) return res.status(401).json({ error: "This editing session has ended" });
    req.editDeviceId = row.deviceId;
    req.editSessionId = row.id;
    db.update(deviceEditSessions).set({ lastSeenAt: new Date() }).where(eq(deviceEditSessions.id, row.id)).catch(() => {});
    next();
  } catch (e) {
    console.error("[edit-auth] error:", e);
    res.status(500).json({ error: "Edit auth failed" });
  }
}

const clientIp = (req: Request) => String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || req.ip || "unknown";
const claimFails = new Map<string, { count: number; resetAt: number }>();
const CLAIM_MAX_FAILS = 10;
const CLAIM_WINDOW_MS = 10 * 60 * 1000;
function claimBlocked(ip: string) {
  const f = claimFails.get(ip);
  if (f && f.resetAt < Date.now()) { claimFails.delete(ip); return false; }
  return !!f && f.count >= CLAIM_MAX_FAILS;
}
function claimFailed(ip: string) {
  if (claimFails.size > 5000) claimFails.clear();
  const f = claimFails.get(ip);
  if (!f || f.resetAt < Date.now()) claimFails.set(ip, { count: 1, resetAt: Date.now() + CLAIM_WINDOW_MS });
  else f.count++;
}

// Partial config write shared by the account route, the tablet's own upload and
// phone editing. settings/extra/onboarding merge (only provided fields change);
// favorites/preferences/tiles replace the whole list. Values are validated here
// because phone editing accepts them from anyone holding the tablet's code.
const isStr = (v: unknown, max: number) => typeof v === "string" && v.length > 0 && v.length <= max;
const validItem = (t: any) => t && isStr(t.line, 80) && isStr(t.stop, 800) && isStr(t.direction, 120);
async function writeDeviceConfig(deviceUuid: string, body: any, opts: { fromTablet?: boolean } = {}) {
  const { name, settings, extra, onboarding, favorites, preferences, tiles } = body || {};
  await db.transaction(async (tx) => {
    if (name !== undefined) {
      await tx.update(devices).set({ name: String(name ?? "").trim().slice(0, 60) || null }).where(eq(devices.id, deviceUuid));
    }
    const set: Record<string, any> = {};
    if (settings && typeof settings === "object") {
      if (["fahrenheit", "celsius"].includes(settings.temperatureUnit)) set.temperatureUnit = settings.temperatureUnit;
      if (["12hr", "24hr"].includes(settings.clockFormat)) set.clockFormat = settings.clockFormat;
      if ([2, 3, 4].includes(settings.transportRows)) set.transportRows = settings.transportRows;
    }
    if (extra && typeof extra === "object") {
      const clean = sanitizeExtra(extra, !!opts.fromTablet);
      if (Object.keys(clean).length) {
        const [cur] = await tx.select({ extra: deviceSettings.extra }).from(deviceSettings).where(eq(deviceSettings.deviceId, deviceUuid)).limit(1);
        set.extra = { ...(cur?.extra ?? {}), ...clean };
      }
    }
    if (Object.keys(set).length) {
      await tx.insert(deviceSettings).values({ deviceId: deviceUuid, ...set })
        .onConflictDoUpdate({ target: deviceSettings.deviceId, set: { ...set, updatedAt: new Date() } });
    }
    if (onboarding && typeof onboarding === "object") {
      const ob: Record<string, any> = {};
      for (const k of ["locationType", "otherLabel", "address", "lat", "lon", "modes"] as const) {
        if (onboarding[k] !== undefined) ob[k] = onboarding[k];
      }
      if (onboarding.completedAt !== undefined) ob.completedAt = onboarding.completedAt ? new Date(onboarding.completedAt) : null;
      if (Object.keys(ob).length) {
        await tx.insert(deviceOnboarding).values({ deviceId: deviceUuid, ...ob })
          .onConflictDoUpdate({ target: deviceOnboarding.deviceId, set: { ...ob, updatedAt: new Date() } });
      }
    }
    if (Array.isArray(favorites)) {
      await tx.delete(deviceFavorites).where(eq(deviceFavorites.deviceId, deviceUuid));
      // The pool is unique per line + stop + direction
      const seen = new Set<string>();
      const kept = favorites.filter(validItem).filter((f: any) => {
        const k = `${f.line}|${f.stop}|${f.direction}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
      if (kept.length) {
        await tx.insert(deviceFavorites).values(kept.map((f: any, i: number) => ({
          deviceId: deviceUuid, line: f.line, stop: f.stop, direction: f.direction, position: i,
        })));
      }
    }
    if (Array.isArray(preferences)) {
      await tx.delete(devicePreferences).where(eq(devicePreferences.deviceId, deviceUuid));
      const rows = new Set<number>();
      const kept = preferences.filter(validItem).filter((p: any) => {
        if (!Number.isInteger(p.row) || rows.has(p.row)) return false;
        rows.add(p.row);
        return true;
      });
      if (kept.length) {
        await tx.insert(devicePreferences).values(kept.map((p: any) => ({
          deviceId: deviceUuid, row: p.row, line: p.line, stop: p.stop, direction: p.direction,
        })));
      }
    }
    if (Array.isArray(tiles)) {
      await tx.delete(deviceTiles).where(eq(deviceTiles.deviceId, deviceUuid));
      const kept = tiles.filter(validItem).slice(0, MAX_ITEMS);
      if (kept.length) {
        await tx.insert(deviceTiles).values(kept.map((t: any, i: number) => ({
          deviceId: deviceUuid, position: i, line: t.line, stop: t.stop, direction: t.direction,
        })));
      }
    }
    await tx.update(devices).set({ configVersion: sql`${devices.configVersion} + 1` }).where(eq(devices.id, deviceUuid));
  });
}

export function registerAccountRoutes(app: Express) {
  // ---- Phone (Supabase-authenticated) ----

  // Who am I (creates the account on first sign-in).
  app.get("/api/me", requireAuth, (req, res) => res.json({ account: req.account }));

  // My paired devices.
  app.get("/api/me/devices", requireAuth, async (req, res) => {
    const rows = await db
      .select({
        id: devices.id, deviceId: devices.deviceId, name: devices.name,
        pairedAt: devices.pairedAt, lastSeenAt: devices.lastSeenAt,
      })
      .from(devices)
      .where(eq(devices.accountId, req.account!.id));
    res.json({ devices: rows });
  });

  // Claim a pairing code shown on a tablet → bind that device to my account.
  app.post("/api/pair", requireAuth, async (req, res) => {
    const code = String(req.body?.code || "").trim().toUpperCase();
    if (!code) return res.status(400).json({ error: "code required" });
    const name = String(req.body?.name || "").trim() || null;
    try {
      const result = await db.transaction(async (tx) => {
        // Atomically consume the code only if valid (unused + unexpired).
        const claimed = await tx
          .update(pairingCodes)
          .set({ consumedAt: new Date() })
          .where(and(eq(pairingCodes.code, code), isNull(pairingCodes.consumedAt), gt(pairingCodes.expiresAt, new Date())))
          .returning({ deviceId: pairingCodes.deviceId });

        if (!claimed[0]) {
          // Resume path: the code is already used (or expired), but if it still
          // points to a device THIS account owns, treat re-entry as idempotent
          // success — the user dropped out of setup and is retrying. Codes stay
          // single-use against other accounts (no claiming a device that isn't
          // yours).
          const [existing] = await tx
            .select({ deviceId: pairingCodes.deviceId })
            .from(pairingCodes).where(eq(pairingCodes.code, code)).limit(1);
          if (existing) {
            const [dev] = await tx.select().from(devices).where(eq(devices.id, existing.deviceId)).limit(1);
            if (dev && dev.accountId === req.account!.id) {
              return { ok: true as const, device: { id: dev.id, deviceId: dev.deviceId, name: dev.name } };
            }
          }
          return { ok: false as const };
        }

        const [device] = await tx
          .update(devices)
          .set({ accountId: req.account!.id, name: name ?? undefined, pairedAt: new Date() })
          .where(eq(devices.id, claimed[0].deviceId))
          .returning({ id: devices.id, deviceId: devices.deviceId, name: devices.name });
        return { ok: true as const, device };
      });
      if (!result.ok) return res.status(400).json({ error: "Invalid, expired, or already-used code" });
      res.json({ paired: true, device: result.device });
    } catch (e) {
      console.error("[pair] error:", e);
      res.status(500).json({ error: "Pairing failed" });
    }
  });

  // ---- Tablet ----

  // Register on first boot. Idempotent: issues a device token only on creation
  // (re-registering an existing deviceId does not re-expose the token).
  app.post("/api/devices/register", async (req, res) => {
    const deviceId = String(req.body?.deviceId || "").trim();
    if (!deviceId) return res.status(400).json({ error: "deviceId required" });
    const existing = await db.select().from(devices).where(eq(devices.deviceId, deviceId)).limit(1);
    if (existing[0]) {
      return res.json({ deviceId, registered: true, paired: !!existing[0].accountId });
    }
    const deviceToken = genDeviceToken();
    await db.insert(devices).values({ deviceId, deviceToken });
    res.json({ deviceId, deviceToken, registered: true, paired: false });
  });

  // Request a fresh pairing code to display (device-token auth). One active code
  // per device — old codes are cleared first.
  app.post("/api/devices/pairing-code", requireDevice, async (req, res) => {
    await db.delete(pairingCodes).where(eq(pairingCodes.deviceId, req.device!.id));
    let code = genCode();
    for (let i = 0; i < 5; i++) {
      const clash = await db.select().from(pairingCodes).where(eq(pairingCodes.code, code)).limit(1);
      if (!clash[0]) break;
      code = genCode();
    }
    const expiresAt = new Date(Date.now() + PAIR_TTL_MS);
    await db.insert(pairingCodes).values({ code, deviceId: req.device!.id, expiresAt });
    res.json({ code, expiresAt });
  });

  // Poll ownership + config version (device-token auth). The tablet waits here
  // until it's claimed, then re-fetches config whenever configVersion changes.
  // editActive: a phone holding an edit token has been seen in the last 45s.
  app.get("/api/device/state", requireDevice, async (req, res) => {
    let editActive = false;
    try {
      const [live] = await db.select({ id: deviceEditSessions.id }).from(deviceEditSessions)
        .where(and(
          eq(deviceEditSessions.deviceId, req.device!.id), isNotNull(deviceEditSessions.tokenHash),
          gt(deviceEditSessions.tokenExpiresAt, new Date()), gt(deviceEditSessions.lastSeenAt, new Date(Date.now() - EDIT_PRESENCE_MS)),
        )).limit(1);
      editActive = !!live;
    } catch {}
    res.json({
      deviceId: req.device!.deviceId,
      name: req.device!.name,
      paired: !!req.device!.accountId,
      configVersion: req.device!.configVersion,
      editActive,
    });
  });

  // Tablet reads its own full config (device-token auth).
  app.get("/api/device/config", requireDevice, async (req, res) => {
    res.json(await loadDeviceConfig(req.device!.id));
  });

  // ---- Config read/write for a device the signed-in user owns ----

  // Resolve a device the account owns, else 404 (don't leak existence).
  const ownedDevice = async (req: Request, res: Response) => {
    const [dev] = await db.select().from(devices).where(eq(devices.id, req.params.id)).limit(1);
    if (!dev || dev.accountId !== req.account!.id) {
      res.status(404).json({ error: "Device not found" });
      return null;
    }
    return dev;
  };

  app.get("/api/devices/:id/config", requireAuth, async (req, res) => {
    const dev = await ownedDevice(req, res);
    if (!dev) return;
    res.json(await loadDeviceConfig(dev.id));
  });

  // Partial write: any of { name, settings, extra, onboarding, favorites, preferences, tiles }.
  // See writeDeviceConfig. Bumps configVersion so the tablet re-fetches.
  app.put("/api/devices/:id/config", requireAuth, async (req, res) => {
    const dev = await ownedDevice(req, res);
    if (!dev) return;
    try {
      await writeDeviceConfig(dev.id, req.body);
      res.json(await loadDeviceConfig(dev.id));
    } catch (e) {
      console.error("[config put] error:", e);
      res.status(500).json({ error: "Save failed" });
    }
  });

  // ---- Edit on phone ----
  // The tablet uploads what it currently shows, then displays a short code + QR.
  // A phone that enters the code gets a temporary token for this one tablet
  // (no account), and edits its config through /api/edit/*.

  // Tablet uploads its own config (device-token auth) so the server matches the
  // screen before a phone starts editing: settings changed on the tablet itself
  // are only stored on the tablet until this runs.
  app.put("/api/device/config", requireDevice, async (req, res) => {
    try {
      // onboarding: sent only when setup was done on the tablet itself
      const { settings, extra, favorites, preferences, tiles, onboarding } = req.body || {};
      await writeDeviceConfig(req.device!.id, { settings, extra, favorites, preferences, tiles, onboarding }, { fromTablet: true });
      const [dev] = await db.select({ v: devices.configVersion }).from(devices).where(eq(devices.id, req.device!.id)).limit(1);
      res.json({ configVersion: dev?.v ?? 0 });
    } catch (e) {
      console.error("[device config put] error:", e);
      res.status(500).json({ error: "Save failed" });
    }
  });

  // Tablet asks for an edit code to display. One unclaimed code per device.
  app.post("/api/device/edit-session", requireDevice, async (req, res) => {
    const now = new Date();
    // Drop this device's unclaimed codes, and anything fully expired.
    await db.delete(deviceEditSessions).where(and(eq(deviceEditSessions.deviceId, req.device!.id), isNull(deviceEditSessions.tokenHash)));
    await db.delete(deviceEditSessions).where(and(
      lt(deviceEditSessions.codeExpiresAt, now),
      or(isNull(deviceEditSessions.tokenExpiresAt), lt(deviceEditSessions.tokenExpiresAt, now)),
    ));
    for (let i = 0; i < 6; i++) {
      const code = genCode();
      const expiresAt = new Date(Date.now() + PAIR_TTL_MS);
      try {
        await db.insert(deviceEditSessions).values({ code, deviceId: req.device!.id, codeExpiresAt: expiresAt });
        return res.json({ code, expiresAt });
      } catch { /* code already in use; try another */ }
    }
    res.status(500).json({ error: "Could not create a code" });
  });

  // Tablet ends phone editing (every code and token for this device).
  app.delete("/api/device/edit-session", requireDevice, async (req, res) => {
    await db.delete(deviceEditSessions).where(eq(deviceEditSessions.deviceId, req.device!.id));
    res.json({ ended: true });
  });

  // Phone trades a code for an edit token. Codes are 6 digits, so wrong guesses
  // are limited per address.
  app.post("/api/edit/claim", async (req, res) => {
    const ip = clientIp(req);
    if (claimBlocked(ip)) return res.status(429).json({ error: "Too many tries. Wait a few minutes and try again." });
    const code = String(req.body?.code || "").replace(/\D/g, "");
    if (code.length !== 6) { claimFailed(ip); return res.status(400).json({ error: "Enter the 6-digit code shown on the tablet" }); }
    try {
      const token = genDeviceToken();
      const [row] = await db.select().from(deviceEditSessions)
        .where(and(eq(deviceEditSessions.code, code), isNull(deviceEditSessions.tokenHash), gt(deviceEditSessions.codeExpiresAt, new Date()))).limit(1);
      if (!row) { claimFailed(ip); return res.status(400).json({ error: "That code is not valid or has expired. Check the tablet for a new one." }); }
      // Claim it only if still unclaimed; the code is retired so it can be reused later.
      const claimed = await db.update(deviceEditSessions)
        .set({ tokenHash: hashToken(token), tokenExpiresAt: new Date(Date.now() + EDIT_TOKEN_TTL_MS), lastSeenAt: new Date(), code: `used-${row.id}` })
        .where(and(eq(deviceEditSessions.id, row.id), isNull(deviceEditSessions.tokenHash)))
        .returning({ id: deviceEditSessions.id });
      if (!claimed[0]) { claimFailed(ip); return res.status(400).json({ error: "That code was already used. Check the tablet for a new one." }); }
      res.json({ token });
    } catch (e) {
      console.error("[edit claim] error:", e);
      res.status(500).json({ error: "Could not start editing" });
    }
  });

  // Keeps the "phone is editing" marker alive while the editor page is open.
  app.get("/api/edit/ping", requireEdit, (_req, res) => res.json({ ok: true }));

  app.get("/api/edit/config", requireEdit, async (req, res) => {
    res.json(await loadDeviceConfig(req.editDeviceId!));
  });

  // Phone saves a change. Same partial-write rules as the account route, limited
  // to what the editor offers; tiles keep the display's 2-item minimum.
  app.put("/api/edit/config", requireEdit, async (req, res) => {
    const { name, settings, extra, tiles, onboarding } = req.body || {};
    if (tiles !== undefined && (!Array.isArray(tiles) || tiles.length < 2 || tiles.length > MAX_ITEMS)) {
      return res.status(400).json({ error: `The display needs between 2 and ${MAX_ITEMS} items` });
    }
    const place = onboarding && typeof onboarding === "object"
      ? { locationType: onboarding.locationType, otherLabel: onboarding.otherLabel, address: onboarding.address, lat: onboarding.lat, lon: onboarding.lon }
      : undefined;
    try {
      await writeDeviceConfig(req.editDeviceId!, { name, settings, extra, tiles, onboarding: place });
      res.json(await loadDeviceConfig(req.editDeviceId!));
    } catch (e) {
      console.error("[edit config put] error:", e);
      res.status(500).json({ error: "Save failed" });
    }
  });

  // Phone is done: its token stops working.
  app.delete("/api/edit/session", requireEdit, async (req, res) => {
    await db.delete(deviceEditSessions).where(eq(deviceEditSessions.id, req.editSessionId!));
    res.json({ ended: true });
  });
}
