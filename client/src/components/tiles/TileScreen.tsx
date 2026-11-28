// The 800x480 tile display: places items with the shared auto-layout and draws
// clock + weather in whatever space it leaves.
import { layoutTiles } from "@shared/tileLayout";
import { COL_X, ROW_Y, LABEL_Y, font, spanWidth } from "./parts";
import { TrainTile, CitibikeTile, DrivingTile, type TrainData, type CitibikeData, type DrivingData } from "./TransitTiles";
import ClockWeatherBlock, { type TileWeather } from "./ClockWeatherBlock";

export type TileScreenItem = { id: string; label: string } & (
  | { kind: "train"; data: TrainData }
  | { kind: "citibike"; data: CitibikeData }
  | { kind: "driving"; data: DrivingData }
);

export default function TileScreen({ items, weather, clock24 = false }: {
  items: TileScreenItem[]; weather: TileWeather; clock24?: boolean;
}) {
  const layout = layoutTiles(items.map((i) => ({ id: i.id, growable: i.kind === "train" })));
  const byId = new Map(items.map((i) => [i.id, i]));
  const { clock } = layout;
  return (
    <div style={{ position: "relative", width: 800, height: 480, backgroundColor: "#000", overflow: "hidden" }}>
      {layout.tiles.map((t) => {
        const item = byId.get(t.id)!;
        return (
          <div key={t.id} data-testid={`tile-${t.id}`}>
            <div style={{ position: "absolute", left: COL_X[t.col] + 9, top: LABEL_Y[t.row], width: spanWidth(t.span) - 9, fontFamily: font, fontSize: 14, fontWeight: 700, color: "#fff", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", lineHeight: "16px" }}>
              {item.label}
            </div>
            <div style={{ position: "absolute", left: COL_X[t.col], top: ROW_Y[t.row] }}>
              {item.kind === "train" ? <TrainTile data={item.data} span={t.span} />
                : item.kind === "citibike" ? <CitibikeTile data={item.data} />
                : <DrivingTile data={item.data} />}
            </div>
          </div>
        );
      })}
      <div style={{ position: "absolute", left: COL_X[clock.col], top: ROW_Y[clock.row] }}>
        <ClockWeatherBlock size={clock.size} rows={clock.rowSpan} clock24={clock24} weather={weather} />
      </div>
    </div>
  );
}
