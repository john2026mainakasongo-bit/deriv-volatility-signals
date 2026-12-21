export const TF = {
  M1: 60,
  M5: 300,
  M15: 900,
};

export function bucketStart(epochSec, granularity) {
  return Math.floor(epochSec / granularity) * granularity;
}

export function markClosed(candles, granularity, nowSec) {
  return candles.map((candle) => ({
    ...candle,
    closed: candle.time + granularity <= nowSec,
  }));
}

export function closedCandles(candles, granularity, nowSec) {
  return markClosed(candles, granularity, nowSec).filter((candle) => candle.closed);
}

export function applyTick(candles, granularity, epochSec, price) {
  const time = bucketStart(epochSec, granularity);
  const next = candles.slice();
  const last = next[next.length - 1];
  if (!last || last.time < time) {
    next.push({ time, open: price, high: price, low: price, close: price });
  } else if (last.time === time) {
    next[next.length - 1] = {
      time,
      open: last.open,
      high: Math.max(last.high, price),
      low: Math.min(last.low, price),
      close: price,
    };
  }
  return next;
}

export function aggregate(m1, granularity) {
  const out = [];
  for (const candle of m1) {
    const time = bucketStart(candle.time, granularity);
    const last = out[out.length - 1];
    if (!last || last.time !== time) {
      out.push({
        time,
        open: candle.open,
        high: candle.high,
        low: candle.low,
        close: candle.close,
      });
    } else {
      last.high = Math.max(last.high, candle.high);
      last.low = Math.min(last.low, candle.low);
      last.close = candle.close;
    }
  }
  return out;
}

export function median(values) {
  if (!values.length) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}
