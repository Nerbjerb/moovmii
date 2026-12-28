// Escape hatch for a display that is scaled wrong: press and hold the clock for
// five seconds to drop the saved screen resolution and reload on Automatic
// sizing, where the whole screen (and the gear) is always in view.
import { useRef } from "react";

const HOLD_MS = 5000;
const MOVE_PX = 20;

export function resetDisplayScale() {
  localStorage.removeItem("kioskResolution");
  window.scrollTo(0, 0);
  window.location.replace("/");
}

export function useHoldToReset() {
  const hold = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number } | null>(null);
  const cancel = () => { if (hold.current) { clearTimeout(hold.current.timer); hold.current = null; } };
  return {
    onPointerDown: (e: React.PointerEvent) => {
      cancel();
      hold.current = { timer: setTimeout(resetDisplayScale, HOLD_MS), x: e.clientX, y: e.clientY };
    },
    onPointerMove: (e: React.PointerEvent) => {
      const h = hold.current;
      if (h && Math.hypot(e.clientX - h.x, e.clientY - h.y) > MOVE_PX) cancel();
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onPointerLeave: cancel,
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
  };
}
