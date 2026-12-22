import { TradingViewFeed } from "../public/engine/tradingview.js";
import { CHART_SYMBOLS, chartStatus, readChartQuery } from "./chart-status.js";

export { CHART_SYMBOLS, chartStatus, readChartQuery };

let feed;

export function chartFeed() {
  if (!feed) {
    feed = new TradingViewFeed();
    feed.connect();
  }
  return feed;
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
