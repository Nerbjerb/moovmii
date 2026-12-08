// Commands to the moovmii Android app ("shell") that hosts the web app.
// App version 1.1+ adds "moovmiiShell/<n>" to its user agent and intercepts
// moovmii-shell:// links, so setting one never navigates the page.
// In a normal browser or the older app these are no-ops.

export function shellApiVersion(): number {
  const m = typeof navigator !== "undefined" ? navigator.userAgent.match(/moovmiiShell\/(\d+)/) : null;
  return m ? Number(m[1]) : 0;
}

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
