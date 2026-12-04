// Clock + weather in its 1-, 2-, 3- and 6-tile forms, drawn on black. Positions
// are relative to the block's first tile (Figma V3 frames).
import { useEffect, useState } from "react";
import { AlertMark, Text, font, spanWidth, CARD_H } from "./parts";
import ClockDisplay from "@/components/ClockDisplay";
import WeatherTile, { weatherIcons } from "@/components/WeatherTile";
import type { WeatherIconName } from "@shared/weatherIconMapper";

export type TileWeather = {
  icon: WeatherIconName;
  temperature: string;
  description: string;
  badge?: string | null; // "Rain starting at 2PM" etc.
};

function useNow() {
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  return now;
}

// Time with AM/PM right after it, so short times ("8:03") don't leave a gap.
function TimeText({ x, y, size, pmSize, pmDy, gap, time, ampm }: { x: number; y: number; size: number; pmSize: number; pmDy: number; gap: number; time: string; ampm: string }) {
  return (
    <div style={{ position: "absolute", left: x, top: y, display: "flex", alignItems: "flex-start", gap, fontFamily: font, fontWeight: 700, color: "#fff", whiteSpace: "nowrap", lineHeight: 1.15 }}>
      <span style={{ fontSize: size }}>{time}</span>
      {ampm && <span style={{ fontSize: pmSize, marginTop: pmDy }}>{ampm}</span>}
    </div>
  );
}

function Badge({ text, x, y, width, height, size }: { text: string; x: number; y: number; width: number; height: number; size: number }) {
  return (
    <div style={{ position: "absolute", left: x, top: y, width, height, borderRadius: 20, backgroundColor: "#ee352e", boxShadow: "0 4px 4px rgba(0,0,0,0.25)", display: "flex", alignItems: "center", justifyContent: "center", gap: 6, zIndex: 2 }}>
      <AlertMark size={height * 0.66} />
      <span style={{ fontFamily: font, fontSize: size, color: "#fff", whiteSpace: "nowrap" }}>{text}</span>
    </div>
  );
}

const icon = (name: WeatherIconName, x: number, y: number, w: number, h: number) => (
  <img src={weatherIcons[name]} alt="" style={{ position: "absolute", left: x, top: y, width: w, height: h, objectFit: "contain", filter: "brightness(0) invert(1)" }} />
);

export default function ClockWeatherBlock({ size, rows, clock24, weather }: {
  size: 1 | 2 | 3 | 6; rows: number; clock24: boolean; weather: TileWeather;
}) {
  const now = useNow();
  const h = now.getHours();
  const time = `${clock24 ? String(h).padStart(2, "0") : h % 12 || 12}:${String(now.getMinutes()).padStart(2, "0")}`;
  const ampm = clock24 ? "" : h >= 12 ? "PM" : "AM";
  const rain = weather.badge;

  if (size === 6) {
    const height = rows * CARD_H + (rows - 1) * 36;
    return (
      <div style={{ position: "relative", width: spanWidth(3), height }}>
        <div style={{ position: "absolute", left: 12, top: height / 2, transform: "translateY(-50%)", whiteSpace: "pre" }}>
          <ClockDisplay format={clock24 ? "24" : "12"} />
        </div>
        <div style={{ position: "absolute", left: 557, top: height / 2 - 92 }}>
          <WeatherTile icon={weather.icon} temperature={weather.temperature} description={weather.description} />
        </div>
        {rain && <Badge text={rain} x={507} y={height / 2 + 52} width={244} height={34} size={19} />}
      </div>
    );
  }

  const temp = weather.temperature;
  if (size === 1) {
    const dy = rain ? -21 : 0;
    return (
      <div style={{ position: "relative", width: spanWidth(1), height: CARD_H }}>
        <TimeText x={7} y={14 + dy} size={36} pmSize={16} pmDy={5} gap={6} time={time} ampm={ampm} />
        {icon(weather.icon, 141, 10 + dy, 40, 45)}
        <Text x={213} y={12 + dy} size={20} center>{temp}</Text>
        <Text x={213} y={35 + dy} size={20} center maxWidth={64}>{weather.description}</Text>
        {rain && <Badge text={rain} x={5} y={41} width={236} height={34} size={18} />}
      </div>
    );
  }

  const big = size === 3;
  const g = big
    ? { time: rain ? 55 : 49, timeY: -41, timeSize: 128, pmX: rain ? 390 : 395, pmY: -19, pmSize: 24,
        iconX: rain ? 477 : 487, iconY: rain ? -34 : -16, iconW: 73, iconH: 94, textX: rain ? 609 : 619, textY: rain ? -24 : -6, textSize: 36, badgeX: 485, badgeY: 62 }
    : { time: 12, timeY: -20, timeSize: 96, pmX: 267, pmY: -4, pmSize: 16,
        iconX: 329, iconY: rain ? -32 : -6, iconW: 63, iconH: 81, textX: 442, textY: rain ? -27 : -1, textSize: 32, badgeX: 325, badgeY: 54 };
  return (
    <div style={{ position: "relative", width: spanWidth(size), height: CARD_H }}>
      <TimeText x={g.time} y={g.timeY} size={g.timeSize} pmSize={g.pmSize} pmDy={g.pmY - g.timeY} gap={big ? 14 : 9} time={time} ampm={ampm} />
      {icon(weather.icon, g.iconX, g.iconY, g.iconW, g.iconH)}
      <Text x={g.textX} y={g.textY} size={g.textSize} center>{temp}</Text>
      <Text x={g.textX} y={g.textY + g.textSize * 1.15} size={g.textSize} center maxWidth={120}>{weather.description}</Text>
      {rain && <Badge text={rain} x={g.badgeX} y={g.badgeY} width={177} height={27} size={15} />}
    </div>
  );
}
