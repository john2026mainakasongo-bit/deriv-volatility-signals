import { TradingViewFeed } from "../public/engine/tradingview.js";
import { SYMBOLS } from "../public/engine/symbols.js";
import { TIMEFRAME_IDS } from "../public/engine/timeframes.js";

const CHART_SYMBOLS = new Set(SYMBOLS.map((item) => item.tvSymbol).filter(Boolean));

let feed;

export function chartFeed() {
  if (!feed) {
    feed = new TradingViewFeed();
    feed.connect();
  }
  return feed;
}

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

export async function loadChartCandles(symbol, timeframe, count) {
  const chart = chartFeed();
  const candles = await chart.candles(symbol, timeframe, count);
  const last = candles.at(-1);
  if (last && Number.isFinite(last.close)) {
    chart.latestQuotes.set(`DERIV:${symbol}`, {
      symbol: `DERIV:${symbol}`,
      quote: last.close,
      epoch: last.time,
    });
  }
  return candles;
}

export function chartQuotes() {
  return [...chartFeed().latestQuotes.values()];
}
