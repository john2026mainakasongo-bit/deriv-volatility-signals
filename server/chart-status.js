import { SYMBOLS } from "../public/engine/symbols.js";
import { TIMEFRAME_IDS } from "../public/engine/timeframes.js";

export const CHART_SYMBOLS = new Set(SYMBOLS.map((item) => item.tvSymbol).filter(Boolean));

export function chartStatus() {
  return {
    ok: true,
    alertsOnly: true,
    orderPlacement: false,
    chartQuotes: true,
  };
}

export function readChartQuery(searchParams) {
  const symbol = String(searchParams.get("symbol") || "");
  const timeframe = String(searchParams.get("tf") || "");
  const count = Math.min(Math.max(Number(searchParams.get("count")) || 140, 20), 500);
  if (!CHART_SYMBOLS.has(symbol) || !TIMEFRAME_IDS.includes(timeframe)) {
    return { error: "Unknown chart symbol or timeframe", status: 400 };
  }
  return { symbol, timeframe, count };
}
