// How large the fixed 800x480 kiosk canvas is drawn.
// Automatic (no stored `kioskResolution`): as large as the screen allows.
// A stored resolution is an override, but never larger than what fits, so the
// gear can not end up off screen.
import { useEffect, useState } from "react";

export const CANVAS_W = 800;
export const CANVAS_H = 480;
export const RESOLUTION_SCALES: Record<string, number> = { "800x480": 1, "1024x600": 1.25, "1280x800": 1.6, "1920x1080": 2.25 };
export const AUTO_RESOLUTION = "auto";

// The stored choice: "auto" or one of the RESOLUTION_SCALES keys.
export function getResolutionChoice(): string {
  const v = localStorage.getItem("kioskResolution");
  return v && RESOLUTION_SCALES[v] ? v : AUTO_RESOLUTION;
}
export function setResolutionChoice(choice: string) {
  if (RESOLUTION_SCALES[choice]) localStorage.setItem("kioskResolution", choice);
  else localStorage.removeItem("kioskResolution");
  window.dispatchEvent(new Event("kiosk-scale-change"));
}

export const fitScale = () => Math.min(window.innerWidth / CANVAS_W, window.innerHeight / CANVAS_H) || 1;
export function computeKioskScale(choice: string = getResolutionChoice()): number {
  const fit = fitScale();
  const fixed = RESOLUTION_SCALES[choice];
  return Math.round((fixed ? Math.min(fixed, fit) : fit) * 1000) / 1000;
}

// Scale for the canvas; follows window size, rotation and the stored choice.
// Pass `choice` on screens that hold the resolution picker's state themselves.
export function useKioskScale(choice?: string): number {
  const [scale, setScale] = useState(() => computeKioskScale(choice));
  useEffect(() => {
    const update = () => setScale(computeKioskScale(choice));
    update();
    window.addEventListener("resize", update);
    window.addEventListener("orientationchange", update);
    window.addEventListener("kiosk-scale-change", update);
    window.visualViewport?.addEventListener("resize", update);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("orientationchange", update);
      window.removeEventListener("kiosk-scale-change", update);
      window.visualViewport?.removeEventListener("resize", update);
    };
  }, [choice]);
  return scale;
}

// While the display itself is showing, the page can not scroll, bounce or
// pinch-zoom. Lists inside settings and the phone pages are not affected.
export function useDisplayLock() {
  useEffect(() => {
    const root = document.documentElement;
    root.classList.add("kiosk-display-lock");
    window.scrollTo(0, 0);
    // iOS Safari ignores touch-action for pinch; block the gesture events too.
    const stop = (e: Event) => e.preventDefault();
    document.addEventListener("gesturestart", stop);
    document.addEventListener("gesturechange", stop);
    return () => {
      root.classList.remove("kiosk-display-lock");
      document.removeEventListener("gesturestart", stop);
      document.removeEventListener("gesturechange", stop);
    };
  }, []);
}
