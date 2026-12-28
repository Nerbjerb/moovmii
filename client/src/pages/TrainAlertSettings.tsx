import { useState } from "react";
import { useKioskScale } from "@/lib/kioskScale";
import { useLocation } from "wouter";
import { ArrowLeft, Home } from "lucide-react";

const font = { fontFamily: "Helvetica, Arial, sans-serif" };

export default function TrainAlertSettings() {
  const [, setLocation] = useLocation();
  const kioskScale = useKioskScale();

  return (
    <div className="min-h-screen bg-[#0b0b0b] flex flex-col items-center justify-center p-8 fullscreen-wrapper">
      <div className="relative fullscreen-container" style={{ transform: `scale(${kioskScale})`, transformOrigin: "center center" }}>
        <main
          className="bg-[#0b0b0b] shadow-[0_6px_20px_rgba(0,0,0,0.25)] flex flex-col relative"
          style={{ width: "800px", height: "480px", padding: "15px 20px" }}
        >
          <div className="absolute top-[5px] left-[5px]">
            <button className="block p-4" onClick={() => setLocation("/train-settings")}>
              <ArrowLeft className="w-6 h-6 text-white cursor-pointer" />
            </button>
          </div>
          <div className="absolute bottom-[5px] right-[5px]">
            <button className="block p-4" onClick={() => setLocation("/")}>
              <Home className="w-6 h-6 text-white cursor-pointer" />
            </button>
          </div>
          <div className="flex items-center justify-center flex-1">
            <span style={{ ...font, fontSize: "22px", fontWeight: 700, color: "#ffffff" }}>Alert Settings</span>
          </div>
        </main>
      </div>
    </div>
  );
}
