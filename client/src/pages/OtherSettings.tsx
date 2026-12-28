import { useKioskScale } from "@/lib/kioskScale";
import { Link, useLocation } from "wouter";
import { ArrowLeft, Home } from "lucide-react";

export default function OtherSettings() {
  const [, setLocation] = useLocation();
  const kioskScale = useKioskScale();
  return (
    <div className="min-h-screen bg-[#0b0b0b] flex flex-col items-center justify-center p-8 fullscreen-wrapper">
      <div className="relative fullscreen-container" style={{ transform: `scale(${kioskScale})`, transformOrigin: 'center center' }}>
        <main
          className="bg-[#0b0b0b] shadow-[0_6px_20px_rgba(0,0,0,0.25)] flex flex-col relative"
          style={{ width: '800px', height: '480px', padding: '15px 20px' }}
          data-testid="other-settings-main"
        >
          <div className="absolute top-[5px] left-[5px]">
            <Link href="/" className="block p-4" data-testid="link-back-kiosk">
              <ArrowLeft className="w-6 h-6 text-white cursor-pointer" data-testid="button-back" />
            </Link>
          </div>

          <div className="flex flex-col items-center justify-center flex-1 gap-8">
            <h1
              className="text-white font-bold"
              style={{ fontFamily: 'Helvetica, Arial, sans-serif', fontSize: '24px' }}
            >
              Other Settings
            </h1>

            <p style={{ fontFamily: 'Helvetica, Arial, sans-serif', fontSize: '16px', color: '#a8a8a8' }} data-testid="text-other-settings-moved">
              Display options are now under Settings, in Display &amp; Brightness.
            </p>
          </div>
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
