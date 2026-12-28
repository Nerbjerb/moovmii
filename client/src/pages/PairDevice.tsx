import { useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { QRCodeSVG } from "qrcode.react";
import { Smartphone, Tablet } from "lucide-react";
import { getDeviceId } from "@/lib/deviceId";
import moovmiiLogo from "@assets/moovmii logo v2 (White).png";

// Tablet pairing screen. Shown after the native WiFi step while the device is
// unpaired: it registers the device, displays a 6-digit code + QR, auto-refreshes
// the code before it expires, and polls until a phone claims it — then advances
// to the kiosk. It also offers setup on the tablet itself (pages/TabletSetup.tsx).
const font = { fontFamily: "Helvetica, Arial, sans-serif" };
const scaleMap: Record<string, number> = { "800x480": 1, "1024x600": 1.25, "1280x800": 1.6, "1920x1080": 2.25 };
const TOKEN_KEY = "moovmii_device_token";
const PAIR_WEB_URL = "https://app.moovmii.com/pair"; // QR deep-link target (phone)
// URL shown for manual entry. pair.moovmii.com (a planned forward to
// app.moovmii.com/pair) does not resolve yet, so show the address that works.
const PAIR_DISPLAY_URL = "app.moovmii.com/pair";

export default function PairDevice() {
  const [, setLocation] = useLocation();
  const [kioskScale] = useState(() => scaleMap[localStorage.getItem("kioskResolution") || "800x480"] || 1);
  const [code, setCode] = useState<string | null>(null);
  const tokenRef = useRef<string | null>(localStorage.getItem(TOKEN_KEY));

  // Make sure this device is registered and we hold its token.
  async function ensureToken(): Promise<string | null> {
    if (tokenRef.current) return tokenRef.current;
    const reg = await fetch("/api/devices/register", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ deviceId: getDeviceId() }),
    }).then((r) => r.json()).catch(() => null);
    if (reg?.deviceToken) {
      tokenRef.current = reg.deviceToken;
      localStorage.setItem(TOKEN_KEY, reg.deviceToken);
      return reg.deviceToken;
    }
    // Device exists server-side but we lost the token — re-provision with a fresh id.
    if (reg?.registered) {
      const fresh = crypto.randomUUID();
      localStorage.setItem("deviceId", fresh);
      const reg2 = await fetch("/api/devices/register", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ deviceId: fresh }),
      }).then((r) => r.json()).catch(() => null);
      if (reg2?.deviceToken) {
        tokenRef.current = reg2.deviceToken;
        localStorage.setItem(TOKEN_KEY, reg2.deviceToken);
        return reg2.deviceToken;
      }
    }
    return null;
  }

  async function requestCode(token: string): Promise<number> {
    const res = await fetch("/api/devices/pairing-code", {
      method: "POST", headers: { "x-device-token": token },
    }).then((r) => r.json()).catch(() => null);
    if (res?.code) {
      setCode(res.code);
      const ms = new Date(res.expiresAt).getTime() - Date.now();
      return Math.max(30_000, ms - 30_000); // refresh ~30s before expiry
    }
    return 60_000;
  }

  useEffect(() => {
    let alive = true;
    let refreshTimer: ReturnType<typeof setTimeout>;
    let pollTimer: ReturnType<typeof setTimeout>;

    (async () => {
      const token = await ensureToken();
      if (!alive || !token) return;

      const scheduleRefresh = async () => {
        const nextMs = await requestCode(token);
        if (!alive) return;
        refreshTimer = setTimeout(scheduleRefresh, nextMs);
      };
      await scheduleRefresh();

      // Advance to the kiosk only once setup actually produces/updates config
      // (configVersion increases past where it was when this screen opened).
      // This way re-opening "Set up device" on an already-paired device stays
      // here instead of bouncing straight back to the kiosk.
      let baseline: number | null = null;
      const poll = async () => {
        const st = await fetch("/api/device/state", { headers: { "x-device-token": token } })
          .then((r) => r.json()).catch(() => null);
        if (!alive) return;
        if (st) {
          const v = st.configVersion ?? 0;
          if (baseline === null) baseline = v;
          else if (v > baseline) { setLocation("/"); return; }
        }
        pollTimer = setTimeout(poll, 3000);
      };
      pollTimer = setTimeout(poll, 3000);
    })();

    return () => { alive = false; clearTimeout(refreshTimer); clearTimeout(pollTimer); };
  }, []);

  // Use ?pair= (not ?code=) so it doesn't collide with Supabase OAuth's ?code=.
  const qrValue = code ? `${PAIR_WEB_URL}?pair=${code}` : PAIR_WEB_URL;

  return (
    <div className="min-h-screen bg-black flex flex-col items-center justify-center p-8 fullscreen-wrapper">
      <div className="relative fullscreen-container" style={{ transform: `scale(${kioskScale})`, transformOrigin: "center center" }}>
        <main className="bg-black relative" style={{ width: "800px", height: "480px", overflow: "hidden" }}>
          <div style={{ ...font, fontSize: "24px", fontWeight: 700, color: "#ffffff", padding: "16px 0 12px", textAlign: "center" }}>Set Up Your moovmii</div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: "16px", padding: "0 20px", height: "372px", boxSizing: "border-box" }}>
            {/* Left: on a phone, by QR or code */}
            <div style={{ ...font, borderRadius: "16px", backgroundColor: "#2D2C31", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: "10px", padding: "14px", textAlign: "center", color: "#fff" }}>
              <div style={{ backgroundColor: "#ffffff", padding: "9px", borderRadius: "8px", lineHeight: 0 }}>
                <QRCodeSVG value={qrValue} size={138} level="M" />
              </div>
              <div style={{ fontSize: "19px", fontWeight: 700, display: "flex", alignItems: "center", gap: "8px" }}><Smartphone style={{ width: 21, height: 21 }} /> On Your Phone</div>
              <div style={{ fontSize: "14px", color: "#c8c8c8", lineHeight: 1.4 }}>Scan the code, or go to {PAIR_DISPLAY_URL} and enter</div>
              <div style={{ fontSize: "34px", fontWeight: 700, letterSpacing: "2px", lineHeight: 1 }} data-testid="text-pair-code">
                {code ? `${code.slice(0, 3)} ${code.slice(3)}` : "––– –––"}
              </div>
            </div>
            {/* Right: on the tablet itself */}
            <div style={{ ...font, borderRadius: "16px", backgroundColor: "#2D2C31", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: "14px", padding: "14px", textAlign: "center", color: "#fff" }}>
              <Tablet style={{ width: 84, height: 84 }} strokeWidth={1.5} />
              <div style={{ fontSize: "19px", fontWeight: 700 }}>On This Screen</div>
              <div style={{ fontSize: "14px", color: "#c8c8c8", lineHeight: 1.4, maxWidth: "270px" }}>Answer the same questions here by tapping. Nothing to scan.</div>
              <button onClick={() => setLocation("/setup-here")} data-testid="button-setup-here"
                style={{ ...font, height: "46px", padding: "0 26px", borderRadius: "23px", border: "none", backgroundColor: "#fff", color: "#000", fontSize: "17px", fontWeight: 700, cursor: "pointer" }}>Set Up Here</button>
            </div>
          </div>

          {/* Bottom: logo */}
          <div className="absolute bottom-[12px] left-0 right-0 flex justify-center">
            <img src={moovmiiLogo} alt="moovmii" style={{ height: "16px", width: "auto" }} />
          </div>
        </main>
      </div>
    </div>
  );
}
