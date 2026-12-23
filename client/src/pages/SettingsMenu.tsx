import { useState, useEffect, useCallback } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { ArrowLeft, Wifi, Monitor, Train, Bus, Ship, Car, Bike, Square, Home, LayoutGrid } from "lucide-react";
import { queryClient } from "@/lib/queryClient";
import moovmiiLogoV2 from "@assets/moovmii logo v2 (White).png";
import { getDeviceId } from "@/lib/deviceId";
import { saveSettings, getTiles } from "@/lib/localStorageDB";
import { getScreenDimSettings, saveScreenDimSettings, currentBrightness, formatTime12, TIME_OPTIONS, type ScreenDimSettings } from "@/lib/screenDim";
import { hasDeviceControls, setDeviceBrightness, openDeviceWifi, shellInfo, fetchLatestShellRelease, canSelfUpdate, requestShellUpdate, type ShellRelease } from "@/lib/shell";
import { getGearChoice, setGearChoice, type GearChoice } from "@/components/SettingsLauncher";
import type { KioskSettings } from "@shared/schema";

const font = { fontFamily: "Helvetica, Arial, sans-serif" };

// Brightness slider. While dragging, the screen previews the level being set;
// on release it returns to whatever the schedule says right now.
function BrightnessSlider({ label, value, min, onChange, onRelease, testId }: {
  label: string; value: number; min: number; onChange: (v: number) => void; onRelease: () => void; testId: string;
}) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between" style={{ padding: "0 4px" }}>
        <span style={{ ...font, fontSize: "15px", fontWeight: 600, color: "#ffffff" }}>{label}</span>
        <span style={{ ...font, fontSize: "14px", fontWeight: 600, color: "#888" }}>{Math.round(value * 100)}%</span>
      </div>
      <input
        type="range" min={min} max={1} step={0.01} value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        onPointerUp={onRelease} onTouchEnd={onRelease} onKeyUp={onRelease}
        style={{ width: "100%", height: "32px", accentColor: "#ffffff", touchAction: "none", cursor: "pointer" }}
        data-testid={testId}
      />
    </div>
  );
}

type View = "home" | "general" | "display" | "transportation" | "wifi-help";

const transportModes = [
  { label: "Train",    icon: Train, path: "/train-settings"   },
  { label: "Bus",      icon: Bus,   path: "/bus-settings"     },
  { label: "Ferry",    icon: Ship,  path: "/ferry-settings"   },
  { label: "Driving",  icon: Car,   path: "/driving-settings" },
  { label: "Citibike", icon: Bike,  path: "/citibike-preferences"},
];

export default function SettingsMenu() {
  const [, setLocation] = useLocation();
  const scaleMap: Record<string, number> = { "800x480": 1, "1024x600": 1.25, "1280x800": 1.6, "1920x1080": 2.25 };
  const [kioskScale] = useState(() => scaleMap[localStorage.getItem("kioskResolution") || "800x480"] || 1);
  const deviceId = getDeviceId();

  const [view, setView] = useState<View>("home");
  const [gearChoice, setGearChoiceState] = useState<GearChoice>(getGearChoice);
  const [syncState, setSyncState] = useState<"idle" | "checking" | "current" | "updating">("idle");

  // User-triggered update check: reload onto the new build if the server is
  // serving one, otherwise reassure that this device is already current
  const handleSync = async () => {
    if (syncState !== "idle") return;
    setSyncState("checking");
    try {
      const currentBundle = document.querySelector('script[type="module"][src*="assets/index"]')?.getAttribute("src") || "";
      const res = await fetch(`/api/version?t=${Date.now()}`, { cache: "no-store" });
      const v = (await res.json()) as { bundle?: string };
      if (v.bundle && currentBundle && !currentBundle.endsWith(v.bundle)) {
        setSyncState("updating");
        setTimeout(() => window.location.reload(), 400);
        return;
      }
    } catch {}
    setSyncState("current");
    setTimeout(() => setSyncState("idle"), 2500);
  };

  const syncLabel =
    syncState === "checking" ? "Checking..." :
    syncState === "current" ? "You're up to date" :
    syncState === "updating" ? "Updating..." :
    "Sync For Latest Updates";
  const [transportRows, setTransportRows] = useState<2 | 3 | 4>(2);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [selectedResolution, setSelectedResolution] = useState(() => localStorage.getItem("kioskResolution") || "800x480");
  const [dimSettings, setDimSettings] = useState<ScreenDimSettings>(getScreenDimSettings);
  // Which dim-time dropdown is open. Native <select> popups don't render in the
  // GeckoView kiosk, so the time pickers are custom in-app dropdowns.
  const [openPicker, setOpenPicker] = useState<"start" | "end" | null>(null);
  useEffect(() => { setOpenPicker(null); }, [view]);

  const updateDimSettings = (patch: Partial<ScreenDimSettings>) => {
    const next = { ...dimSettings, ...patch };
    setDimSettings(next);
    saveScreenDimSettings(next);
    // Schedule changes take effect right away (e.g. switching dimming off at night)
    if (!("brightness" in patch) && !("nightBrightness" in patch)) setDeviceBrightness(currentBrightness(next));
  };
  const deviceControls = hasDeviceControls();
  // Which moovmii Android app this tablet runs, and whether a newer one exists
  const shell = shellInfo();
  const [latestShell, setLatestShell] = useState<ShellRelease | null>(null);
  const [updateStarted, setUpdateStarted] = useState(false);
  useEffect(() => { fetchLatestShellRelease().then(setLatestShell); }, []);
  const appVersionLabel = shell.api > 0
    ? `moovmii app ${shell.versionName}`
    : shell.looksLikeTablet ? "moovmii app 1.0 (older version)" : "Web browser (not the moovmii tablet app)";
  const previewBrightness = (key: "brightness" | "nightBrightness", v: number) => {
    updateDimSettings({ [key]: v });
    setDeviceBrightness(v);
  };
  const restoreBrightness = () => setDeviceBrightness(currentBrightness(getScreenDimSettings()));

  const { data: settings } = useQuery<KioskSettings>({
    queryKey: ["/api/settings", deviceId],
  });

  useEffect(() => {
    if (settings) {
      const rows = settings.transportRows as 2 | 3 | 4;
      setTransportRows(rows === 3 || rows === 4 ? rows : 2);
    }
  }, [settings]);

  useEffect(() => {
    const handleFullscreenChange = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", handleFullscreenChange);
    return () => document.removeEventListener("fullscreenchange", handleFullscreenChange);
  }, []);

  const detectBestResolution = (): string => {
    const sw = window.screen.width;
    const sh = window.screen.height;
    const options = [
      { res: "800x480",   w: 800,  h: 480  },
      { res: "1024x600",  w: 1024, h: 600  },
      { res: "1280x800",  w: 1280, h: 800  },
      { res: "1920x1080", w: 1920, h: 1080 },
    ];
    return options.reduce((best, opt) => {
      const d = Math.abs(opt.w - sw) + Math.abs(opt.h - sh);
      const bd = Math.abs(best.w - sw) + Math.abs(best.h - sh);
      return d < bd ? opt : best;
    }).res;
  };

  const toggleFullscreen = useCallback(() => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(console.error);
      const bestRes = detectBestResolution();
      const current = localStorage.getItem("kioskResolution") || "800x480";
      if (bestRes !== current) {
        localStorage.setItem("kioskResolution", bestRes);
        setTimeout(() => window.location.reload(), 200);
      }
    } else {
      document.exitFullscreen().catch(console.error);
    }
  }, []);

  const handleResolutionSelect = (res: string) => {
    localStorage.setItem("kioskResolution", res);
    setSelectedResolution(res);
  };

  const handleRowsChange = (n: 2 | 3 | 4) => {
    setTransportRows(n);
    const updated = saveSettings({ transportRows: n }, deviceId);
    queryClient.setQueryData(["/api/settings", deviceId], updated);
  };

  const boxStyle = {
    backgroundColor: "#2D2C31",
    borderRadius: "10px",
    cursor: "pointer",
    display: "flex",
    flexDirection: "column" as const,
    alignItems: "center",
    justifyContent: "center",
    gap: "10px",
    transition: "opacity 0.15s",
  };

  return (
    <div className="min-h-screen bg-[#0b0b0b] flex flex-col items-center justify-center p-8 fullscreen-wrapper">
      <div className="relative fullscreen-container" style={{ transform: `scale(${kioskScale})`, transformOrigin: "center center" }}>
        <main
          className="bg-[#0b0b0b] shadow-[0_6px_20px_rgba(0,0,0,0.25)] flex flex-col relative"
          style={{ width: "800px", height: "480px", padding: "15px 20px 55px 20px", overflow: "hidden" }}
        >
          {/* Back button */}
          <div className="absolute top-[5px] left-[5px]">
            <button
              className="block p-4"
              onClick={() => view === "home" ? setLocation("/settings") : setView("home")}
            >
              <ArrowLeft className="w-6 h-6 text-white cursor-pointer" />
            </button>
          </div>

          {/* Title */}
          <div className="flex items-center justify-center pt-2 pb-3">
            <span style={{ ...font, fontSize: "22px", fontWeight: 700, color: "#ffffff" }}>
              {view === "home" ? "Settings" : view === "general" ? "General" : view === "display" ? "Display & Brightness" : view === "wifi-help" ? "WiFi" : "Transportation"}
            </span>
          </div>

          {/* HOME: 2×2 grid */}
          {view === "home" && (
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gridTemplateRows: "1fr 1fr", gap: "11px", flex: 1 }}>
              {/* General */}
              <div style={boxStyle} className="hover:opacity-80" onClick={() => setView("general")}>
                <Square className="w-8 h-8 text-white" />
                <span style={{ ...font, fontSize: "16px", fontWeight: 600, color: "#ffffff" }}>General</span>
              </div>

              {/* Display & Brightness */}
              <div style={boxStyle} className="hover:opacity-80" onClick={() => setView("display")}>
                <Monitor className="w-8 h-8 text-white" />
                <span style={{ ...font, fontSize: "16px", fontWeight: 600, color: "#ffffff" }}>Display & Brightness</span>
              </div>

              {/* WiFi: opens the tablet app's own WiFi screen. Where the app can't
                  do that (browsers, app 1.0) it explains how to get there. */}
              <div style={boxStyle} className="hover:opacity-80" onClick={() => (deviceControls ? openDeviceWifi() : setView("wifi-help"))} data-testid="button-wifi">
                <Wifi className="w-8 h-8 text-white" />
                <span style={{ ...font, fontSize: "16px", fontWeight: 600, color: "#ffffff" }}>WiFi</span>
              </div>

              {/* Transportation */}
              <div style={boxStyle} className="hover:opacity-80" onClick={() => setView("transportation")}>
                <Train className="w-8 h-8 text-white" />
                <span style={{ ...font, fontSize: "16px", fontWeight: 600, color: "#ffffff" }}>Transportation</span>
              </div>
            </div>
          )}

          {/* App version + update, bottom-left of the settings home */}
          {view === "home" && (
            <div className="absolute flex items-center gap-3" style={{ left: "20px", bottom: "14px" }} data-testid="text-app-version">
              <span style={{ ...font, fontSize: "12px", color: "#777" }}>{appVersionLabel}</span>
              {canSelfUpdate(latestShell) && (
                <button
                  disabled={updateStarted}
                  onClick={() => { setUpdateStarted(true); requestShellUpdate(latestShell); }}
                  style={{ ...font, fontSize: "12px", fontWeight: 700, color: updateStarted ? "#777" : "#000", backgroundColor: updateStarted ? "#2D2C31" : "#fff", border: "none", borderRadius: "6px", padding: "6px 12px", cursor: updateStarted ? "default" : "pointer" }}
                  data-testid="button-update-app"
                >
                  {updateStarted ? "Updating…" : `Update to ${latestShell.versionName}`}
                </button>
              )}
            </div>
          )}

          {/* WIFI HELP: shown where the tablet app can't open its WiFi screen */}
          {view === "wifi-help" && (
            <div className="flex flex-col gap-4 flex-1 justify-center" style={{ padding: "0 40px" }} data-testid="view-wifi-help">
              <span style={{ ...font, fontSize: "17px", fontWeight: 700, color: "#fff" }}>
                {shell.looksLikeTablet ? "This tablet needs a newer moovmii app to change WiFi here" : "WiFi is changed on the moovmii tablet"}
              </span>
              {shell.looksLikeTablet ? (
                <>
                  <span style={{ ...font, fontSize: "14px", color: "#bbb", lineHeight: 1.5 }}>
                    Changing networks from settings needs moovmii app 1.1 or newer. To update, open this address in the tablet's browser and install the download:
                  </span>
                  <span style={{ ...font, fontSize: "18px", fontWeight: 700, color: "#FFD200" }}>app.moovmii.com/downloads</span>
                  <span style={{ ...font, fontSize: "13px", color: "#888", lineHeight: 1.5 }}>
                    Until then, the WiFi screen appears by itself whenever the tablet loses its connection.
                  </span>
                </>
              ) : (
                <span style={{ ...font, fontSize: "14px", color: "#bbb", lineHeight: 1.5 }}>
                  Open Settings → WiFi on the tablet itself. It needs moovmii app 1.1 or newer.
                </span>
              )}
            </div>
          )}

          {/* GENERAL: Clock + Weather */}
          {view === "general" && (
            <div className="flex flex-col gap-[9px] flex-1 justify-center">
              <button
                onClick={() => setLocation("/clock-settings")}
                className="flex items-center gap-4 rounded-[8px] hover:opacity-80 transition-opacity"
                style={{ height: "54px", backgroundColor: "#2D2C31", padding: "0 24px" }}
              >
                <span style={{ ...font, fontSize: "16px", fontWeight: 600, color: "#ffffff" }}>Clock Settings</span>
              </button>
              <button
                onClick={() => setLocation("/weather-settings")}
                className="flex items-center gap-4 rounded-[8px] hover:opacity-80 transition-opacity"
                style={{ height: "54px", backgroundColor: "#2D2C31", padding: "0 24px" }}
              >
                <span style={{ ...font, fontSize: "16px", fontWeight: 600, color: "#ffffff" }}>Weather Settings</span>
              </button>
              <button
                onClick={handleSync}
                className="flex items-center gap-4 rounded-[8px] hover:opacity-80 transition-opacity"
                style={{ height: "54px", backgroundColor: "#2D2C31", padding: "0 24px" }}
                data-testid="button-sync-updates"
              >
                <span style={{ ...font, fontSize: "16px", fontWeight: 600, color: syncState === "current" ? "#4ade80" : "#ffffff" }}>{syncLabel}</span>
              </button>
              <button
                onClick={() => setLocation("/pair-device")}
                className="flex items-center gap-4 rounded-[8px] hover:opacity-80 transition-opacity"
                style={{ height: "54px", backgroundColor: "#2D2C31", padding: "0 24px" }}
                data-testid="button-setup-device"
              >
                <span style={{ ...font, fontSize: "16px", fontWeight: 600, color: "#ffffff" }}>Set up device</span>
              </button>
              {/* What the gear button on the display does */}
              <button
                onClick={() => { const next = gearChoice === "ask" ? "screen" : gearChoice === "screen" ? "phone" : "ask"; setGearChoice(next); setGearChoiceState(next); }}
                className="flex items-center justify-between rounded-[8px] hover:opacity-80 transition-opacity"
                style={{ height: "54px", backgroundColor: "#2D2C31", padding: "0 24px" }}
                data-testid="button-gear-choice"
              >
                <span style={{ ...font, fontSize: "16px", fontWeight: 600, color: "#ffffff" }}>Gear Button Opens</span>
                <span style={{ ...font, fontSize: "15px", fontWeight: 600, color: "#bbb" }}>
                  {gearChoice === "ask" ? "Ask Each Time" : gearChoice === "screen" ? "Settings on This Screen" : "Edit on Phone"}
                </span>
              </button>
            </div>
          )}

          {/* DISPLAY & BRIGHTNESS */}
          {view === "display" && (
            <div className="flex flex-col gap-5 flex-1 show-scrollbar" style={{ overflowY: "auto", minHeight: 0, paddingRight: "6px", touchAction: "pan-y" }}>
              {deviceControls && (
                <BrightnessSlider label="Brightness" value={dimSettings.brightness} min={0.05}
                  onChange={(v) => previewBrightness("brightness", v)} onRelease={restoreBrightness} testId="slider-brightness" />
              )}

              {/* Fullscreen toggle */}
              <div className="flex items-center justify-between" style={{ padding: "0 4px" }}>
                <span style={{ ...font, fontSize: "15px", fontWeight: 600, color: "#ffffff" }}>Full Screen</span>
                <button
                  onClick={toggleFullscreen}
                  style={{
                    width: "52px",
                    height: "28px",
                    borderRadius: "14px",
                    backgroundColor: isFullscreen ? "#ffffff" : "#555",
                    border: "none",
                    cursor: "pointer",
                    position: "relative",
                    transition: "background-color 0.2s",
                  }}
                >
                  <div style={{
                    width: "22px",
                    height: "22px",
                    borderRadius: "50%",
                    backgroundColor: isFullscreen ? "#0b0b0b" : "#ffffff",
                    position: "absolute",
                    top: "3px",
                    left: isFullscreen ? "27px" : "3px",
                    transition: "left 0.2s",
                  }} />
                </button>
              </div>

              {/* Resolution */}
              <div className="flex flex-col gap-2">
                <span style={{ ...font, fontSize: "15px", fontWeight: 600, color: "#ffffff" }}>Screen Resolution</span>
                <div className="flex gap-[8px]">
                  {(["800x480", "1024x600", "1280x800", "1920x1080"] as const).map((res) => {
                    const [w, h] = res.split("x");
                    const isSelected = selectedResolution === res;
                    return (
                      <button
                        key={res}
                        onClick={() => handleResolutionSelect(res)}
                        className="flex-1 rounded-[6px] flex items-center justify-center hover:opacity-80 transition-opacity"
                        style={{ height: "44px", backgroundColor: isSelected ? "#ffffff" : "#2D2C31", border: "none", cursor: "pointer" }}
                      >
                        <span style={{ ...font, fontSize: "13px", fontWeight: 700, color: isSelected ? "#000000" : "#ffffff" }}>
                          {w}×{h}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Transport rows */}
              <div className="flex flex-col gap-2">
                <span style={{ ...font, fontSize: "15px", fontWeight: 600, color: "#ffffff" }}># of Transportation Rows</span>
                <div className="flex gap-[8px]">
                  {([2, 3, 4] as const).map((n) => (
                    <button
                      key={n}
                      onClick={() => handleRowsChange(n)}
                      className="flex-1 rounded-[6px] flex items-center justify-center hover:opacity-80 transition-opacity"
                      style={{ height: "44px", backgroundColor: transportRows === n ? "#ffffff" : "#2D2C31", border: "none", cursor: "pointer" }}
                    >
                      <span style={{ ...font, fontSize: "16px", fontWeight: 700, color: transportRows === n ? "#000000" : "#ffffff" }}>
                        {n}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Screen dim schedule */}
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between" style={{ padding: "0 4px" }}>
                  <span style={{ ...font, fontSize: "15px", fontWeight: 600, color: "#ffffff" }}>Screen Dim Schedule</span>
                  <button
                    onClick={() => updateDimSettings({ enabled: !dimSettings.enabled })}
                    style={{
                      width: "52px",
                      height: "28px",
                      borderRadius: "14px",
                      backgroundColor: dimSettings.enabled ? "#ffffff" : "#555",
                      border: "none",
                      cursor: "pointer",
                      position: "relative",
                      transition: "background-color 0.2s",
                    }}
                    data-testid="toggle-screen-dim"
                  >
                    <div style={{
                      width: "22px",
                      height: "22px",
                      borderRadius: "50%",
                      backgroundColor: dimSettings.enabled ? "#0b0b0b" : "#ffffff",
                      position: "absolute",
                      top: "3px",
                      left: dimSettings.enabled ? "27px" : "3px",
                      transition: "left 0.2s",
                    }} />
                  </button>
                </div>
                {dimSettings.enabled && deviceControls && (
                  <BrightnessSlider label="Night brightness" value={dimSettings.nightBrightness} min={0.01}
                    onChange={(v) => previewBrightness("nightBrightness", v)} onRelease={restoreBrightness} testId="slider-night-brightness" />
                )}
                {dimSettings.enabled && (
                  <div className="flex gap-[8px]">
                    {([
                      { label: "Dim at", key: "start" as const },
                      { label: "Full brightness at", key: "end" as const },
                    ]).map(({ label, key }) => (
                      <div key={key} className="flex-1 flex flex-col gap-1" style={{ position: "relative" }}>
                        <span style={{ ...font, fontSize: "12px", color: "#888" }}>{label}</span>
                        {/* Custom dropdown (native <select> popups don't open in GeckoView kiosk) */}
                        <button
                          onClick={() => setOpenPicker(openPicker === key ? null : key)}
                          style={{
                            ...font, height: "44px", backgroundColor: "#2D2C31", color: "#ffffff",
                            borderRadius: "6px", border: "none", fontSize: "15px", fontWeight: 600,
                            padding: "0 12px", cursor: "pointer", width: "100%",
                            display: "flex", alignItems: "center", justifyContent: "space-between",
                          }}
                          data-testid={`select-dim-${key}`}
                        >
                          <span>{formatTime12(dimSettings[key])}</span>
                          <span style={{ color: "#888", fontSize: "11px", marginLeft: "6px" }}>▾</span>
                        </button>
                        {openPicker === key && (
                          <>
                            {/* backdrop: tap outside to dismiss */}
                            <div onClick={() => setOpenPicker(null)} style={{ position: "fixed", inset: 0, zIndex: 40 }} />
                            <div
                              className="show-scrollbar"
                              ref={(el) => {
                                if (!el) return;
                                const sel = el.querySelector('[data-selected="true"]') as HTMLElement | null;
                                if (sel) el.scrollTop = Math.max(0, sel.offsetTop - 72);
                              }}
                              style={{
                                position: "absolute", bottom: "calc(100% + 4px)", left: 0, right: 0,
                                maxHeight: "188px", overflowY: "auto", touchAction: "pan-y",
                                backgroundColor: "#1e1e1e", border: "1px solid #444", borderRadius: "8px",
                                zIndex: 50, boxShadow: "0 6px 20px rgba(0,0,0,0.5)",
                              }}
                            >
                              {TIME_OPTIONS.map((t) => {
                                const selected = dimSettings[key] === t;
                                return (
                                  <button
                                    key={t}
                                    data-selected={selected ? "true" : undefined}
                                    onClick={() => { updateDimSettings({ [key]: t }); setOpenPicker(null); }}
                                    style={{
                                      ...font, display: "block", width: "100%", height: "36px",
                                      backgroundColor: selected ? "#ffffff" : "transparent",
                                      color: selected ? "#000000" : "#ffffff",
                                      border: "none", cursor: "pointer", fontSize: "14px",
                                      fontWeight: selected ? 700 : 500, textAlign: "left", padding: "0 12px",
                                    }}
                                  >
                                    {formatTime12(t)}
                                  </button>
                                );
                              })}
                            </div>
                          </>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TRANSPORTATION: 5 modes */}
          {view === "transportation" && (
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "11px", flex: 1 }}>
              {transportModes.map(({ label, icon: Icon, path }) => (
                <button
                  key={label}
                  onClick={() => setLocation(path)}
                  className="flex flex-col items-center justify-center gap-2 rounded-[10px] hover:opacity-80 transition-opacity"
                  style={{ backgroundColor: "#2D2C31", border: "none", cursor: "pointer" }}
                >
                  <Icon className="w-7 h-7 text-white" />
                  <span style={{ ...font, fontSize: "14px", fontWeight: 600, color: "#ffffff" }}>{label}</span>
                </button>
              ))}
              {getTiles(deviceId).length > 0 && (
                <button
                  onClick={() => setLocation("/display-items")}
                  className="flex flex-col items-center justify-center gap-2 rounded-[10px] hover:opacity-80 transition-opacity"
                  style={{ backgroundColor: "#2D2C31", border: "none", cursor: "pointer" }}
                  data-testid="button-display-items"
                >
                  <LayoutGrid className="w-7 h-7 text-white" />
                  <span style={{ ...font, fontSize: "14px", fontWeight: 600, color: "#ffffff" }}>Tile Sizes & Order</span>
                </button>
              )}
            </div>
          )}
          <div className="absolute bottom-[5px] right-[5px]">
            <button className="block p-4" onClick={() => setLocation('/')}>
              <Home className="w-6 h-6 text-white cursor-pointer" />
            </button>
          </div>
        </main>
      </div>
    </div>
  );
}
