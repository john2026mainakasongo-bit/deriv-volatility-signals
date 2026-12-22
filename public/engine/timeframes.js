/** Candle timeframes the public feeds can return. Entry rules still use M15, M5, and M1. */

export const TIMEFRAMES = [
  { id: "m1", label: "M1", seconds: 60, tv: "1", role: "trigger" },
  { id: "m2", label: "M2", seconds: 120, tv: "2" },
  { id: "m3", label: "M3", seconds: 180, tv: "3" },
  { id: "m5", label: "M5", seconds: 300, tv: "5", role: "setup" },
  { id: "m10", label: "M10", seconds: 600, tv: "10" },
  { id: "m15", label: "M15", seconds: 900, tv: "15", role: "bias" },
  { id: "m30", label: "M30", seconds: 1800, tv: "30" },
  { id: "h1", label: "H1", seconds: 3600, tv: "60" },
  { id: "h2", label: "H2", seconds: 7200, tv: "120" },
  { id: "h4", label: "H4", seconds: 14400, tv: "240" },
  { id: "h8", label: "H8", seconds: 28800, tv: "240" },
  { id: "d1", label: "D1", seconds: 86400, tv: "D" },
];

export const TIMEFRAME_IDS = TIMEFRAMES.map((item) => item.id);

export const TIMEFRAME_BY_ID = new Map(TIMEFRAMES.map((item) => [item.id, item]));

export const CORE_TIMEFRAMES = ["m1", "m5", "m15"];

export const EXTRA_TIMEFRAMES = TIMEFRAME_IDS.filter((id) => !CORE_TIMEFRAMES.includes(id));

export function emptySeries() {
  return Object.fromEntries(TIMEFRAME_IDS.map((id) => [id, []]));
}

export function granularityMap() {
  return Object.fromEntries(TIMEFRAMES.map((item) => [item.id, item.seconds]));
}

export function resolutionMap() {
  return Object.fromEntries(TIMEFRAMES.map((item) => [item.id, item.tv]));
}

export function secondsOf(id) {
  return TIMEFRAME_BY_ID.get(id)?.seconds || 60;
}
