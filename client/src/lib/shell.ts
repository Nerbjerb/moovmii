// Commands to the moovmii Android app ("shell") that hosts the web app.
// App version 1.1+ adds a marker to its user agent and intercepts
// moovmii-shell:// links, so setting one never navigates the page.
// In a normal browser or the older app these are no-ops.
//
// Marker: "moovmiiShell/<api>" (app 1.1), and from app 1.2
// "moovmiiShell/<api> (<versionName>; <versionCode>; owner|user)", where owner
// means the app is Device Owner and installs updates without a prompt.

export type ShellInfo = {
  api: number;          // 0 = not the moovmii app, or app 1.0
  versionName: string;  // "" when unknown
  versionCode: number;
  owner: boolean;
  /** Running in the tablet's bundled browser engine at all (any app version)? Best guess for 1.0. */
  looksLikeTablet: boolean;
};

export function shellInfo(): ShellInfo {
  const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
  const m = ua.match(/moovmiiShell\/(\d+)(?: \(([\d.]+); (\d+); (owner|user)\))?/);
  const api = m ? Number(m[1]) : 0;
  return {
    api,
    versionName: m?.[2] ?? (api === 2 ? "1.1" : ""),
    versionCode: m?.[3] ? Number(m[3]) : api === 2 ? 2 : 0,
    owner: m?.[4] === "owner",
    looksLikeTablet: api > 0 || /Android.*Gecko\/.*Firefox\/140/.test(ua),
  };
}

export const shellApiVersion = (): number => shellInfo().api;

/** True when the tablet's app can set real brightness and open its WiFi screen. */
export const hasDeviceControls = (): boolean => shellApiVersion() >= 2;

function send(cmd: string, params: Record<string, string> = {}): void {
  if (!hasDeviceControls()) return;
  const q = new URLSearchParams(params).toString();
  window.location.href = `moovmii-shell://${cmd}${q ? `?${q}` : ""}`;
}

// Brightness: skip repeats, and send at most ~10 per second while a slider moves.
let lastLevel: number | null = null;
let pendingLevel: number | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
export function setDeviceBrightness(level: number): void {
  if (!hasDeviceControls()) return;
  pendingLevel = Math.round(Math.min(1, Math.max(0.01, level)) * 100) / 100;
  if (timer) return;
  const flush = () => {
    timer = null;
    if (pendingLevel === null || pendingLevel === lastLevel) return;
    lastLevel = pendingLevel;
    send("brightness", { level: String(pendingLevel) });
    timer = setTimeout(flush, 100);
  };
  flush();
}

export function openDeviceWifi(): void {
  send("wifi");
}

// --- App updates (app 1.2+) ---
export type ShellRelease = { versionCode: number; versionName: string; tag: string };

export async function fetchLatestShellRelease(): Promise<ShellRelease | null> {
  try {
    const res = await fetch("/api/shell/latest", { cache: "no-store" });
    if (!res.ok) return null;
    const r = (await res.json()) as ShellRelease;
    return r?.versionCode > 0 && r.tag ? r : null;
  } catch {
    return null;
  }
}

/** True when this tablet's app can update itself and a newer release exists. */
export const canSelfUpdate = (latest: ShellRelease | null): latest is ShellRelease => {
  const s = shellInfo();
  return !!latest && s.api >= 3 && s.versionCode > 0 && latest.versionCode > s.versionCode;
};

export function requestShellUpdate(latest: ShellRelease): void {
  if (!canSelfUpdate(latest)) return;
  send("update", { tag: latest.tag, versionCode: String(latest.versionCode) });
}
