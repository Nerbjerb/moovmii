import { useEffect, useRef, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { Monitor, Smartphone, X } from "lucide-react";
import { startPhoneEdit, requestEditCode, checkEditActive } from "@/lib/deviceConfigSync";

// What the gear button does: ask each time, or always go one way. Stored on the
// tablet; also changeable in Settings → General.
export type GearChoice = "ask" | "screen" | "phone";
const CHOICE_KEY = "settingsEditChoice";
export function getGearChoice(): GearChoice {
  const v = localStorage.getItem(CHOICE_KEY);
  return v === "screen" || v === "phone" ? v : "ask";
}
export function setGearChoice(choice: GearChoice): void {
  if (choice === "ask") localStorage.removeItem(CHOICE_KEY);
  else localStorage.setItem(CHOICE_KEY, choice);
}

const font = { fontFamily: "Helvetica, Arial, sans-serif" };
const shade: React.CSSProperties = { position: "absolute", inset: 0, backgroundColor: "rgba(0,0,0,0.94)", zIndex: 200, display: "flex", flexDirection: "column", alignItems: "center" };
const textButton: React.CSSProperties = { ...font, background: "none", border: "none", color: "#b9b9b9", fontSize: "15px", fontWeight: 600, cursor: "pointer", padding: "10px 14px", textDecoration: "underline" };

// Overlay on the 800x480 display, opened by the gear button.
//  - "choose": pick between editing on this screen and editing on a phone.
//  - "phone": shows a QR + code; a phone that scans it can edit this tablet.
// Render it inside the kiosk's <main>.
export default function SettingsLauncher({ view, onView, onClose, onScreen, onPhoneConnected }: {
  view: "choose" | "phone";
  onView: (v: "choose" | "phone") => void;
  onClose: () => void;
  onScreen: () => void;          // user wants the on-screen settings
  onPhoneConnected: () => void;  // a phone entered the code
}) {
  const [remember, setRemember] = useState(false);
  const pick = (choice: "screen" | "phone") => {
    if (remember) setGearChoice(choice);
    if (choice === "screen") onScreen();
    else onView("phone");
  };

  if (view === "choose") {
    const box: React.CSSProperties = { width: "300px", height: "188px", borderRadius: "14px", backgroundColor: "#2D2C31", border: "none", cursor: "pointer", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: "10px" };
    return (
      <div style={shade} data-testid="settings-chooser">
        <CloseButton onClose={onClose} />
        <span style={{ ...font, fontSize: "26px", fontWeight: 700, color: "#fff", marginTop: "44px" }}>Edit Settings</span>
        <div style={{ display: "flex", gap: "24px", marginTop: "30px" }}>
          <button style={box} onClick={() => pick("screen")} data-testid="button-edit-on-screen">
            <Monitor className="w-10 h-10 text-white" />
            <span style={{ ...font, fontSize: "19px", fontWeight: 700, color: "#fff" }}>On This Screen</span>
            <span style={{ ...font, fontSize: "13px", color: "#aaa" }}>Tap through the menus here</span>
          </button>
          <button style={box} onClick={() => pick("phone")} data-testid="button-edit-on-phone">
            <Smartphone className="w-10 h-10 text-white" />
            <span style={{ ...font, fontSize: "19px", fontWeight: 700, color: "#fff" }}>On Your Phone</span>
            <span style={{ ...font, fontSize: "13px", color: "#aaa" }}>Scan a code and edit from there</span>
          </button>
        </div>
        <button onClick={() => setRemember((r) => !r)} style={{ ...font, marginTop: "26px", background: "none", border: "none", cursor: "pointer", display: "flex", alignItems: "center", gap: "12px", padding: "8px 12px" }} data-testid="toggle-remember-choice">
          <span style={{ width: "26px", height: "26px", borderRadius: "6px", border: "2px solid #fff", backgroundColor: remember ? "#fff" : "transparent", color: "#000", fontSize: "18px", fontWeight: 700, lineHeight: "22px", textAlign: "center" }}>{remember ? "✓" : ""}</span>
          <span style={{ fontSize: "16px", fontWeight: 600, color: "#fff" }}>Always do this</span>
        </button>
        <span style={{ ...font, fontSize: "12px", color: "#777", marginTop: "2px" }}>You can change this later in Settings → General</span>
      </div>
    );
  }
  return <PhoneCode onClose={onClose} onScreen={onScreen} onPhoneConnected={onPhoneConnected} />;
}

function CloseButton({ onClose }: { onClose: () => void }) {
  return (
    <button onClick={onClose} aria-label="Close" style={{ position: "absolute", top: "6px", right: "6px", background: "none", border: "none", cursor: "pointer", padding: "14px" }} data-testid="button-close-launcher">
      <X className="w-7 h-7 text-white" />
    </button>
  );
}

function PhoneCode({ onClose, onScreen, onPhoneConnected }: { onClose: () => void; onScreen: () => void; onPhoneConnected: () => void }) {
  const [state, setState] = useState<"loading" | "ready" | "offline" | "needs-setup">("loading");
  const [code, setCode] = useState("");
  const [always, setAlways] = useState(() => getGearChoice() === "phone");
  const connected = useRef(onPhoneConnected);
  connected.current = onPhoneConnected;

  useEffect(() => {
    let alive = true;
    let refreshTimer: ReturnType<typeof setTimeout>;
    let pollTimer: ReturnType<typeof setTimeout>;
    (async () => {
      const started = await startPhoneEdit();
      if (!alive) return;
      if (!started.ok) { setState(started.reason); return; }
      const { token } = started;
      // Codes last 10 minutes; swap in a new one shortly before each expires.
      const show = (edit: { code: string; expiresAt: string }) => {
        setCode(edit.code);
        setState("ready");
        const ms = Math.max(30_000, new Date(edit.expiresAt).getTime() - Date.now() - 30_000);
        refreshTimer = setTimeout(async () => {
          const next = await requestEditCode(token);
          if (!alive) return;
          if (next) show(next); else setState("offline");
        }, ms);
      };
      show(started.edit);
      const poll = async () => {
        const active = await checkEditActive(token);
        if (!alive) return;
        if (active) { connected.current(); return; }
        pollTimer = setTimeout(poll, 2000);
      };
      pollTimer = setTimeout(poll, 2000);
    })();
    return () => { alive = false; clearTimeout(refreshTimer); clearTimeout(pollTimer); };
  }, []);

  const host = window.location.host;
  return (
    <div style={shade} data-testid="settings-phone-code">
      <CloseButton onClose={onClose} />
      <span style={{ ...font, fontSize: "26px", fontWeight: 700, color: "#fff", marginTop: "30px" }}>Edit on Your Phone</span>

      {state === "loading" && <span style={{ ...font, fontSize: "17px", color: "#b9b9b9", marginTop: "130px" }}>Getting a code…</span>}
      {(state === "offline" || state === "needs-setup") && (
        <span style={{ ...font, fontSize: "17px", color: "#fff", marginTop: "110px", maxWidth: "520px", textAlign: "center", lineHeight: 1.45 }} data-testid="text-phone-edit-error">
          {state === "offline"
            ? "Can't reach moovmii right now. Check the WiFi connection and try again, or edit on this screen."
            : "This tablet needs to be set up again before a phone can edit it. Use Settings → General → Set up device."}
        </span>
      )}
      {state === "ready" && (
        <div style={{ display: "flex", alignItems: "center", gap: "44px", marginTop: "26px" }}>
          <div style={{ textAlign: "center" }}>
            <div style={{ backgroundColor: "#fff", padding: "10px", borderRadius: "4px", lineHeight: 0 }}>
              <QRCodeSVG value={`${window.location.origin}/edit?c=${code}`} size={190} level="M" />
            </div>
            <div style={{ ...font, fontSize: "14px", color: "#b9b9b9", marginTop: "10px" }}>Scan with your phone's camera</div>
          </div>
          <div style={{ width: "300px", textAlign: "center" }}>
            <div style={{ ...font, fontSize: "15px", color: "#b9b9b9", lineHeight: 1.45 }}>Or open this address on your phone<br />and enter the code</div>
            <div style={{ ...font, fontSize: "20px", fontWeight: 700, color: "#fff", marginTop: "10px" }}>{host}/edit</div>
            <div style={{ marginTop: "14px", height: "70px", borderRadius: "14px", backgroundColor: "#2b2b2e", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <span style={{ ...font, fontSize: "42px", fontWeight: 500, color: "#fff", letterSpacing: "3px" }} data-testid="text-edit-code">{code.slice(0, 3)}-{code.slice(3)}</span>
            </div>
            <div style={{ ...font, fontSize: "12px", color: "#777", marginTop: "10px", lineHeight: 1.4 }}>Anyone who scans this can change this display's settings for the next 2 hours.</div>
          </div>
        </div>
      )}

      <div style={{ position: "absolute", bottom: "12px", left: 0, right: 0, display: "flex", justifyContent: "center", gap: "18px" }}>
        <button style={textButton} onClick={onScreen} data-testid="button-edit-on-screen-instead">Edit on this screen instead</button>
        {always && (
          <button style={textButton} onClick={() => { setGearChoice("ask"); setAlways(false); }} data-testid="button-ask-each-time">Ask me each time</button>
        )}
      </div>
    </div>
  );
}
