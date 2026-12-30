// Train, Citi Bike and driving cards, each in 1-, 2- and 3-tile forms.
import { AlertMark, Bullet, Text, card, font, CARD_H, spanWidth } from "./parts";
import citibikeLogo from "@assets/tiles/citibike-logo.png";
import ebikeBoltWhite from "@assets/tiles/ebike-bolt-white.svg";
import bike from "@assets/tiles/bike.svg";
import carIcon from "@assets/tiles/car.png";
import shieldNarrow from "@assets/interstate-shield.png";
import shieldWide from "@assets/interstate-shield-wide.png";

export type TrainData = {
  direction: string;      // "Downtown", "To NY", …
  destination: string;
  subtitle: string;
  arrivalMinutes: number[];
  arrivalLines: string[];
  /** Parallel to arrivalMinutes: true = timetable time, shown in gray. */
  arrivalScheduled?: boolean[];
  /** Parallel to arrivalMinutes: departure as epoch seconds. Commuter rail shows it as a clock time. */
  arrivalTimes?: (number | null)[];
  alertLines?: string[];
  isBus?: boolean;
};
// docks = open parking spots (the "P"). Always shown on 2 and 3 tiles; on
// 1 tile only when docksOn1 is set.
export type CitibikeData = { ebikes: number; bikes: number; docks?: number | null; docksOn1?: boolean };
export type DrivingData = { via: string; minutes: number; interstate?: string | null; delayed?: boolean };

const vertical = (text: string) => (
  <div style={{ position: "absolute", left: 17, top: CARD_H / 2, transform: "translate(-50%,-50%) rotate(-90deg)", fontFamily: font, fontSize: 12, color: "#fff", whiteSpace: "nowrap" }}>
    {text}
  </div>
);
const mins = (m: number | undefined) => (m === undefined || m >= 99 ? "--" : m);

// Times on 2- and 3-tile cards: a large number with a small gray unit, either
// underneath (stacked) or beside it on the same line (inline).
const unit = "#cfcfcf";
// A time from the published timetable (no live estimate) is drawn in gray.
const SCHEDULED = "#8f8f8f";
const stackedTime = (cx: number, value: string | number, size = 46, top = 9, label = "min", color = "#fff") => (
  <>
    <span style={{ position: "absolute", left: cx, top, transform: "translateX(-50%)", fontFamily: font, fontSize: size, fontWeight: 700, color, whiteSpace: "nowrap", lineHeight: 1 }}>{value}</span>
    <span style={{ position: "absolute", left: cx, top: top + size + 3, transform: "translateX(-50%)", fontFamily: font, fontSize: 11, color: unit, whiteSpace: "nowrap", lineHeight: 1 }}>{label}</span>
  </>
);
const inlineTime = (right: number, value: string | number, size: number, top: number, label = "min", color = "#fff") => (
  <div style={{ position: "absolute", right, top, display: "flex", alignItems: "baseline", gap: 3, fontFamily: font, color: "#fff", whiteSpace: "nowrap", lineHeight: 1 }}>
    <span style={{ fontSize: size, fontWeight: 700, color }}>{value}</span>
    <span style={{ fontSize: 13, color: unit }}>{label}</span>
  </div>
);

// Commuter rail runs every 20 to 60 minutes, so its tiles add the clock time
// the train leaves next to the minutes.
const RAIL = /^(LIRR-|MNR-|NJT-)|^SIR$/;
const clockFmt = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" });
const clockOf = (at: number | null | undefined) => (at ? clockFmt.format(new Date(at * 1000)).replace(/\s?[AP]M$/i, "") : null);

export function TrainTile({ data, span, onAlert }: { data: TrainData; span: 1 | 2 | 3; onAlert?: (line: string) => void }) {
  const { direction, destination, subtitle, arrivalMinutes, arrivalLines, arrivalScheduled = [], alertLines = [], isBus } = data;
  const arrivalTimes = data.arrivalTimes ?? [];
  const rail = RAIL.test(arrivalLines[0] ?? "");
  // Clock time for slot i, or null (not rail, unknown, or an empty slot).
  const clock = (i: number) => (rail && arrivalMinutes[i] !== undefined && arrivalMinutes[i] < 99 ? clockOf(arrivalTimes[i]) : null);
  const tone = (i: number) => (arrivalScheduled[i] && arrivalMinutes[i] !== undefined && arrivalMinutes[i] < 99 ? SCHEDULED : "#fff");
  const lineAt = (i: number) => arrivalLines[i] ?? arrivalLines[0] ?? "";
  const alert = (i: number) => alertLines.includes(lineAt(i));
  const box = { position: "relative" as const, width: spanWidth(span), height: CARD_H };

  // 1-tile trains (subway, PATH, ferry): no borough or terminal. The next train
  // is large enough to read across a room; the two after it sit on the right.
  // Buses keep the layout below, since their destination is the only thing that
  // says which way the bus is going.
  if (span === 1 && !isBus && rail && clock(0)) {
    const bigSize = String(mins(arrivalMinutes[0])).length > 2 ? 32 : 40;
    return (
      <div style={box}>
        <div style={card(0, 246)} />
        {vertical(direction)}
        <Bullet line={lineAt(0)} x={28} y={17} size={44} alert={alert(0)} onAlert={onAlert} />
        <div style={{ position: "absolute", left: 80, top: 8 + (40 - bigSize), display: "flex", alignItems: "baseline", gap: 3, fontFamily: font, color: "#fff", lineHeight: 1.1, whiteSpace: "nowrap" }}>
          <span style={{ fontSize: bigSize, fontWeight: 700, color: tone(0) }}>{mins(arrivalMinutes[0])}</span>
          <span style={{ fontSize: 12, color: "#cfcfcf" }}>min</span>
        </div>
        <span style={{ position: "absolute", left: 81, top: 54, fontFamily: font, fontSize: 11, color: "#cfcfcf", whiteSpace: "nowrap", lineHeight: 1.15 }}>leaves {clock(0)}</span>
        {[1, 2].map((i) => arrivalMinutes[i] !== undefined && (
          <div key={i}>
            <Bullet line={lineAt(i)} x={156} y={18 + (i - 1) * 28} size={14} alert={alert(i)} onAlert={onAlert} />
            <Text x={174} y={13 + (i - 1) * 28} size={18} bold maxWidth={24} color={tone(i)}>{mins(arrivalMinutes[i])}</Text>
            <span style={{ position: "absolute", right: 8, top: 20 + (i - 1) * 28, fontFamily: font, fontSize: 11, color: "#cfcfcf", lineHeight: 1.15, whiteSpace: "nowrap" }}>{clock(i) ?? "min"}</span>
          </div>
        ))}
      </div>
    );
  }

  if (span === 1 && !isBus) {
    return (
      <div style={box}>
        <div style={card(0, 246)} />
        {vertical(direction)}
        <Bullet line={lineAt(0)} x={28} y={17} size={44} alert={alert(0)} onAlert={onAlert} />
        <div style={{ position: "absolute", left: 82, top: 11, display: "flex", alignItems: "baseline", gap: 4, fontFamily: font, color: "#fff", lineHeight: 1.15, whiteSpace: "nowrap" }}>
          <span style={{ fontSize: 46, fontWeight: 700, color: tone(0) }}>{mins(arrivalMinutes[0])}</span>
          <span style={{ fontSize: 13, color: "#cfcfcf" }}>min</span>
        </div>
        {[1, 2].map((i) => arrivalMinutes[i] !== undefined && (
          <div key={i}>
            <Bullet line={lineAt(i)} x={172} y={15 + (i - 1) * 28} size={18} alert={alert(i)} onAlert={onAlert} />
            <Text x={196} y={12 + (i - 1) * 28} size={20} bold maxWidth={26} color={tone(i)}>{mins(arrivalMinutes[i])}</Text>
            <span style={{ position: "absolute", left: 223, top: 21 + (i - 1) * 28, fontFamily: font, fontSize: 10, color: "#cfcfcf", lineHeight: 1.15 }}>min</span>
          </div>
        ))}
      </div>
    );
  }

  if (span === 1) {
    return (
      <div style={box}>
        <div style={card(0, 246)} />
        {vertical(direction)}
        <Bullet line={lineAt(0)} x={29} y={23} size={32} alert={alert(0)} bus={isBus} onAlert={onAlert} />
        <Text x={66} y={16} size={20} bold maxWidth={98}>{destination}</Text>
        <Text x={66} y={45} size={15} maxWidth={98}>{subtitle}</Text>
        {[0, 1, 2].map((i) => arrivalMinutes[i] !== undefined && (
          <div key={i}>
            <Bullet line={lineAt(i)} x={169} y={5 + i * 24} size={18} alert={alert(i)} bus={isBus} onAlert={onAlert} />
            <Text x={192} y={3 + i * 24} size={20} bold maxWidth={26} color={tone(i)}>{mins(arrivalMinutes[i])}</Text>
            <Text x={220} y={12 + i * 24} size={10}>Min</Text>
          </div>
        ))}
      </div>
    );
  }

  const wide = span === 3;
  const mainW = wide ? 502 : 246;
  const textMax = wide ? 262 : 92;
  const textX = wide ? 110 : 90;
  return (
    <div style={box}>
      <div style={card(0, mainW)} />
      {vertical(direction)}
      <Bullet line={lineAt(0)} x={wide ? 31 : 30} y={12} size={wide ? 53 : 54} alert={alert(0)} bus={isBus} onAlert={onAlert} />
      <Text x={textX} y={15} size={20} bold maxWidth={textMax}>{destination}</Text>
      <Text x={textX} y={44} size={15} maxWidth={textMax}>{subtitle}</Text>
      {/* 3 tiles: the next arrival is the largest thing on the card. */}
      {wide && clock(0) ? (
        <>
          {inlineTime(box.width - mainW + 18, mins(arrivalMinutes[0]), 52, 5, "min", tone(0))}
          <span style={{ position: "absolute", right: box.width - mainW + 18, top: 57, fontFamily: font, fontSize: 12, color: unit, whiteSpace: "nowrap", lineHeight: 1.15 }}>leaves {clock(0)}</span>
        </>
      ) : wide ? inlineTime(box.width - mainW + 18, mins(arrivalMinutes[0]), 62, 7, "min", tone(0))
        : stackedTime(213, mins(arrivalMinutes[0]), 46, 9, clock(0) ? `min · ${clock(0)}` : "min", tone(0))}
      {[1, 2].map((i) => {
        const x = mainW + 10 + (i - 1) * 128;
        return (
          <div key={i}>
            <div style={card(x, 118)} />
            <Bullet line={lineAt(i)} x={x + 10} y={20} size={39} alert={alert(i)} bus={isBus} onAlert={onAlert} />
            {stackedTime(x + 84, mins(arrivalMinutes[i]), 46, 9, clock(i) ? `min · ${clock(i)}` : "min", tone(i))}
          </div>
        );
      })}
    </div>
  );
}

// Citi Bike: a purple rounded box inside the card, running to the card's end.
// E-bikes and bikes sit on the same dark circle, as in the Citi Bike app.
// 2 and 3 tiles always add open parking spots (the P), each group in an equal
// third; 1 tile shows them only when the "show open docks" setting is on.
const CB_BOX = "#ac2a9e";
const CB_DISC = "#690061";
export function CitibikeTile({ data, span = 1 }: { data: CitibikeData; span?: 1 | 2 | 3 }) {
  const w = spanWidth(span);
  const hasDocks = data.docks !== undefined && data.docks !== null;
  const parking = hasDocks && (span > 1 || !!data.docksOn1);
  const d = span === 1 ? (parking ? 30 : 42) : span === 2 ? 46 : 50;
  const digits = String(data.ebikes).length + String(data.bikes).length + (parking ? String(data.docks).length : 0);
  // 1 tile: shrink the counts when they would crowd the box.
  const fs = span === 1 ? (parking ? (digits > 4 ? 20 : 24) : digits > 3 ? 32 : 36) : span === 2 ? 42 : 48;
  const disc = (inner: JSX.Element) => (
    <div style={{ width: d, height: d, borderRadius: "50%", backgroundColor: CB_DISC, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>{inner}</div>
  );
  const group = (key: string, icon: JSX.Element, value: number, label: string) => (
    <div key={key} style={{ flex: span === 1 ? undefined : 1, display: "flex", alignItems: "center", justifyContent: "center", gap: Math.round(fs * 0.22), whiteSpace: "nowrap", fontFamily: font, color: "#fff" }}>
      {disc(icon)}
      <span style={{ fontSize: fs, fontWeight: 700, lineHeight: 1 }}>{value}</span>
      {span === 3 && <span style={{ fontSize: 17, color: "#f1d6ef", marginLeft: -2 }}>{label}</span>}
    </div>
  );
  return (
    <div style={{ position: "relative", width: w, height: CARD_H }}>
      <div style={card(0, w)} />
      <img src={citibikeLogo} alt="Citibike" style={{ position: "absolute", left: 15 - 26, top: 39 - 8, width: 52, height: 16, transform: "rotate(-90deg)" }} />
      <div style={{ position: "absolute", left: 30, top: 8, width: w - 38, height: CARD_H - 16, borderRadius: 14, backgroundColor: CB_BOX, display: "flex", alignItems: "center", justifyContent: "space-around", padding: span === 1 ? "0 6px" : span === 2 ? "0 10px" : "0 16px", boxSizing: "border-box" }}>
        {group("e", <><img src={bike} alt="e-bikes" style={{ width: d * 0.56, transform: "scaleX(-1)" }} /><img src={ebikeBoltWhite} alt="" style={{ width: d * 0.42, marginTop: d * 0.03 }} /></>, data.ebikes, "E-bikes")}
        {group("b", <img src={bike} alt="bikes" style={{ width: d * 0.62, transform: "scaleX(-1)" }} />, data.bikes, "Bikes")}
        {parking && group("p", <div style={{ width: d * 0.56, height: d * 0.56, borderRadius: "50%", border: `${Math.max(2, d * 0.055)}px solid #fff`, boxSizing: "border-box", display: "flex", alignItems: "center", justifyContent: "center", fontFamily: font, fontWeight: 700, fontSize: d * 0.4, color: "#fff", lineHeight: 1 }}>P</div>, data.docks as number, "Spots")}
      </div>
    </div>
  );
}

export function DrivingTile({ data, span = 1, clock24 }: { data: DrivingData; span?: 1 | 2 | 3; clock24?: boolean }) {
  if (span > 1) return <DrivingWide data={data} span={span as 2 | 3} clock24={clock24} />;
  const hrs = Math.floor(data.minutes / 60);
  const rest = data.minutes % 60;
  const stack = (x: number, value: number, label: string) => (
    <>
      <Text x={x} y={data.delayed ? 1 : 9} size={40} bold center>{value}</Text>
      <Text x={x} y={data.delayed ? 44 : 52} size={16} center>{label}</Text>
    </>
  );
  return (
    <div style={{ position: "relative", width: 246, height: CARD_H }}>
      <div style={card(0, 246)} />
      {data.interstate ? (
        <div style={{ position: "absolute", left: 10, top: 16, width: 49, height: 49 }}>
          <img src={data.interstate.length >= 3 ? shieldWide : shieldNarrow} alt={`I-${data.interstate}`} style={{ width: "100%", height: "100%", objectFit: "contain" }} />
          <span style={{ position: "absolute", left: 0, right: 0, top: 17, textAlign: "center", fontFamily: font, fontWeight: 700, fontSize: data.interstate.length >= 3 ? 17 : 21, color: "#fff" }}>{data.interstate}</span>
        </div>
      ) : (
        <img src={carIcon} alt="driving" style={{ position: "absolute", left: 11, top: 26, width: 40, height: 24, objectFit: "cover" }} />
      )}
      <div style={{ position: "absolute", left: 63, top: 0, height: CARD_H, width: hrs ? 76 : 98, display: "flex", alignItems: "center", fontFamily: font, fontSize: hrs ? 17 : 20, lineHeight: 1.15, color: "#fff", overflow: "hidden" }}>
        <span>Via<br />{data.via}</span>
      </div>
      {hrs ? (
        <>
          {stack(159, hrs, "Hrs")}
          <Text x={182} y={data.delayed ? 17 : 25} size={18} bold center>+</Text>
          {stack(212, rest, "Mins")}
        </>
      ) : stack(196, rest, "Mins")}
      {data.delayed && (
        <div style={{ position: "absolute", left: 156, top: 60, width: 74, height: 15, borderRadius: 8, backgroundColor: "#ee352e" }}>
          <AlertMark x={4} y={2} size={11} />
          <Text x={20} y={2} size={9}>Traffic delay</Text>
        </div>
      )}
    </div>
  );
}

// 2- and 3-tile driving: one wide card with the route name, the arrival time
// and the drive time.
function DrivingWide({ data, span, clock24 }: { data: DrivingData; span: 2 | 3; clock24?: boolean }) {
  const w = spanWidth(span);
  const big = span === 3;
  const hrs = Math.floor(data.minutes / 60);
  const rest = data.minutes % 60;
  const at = new Date(Date.now() + data.minutes * 60000);
  const h = at.getHours();
  const arrive = data.minutes > 0
    ? `${clock24 ? String(h).padStart(2, "0") : h % 12 || 12}:${String(at.getMinutes()).padStart(2, "0")}${clock24 ? "" : h >= 12 ? " PM" : " AM"}`
    : "--";
  const delay = (x: number, y: number, width: number, height: number, size: number) => (
    <div style={{ position: "absolute", left: x, top: y, width, height, borderRadius: height / 2, backgroundColor: "#ee352e", display: "flex", alignItems: "center", justifyContent: "center", gap: 5 }}>
      <AlertMark size={size + 1} />
      <span style={{ fontFamily: font, fontSize: size, color: "#fff", whiteSpace: "nowrap", lineHeight: 1 }}>Traffic delay</span>
    </div>
  );
  const nameMax = big ? (data.delayed ? 240 : 360) : (data.delayed ? 178 : 200);
  return (
    <div style={{ position: "relative", width: w, height: CARD_H }}>
      <div style={card(0, w)} />
      {data.interstate ? (
        <div style={{ position: "absolute", left: 14, top: 12, width: 54, height: 54 }}>
          <img src={data.interstate.length >= 3 ? shieldWide : shieldNarrow} alt={`I-${data.interstate}`} style={{ width: "100%", height: "100%", objectFit: "contain" }} />
          <span style={{ position: "absolute", left: 0, right: 0, top: 18, textAlign: "center", fontFamily: font, fontWeight: 700, fontSize: data.interstate.length >= 3 ? 19 : 23, color: "#fff" }}>{data.interstate}</span>
        </div>
      ) : (
        <img src={carIcon} alt="driving" style={{ position: "absolute", left: 14, top: 24, width: 50, height: 30, objectFit: "cover" }} />
      )}
      <span style={{ position: "absolute", left: 82, top: 11, fontFamily: font, fontSize: 14, color: "#cfcfcf", lineHeight: 1.15 }}>Via</span>
      <Text x={82} y={28} size={big ? 30 : 26} bold maxWidth={nameMax}>{data.via}</Text>
      {big ? (
        <>
          <span style={{ position: "absolute", left: w - 250, top: 14, transform: "translateX(-50%)", fontFamily: font, fontSize: 14, color: "#cfcfcf", lineHeight: 1.15 }}>Arrive</span>
          <Text x={w - 250} y={31} size={28} bold center>{arrive}</Text>
          {data.delayed && delay(w - 420, 27, 108, 24, 13)}
        </>
      ) : (
        <>
          <span style={{ position: "absolute", right: 118, top: 54, fontFamily: font, fontSize: 13, color: "#cfcfcf", whiteSpace: "nowrap", lineHeight: 1.15 }}>Arrive {arrive}</span>
          {data.delayed && delay(w - 232, 14, 104, 22, 12)}
        </>
      )}
      {big
        ? inlineTime(20, hrs ? `${hrs}:${String(rest).padStart(2, "0")}` : rest, hrs ? 54 : 64, hrs ? 12 : 6, hrs ? "hrs" : "min")
        : hrs
          ? stackedTime(w - 64, `${hrs}:${String(rest).padStart(2, "0")}`, 44, 11, "hrs")
          : stackedTime(w - 64, rest, 56, 5)}
    </div>
  );
}
