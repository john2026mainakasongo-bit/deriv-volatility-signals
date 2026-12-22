import { aggregate, applyTick, bucketStart, closedCandles } from "./candles.js";
import { atr, findSwings } from "./engine.js";
import { TIMEFRAMES } from "./timeframes.js";

function seriesFromM1(m1) {
  const series = { m1 };
  for (const tf of TIMEFRAMES) {
    if (tf.id === "m1") continue;
    series[tf.id] = aggregate(m1, tf.seconds);
    if (series[tf.id].length < 36) series[tf.id] = extendSeries(series[tf.id], tf.seconds, 48);
  }
  return series;
}

function extendSeries(candles, step, count) {
  if (!candles.length) return candles;
  const out = candles.map((candle) => ({ ...candle }));
  while (out.length < count) {
    const first = out[0];
    const drift = (first.close - first.open) * 0.35;
    const close = first.open;
    const open = close - drift;
    const high = Math.max(open, close) + Math.abs(first.high - first.low) * 0.35;
    const low = Math.min(open, close) - Math.abs(first.high - first.low) * 0.35;
    out.unshift({ time: first.time - step, open, high, low, close });
  }
  return out;
}

function mulberry32(seed) {
  let t = seed >>> 0;
  return function rand() {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function hashName(name) {
  let h = 2166136261;
  for (let i = 0; i < name.length; i += 1) {
    h ^= name.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function candleFromTicks(time, open, close, rand, scale) {
  const body = Math.abs(close - open);
  const reach = Math.max(body * 0.85, Math.abs(scale) * 1.6, Math.abs(close) * 0.0011);
  const ticks = [open];
  for (let i = 1; i <= 6; i += 1) {
    const along = open + (close - open) * (i / 6);
    ticks.push(along + (rand() - 0.5) * reach * 0.3);
  }
  ticks.push(Math.max(open, close) + reach * (0.55 + rand() * 0.45));
  ticks.push(Math.min(open, close) - reach * (0.55 + rand() * 0.45));
  ticks.push(close);
  return {
    time,
    open,
    high: Math.max(...ticks),
    low: Math.min(...ticks),
    close,
  };
}

export function candlesFromCloses(closes, startTime, step, rand, scale) {
  const candles = [];
  let open = closes[0];
  for (let i = 0; i < closes.length; i += 1) {
    const close = closes[i];
    candles.push(candleFromTicks(startTime + i * step, open, close, rand, scale));
    open = close;
  }
  return candles;
}

function path(length, start, stepFn) {
  const closes = [start];
  for (let i = 1; i < length; i += 1) closes.push(stepFn(closes[i - 1], i));
  return closes;
}

function buildHistory(symbol, nowSec, closes, scale) {
  const end = bucketStart(nowSec, 60) - 60;
  const start = end - (closes.length - 1) * 60;
  const rand = mulberry32(hashName(symbol.name) ^ 0x9e3779b9);
  const m1 = candlesFromCloses(closes, start, 60, rand, scale);
  return seriesFromM1(m1);
}

function noisyTrend(symbol, nowSec, drift) {
  const rand = mulberry32(hashName(symbol.name));
  const scale = Math.max(symbol.demoStart * (symbol.vol / 100) * 0.0015, symbol.demoStart * 0.0004);
  const length = 2200;
  const closes = path(length, symbol.demoStart, (prev) => {
    const shock = (rand() - 0.5) * 2 * scale;
    return Math.max(prev + drift * scale + shock, scale);
  });
  return buildHistory(symbol, nowSec, closes, scale);
}

function stampSwingPath(points, barsPerLeg) {
  const closes = [];
  for (let p = 0; p < points.length - 1; p += 1) {
    const from = points[p];
    const to = points[p + 1];
    const span = to - from;
    for (let i = 0; i < barsPerLeg; i += 1) {
      const t = (i + 1) / barsPerLeg;
      const wobble = i === barsPerLeg - 1 ? 0 : Math.sin((p + 1) * 1.7 + i * 0.9) * Math.abs(span) * 0.22;
      const next = from + span * t + wobble;
      closes.push(Math.min(Math.max(next, Math.min(from, to)), Math.max(from, to)));
    }
  }
  return closes;
}

function uptrendCloses(symbol) {
  const scale = symbol.demoStart * 0.004;
  const base = symbol.demoStart;
  const points = [
    base,
    base + 18 * scale,
    base + 8 * scale,
    base + 28 * scale,
    base + 14 * scale,
    base + 38 * scale,
    base + 20 * scale,
    base + 46 * scale,
  ];
  return { scale, closes: stampSwingPath(points, 60) };
}

function pullbackToLevel(symbol, nowSec, mode) {
  const { scale, closes } = uptrendCloses(symbol);
  let history = buildHistory(symbol, nowSec, closes, scale * 0.2);
  const m5 = closedCandles(history.m5, 300, nowSec);
  const swingLow = findSwings(m5).lows.at(-1);
  const setupAtr = atr(m5) || scale;
  const level = swingLow?.price ?? closes.at(-1);
  const zone = 0.3 * setupAtr;
  const start = history.m1.at(-1).close;
  const target = mode === "triggered" ? level + zone * 0.35 : level + zone * 0.15;
  const steps = 18;
  for (let i = 1; i <= steps; i += 1) {
    closes.push(start + (target - start) * (i / steps));
  }
  if (mode === "watching") {
    // Finish with a non-trigger candle: close slips slightly and stays inside the zone.
    closes.push(target - zone * 0.05);
  } else {
    // Bullish trigger close, still inside the location zone and above the pullback area.
    closes.push(target - zone * 0.2);
    closes.push(target + zone * 0.15);
  }
  history = buildHistory(symbol, nowSec, closes, Math.min(scale * 0.08, zone * 0.15));
  if (mode === "triggered") history = keepTriggerAbovePullback(history, nowSec);
  return { history, intent: mode };
}

function keepTriggerAbovePullback(history, nowSec) {
  const m1 = history.m1.map((candle) => ({ ...candle }));
  const m5 = closedCandles(aggregate(m1, 300), 300, nowSec);
  const swings = findSwings(m5);
  const level = swings.lows.at(-1)?.price;
  const impulse = swings.highs.at(-1);
  const setupAtr = atr(m5);
  const trigger = m1.at(-1);
  if (!trigger || !level || !impulse || !setupAtr) return history;
  const zone = 0.3 * setupAtr;
  const pull = m1.filter((candle) => candle.time >= impulse.time && candle.time < trigger.time);
  if (!pull.length) return history;
  const extreme = pull.reduce((best, candle) => (candle.low < best.low ? candle : best));
  const zoneHigh = level + zone;
  const zoneLow = level - zone;
  const tick = Math.abs(level) * 0.00004;
  if (extreme.high > zoneHigh - tick * 2) {
    extreme.high = Math.max(extreme.open, extreme.close, zoneHigh - tick * 3);
  }
  const need = Math.min(zoneHigh - tick, Math.max(trigger.open + tick, extreme.high + tick, level));
  if (!(need > extreme.high && need > trigger.open && need >= zoneLow && need <= zoneHigh)) return history;
  trigger.close = need;
  trigger.low = Math.max(Math.min(trigger.low, trigger.open, trigger.close), extreme.low + tick);
  trigger.high = Math.max(trigger.high, trigger.open, trigger.close);
  trigger.low = Math.min(trigger.low, trigger.open, trigger.close);
  return seriesFromM1(m1);
}

function scenarioWatching(symbol, nowSec) {
  return pullbackToLevel(symbol, nowSec, "watching");
}

function scenarioTriggered(symbol, nowSec) {
  return pullbackToLevel(symbol, nowSec, "triggered");
}

function scenarioRangeReject(symbol, nowSec) {
  const scale = symbol.demoStart * 0.003;
  const base = symbol.demoStart;
  const points = [];
  let price = base;
  for (let i = 0; i < 16; i += 1) {
    price = i % 2 === 0 ? base + 6 * scale : base - 6 * scale;
    points.push(price);
  }
  const closes = stampSwingPath(points, 24);
  const support = base - 6 * scale;
  closes.push(support + scale * 0.4);
  closes.push(support - scale * 0.15);
  closes.push(support + scale * 0.35);
  return { history: buildHistory(symbol, nowSec, closes, scale * 0.3), intent: "range" };
}

function scenarioUnclear(symbol, nowSec) {
  const scale = symbol.demoStart * 0.004;
  const base = symbol.demoStart;
  const points = [
    base,
    base + 12 * scale,
    base + 4 * scale,
    base + 10 * scale,
    base - 2 * scale,
    base + 14 * scale,
    base + 1 * scale,
  ];
  const closes = stampSwingPath(points, 60);
  return { history: buildHistory(symbol, nowSec, closes, scale * 0.3), intent: "skipped" };
}

const SCENARIOS = {
  "Volatility 5 Index": scenarioWatching,
  "Volatility 15 Index": scenarioTriggered,
  "Volatility 30 Index": scenarioWatching,
  "Volatility 90 Index": scenarioTriggered,
  "Volatility 5 (1s) Index": scenarioUnclear,
  "Volatility 150 (1s) Index": scenarioRangeReject,
  "Volatility 250 (1s) Index": scenarioUnclear,
  "High Frequency Vol 10 Index": scenarioWatching,
  "High Frequency Vol 25 Index": scenarioTriggered,
  "High Frequency Vol 50 Index": scenarioRangeReject,
  "High Frequency Vol 75 Index": scenarioUnclear,
  "High Frequency Vol 100 Index": scenarioWatching,
};

export function createDemoBook(symbol, nowSec) {
  const built = SCENARIOS[symbol.name]
    ? SCENARIOS[symbol.name](symbol, nowSec)
    : { history: noisyTrend(symbol, nowSec, symbol.family === "high-frequency" ? 0.02 : 0.01), intent: "natural" };
  const spread = Math.max(symbol.publishedMinSpread, symbol.demoStart * 0.00005);
  return {
    ...built.history,
    intent: built.intent,
    spread,
    bid: built.history.m1.at(-1).close - spread / 2,
    ask: built.history.m1.at(-1).close + spread / 2,
    price: built.history.m1.at(-1).close,
  };
}

export function advanceDemoBook(book, symbol, nowSec) {
  const last = book.m1.at(-1);
  const bucket = bucketStart(nowSec, 60);
  // One price per demo tick. Seed each second so the minute is not a single straight move.
  const rand = mulberry32((hashName(symbol.name) + nowSec * 1009) >>> 0);
  const scale = Math.max(symbol.demoStart * 0.00025, 0.0001);
  const open = last ? last.close : symbol.demoStart;
  const sameCandle = Boolean(last && last.time === bucket);
  const recent = book.m1.slice(-8);
  const avgRange = recent.length
    ? recent.reduce((sum, candle) => sum + (candle.high - candle.low), 0) / recent.length
    : scale;
  const close = (sameCandle ? last.close : open) + (rand() - 0.48) * scale * (sameCandle ? 0.35 : 1);
  const reach = Math.max(scale, avgRange * 0.28) * (0.7 + rand() * 0.5);
  const ticks = sameCandle
    ? [close + reach, close - reach * 0.75, close]
    : [open, open + reach, open - reach * 0.75, close];
  let m1 = book.m1.slice();
  if (!sameCandle) {
    m1.push({ time: bucket, open, high: open, low: open, close: open });
  }
  for (const tickPrice of ticks) m1 = applyTick(m1, 60, nowSec, tickPrice);
  const price = close;
  const spread = book.spread;
  return {
    ...book,
    ...seriesFromM1(m1),
    price,
    bid: price - spread / 2,
    ask: price + spread / 2,
  };
}

export function seedPrior(symbol, evaluation, nowSec) {
  if (symbol.name === "Volatility 30 Index" && evaluation.plan?.level != null) {
    const enteredAt = bucketStart(nowSec, 300) - 7 * 300;
    return {
      id: `demo-expired-${symbol.name}`,
      status: "watching",
      reason: "Price entered the location zone.",
      plan: {
        ...evaluation.plan,
        enteredAt,
        expiresAt: enteredAt + 6 * 300,
      },
    };
  }
  if (symbol.name === "Volatility 90 Index" && evaluation.plan?.stop != null) {
    return {
      id: `demo-invalid-${symbol.name}`,
      status: "triggered",
      reason: "Closed-candle trigger passed and the checklist passed.",
      plan: evaluation.plan,
    };
  }
  if (symbol.name === "Volatility 15 Index" && evaluation.status === "triggered" && evaluation.plan) {
    const closed = evaluation.chart?.m1 || [];
    const older = closed.at(-6) || evaluation.plan.triggerCandle;
    if (!older) return null;
    return {
      id: `demo-weak-${symbol.name}`,
      status: "triggered",
      reason: "Closed-candle trigger passed and the checklist passed.",
      plan: {
        ...evaluation.plan,
        triggerCandle: older,
        enteredAt: older.time,
      },
    };
  }
  return null;
}

export function stallFollowThrough(book, evaluation, nowSec) {
  if (!evaluation?.plan?.triggerCandle || !book?.m1?.length) return book;
  const trigger = evaluation.plan.triggerCandle;
  const floor = Number.isFinite(evaluation.plan.invalidation)
    ? evaluation.plan.invalidation + Math.abs(evaluation.plan.invalidation) * 0.0002
    : trigger.close;
  const step = Math.max(Math.abs(trigger.close) * 0.00005, 0.02);
  const m1 = book.m1.map((candle) => ({ ...candle }));
  let price = trigger.close;
  for (const candle of m1) {
    if (candle.time <= trigger.time || candle.time + 60 > nowSec) continue;
    const open = price;
    price = Math.max(floor, open - step);
    candle.open = open;
    candle.close = price;
    candle.high = Math.max(open, price) + step * 0.15;
    candle.low = Math.min(open, price) - step * 0.1;
  }
  const last = m1.at(-1);
  return {
    ...book,
    ...seriesFromM1(m1),
    price: last.close,
    bid: last.close - book.spread / 2,
    ask: last.close + book.spread / 2,
  };
}

export function forceInvalidationPrice(book, evaluation, nowSec) {
  if (!evaluation?.plan || evaluation.plan.direction == null) return book;
  const plan = evaluation.plan;
  const closedM5 = book.m5.filter((candle) => candle.time + 300 <= nowSec);
  const target = closedM5.at(-1) || book.m5.at(-2);
  if (!target) return book;
  const close =
    plan.direction === "long"
      ? plan.invalidation - Math.abs(plan.invalidation) * 0.0004 - 0.01
      : plan.invalidation + Math.abs(plan.invalidation) * 0.0004 + 0.01;
  const m1 = book.m1.map((candle) => {
    if (candle.time < target.time || candle.time >= target.time + 300) return candle;
    const next = { ...candle, close };
    next.high = Math.max(next.high, next.open, close);
    next.low = Math.min(next.low, next.open, close);
    return next;
  });
  return {
    ...book,
    ...seriesFromM1(m1),
    price: close,
    bid: close - book.spread / 2,
    ask: close + book.spread / 2,
  };
}
