import { aggregate, bucketStart, closedCandles } from "./candles.js";
import { atr, findSwings } from "./engine.js";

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

function wick(rand, scale) {
  return Math.abs(scale) * (0.15 + rand() * 0.35);
}

export function candlesFromCloses(closes, startTime, step, rand, scale) {
  const candles = [];
  let open = closes[0];
  for (let i = 0; i < closes.length; i += 1) {
    const close = closes[i];
    const high = Math.max(open, close) + wick(rand, scale);
    const low = Math.min(open, close) - wick(rand, scale);
    candles.push({
      time: startTime + i * step,
      open,
      high,
      low,
      close,
    });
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
  return {
    m1,
    m5: aggregate(m1, 300),
    m15: aggregate(m1, 900),
  };
}

function noisyTrend(symbol, nowSec, drift) {
  const rand = mulberry32(hashName(symbol.name));
  const scale = Math.max(symbol.demoStart * (symbol.vol / 100) * 0.0015, symbol.demoStart * 0.0004);
  const length = 420;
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
    for (let i = 0; i < barsPerLeg; i += 1) {
      const t = (i + 1) / barsPerLeg;
      closes.push(from + (to - from) * t);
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
  return { history, intent: mode };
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
  const rand = mulberry32((hashName(symbol.name) + bucket) >>> 0);
  const scale = Math.max(symbol.demoStart * 0.00025, 0.0001);
  let price = last.close;
  const m1 = book.m1.slice();
  if (!last || last.time < bucket) {
    const open = last ? last.close : symbol.demoStart;
    price = open + (rand() - 0.5) * scale;
    m1.push({
      time: bucket,
      open,
      high: Math.max(open, price),
      low: Math.min(open, price),
      close: price,
    });
  } else {
    price = last.close + (rand() - 0.48) * scale * 0.35;
    m1[m1.length - 1] = {
      time: last.time,
      open: last.open,
      high: Math.max(last.high, price),
      low: Math.min(last.low, price),
      close: price,
    };
  }
  const spread = book.spread;
  return {
    ...book,
    m1,
    m5: aggregate(m1, 300),
    m15: aggregate(m1, 900),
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
  return null;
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
    if (plan.direction === "long") next.low = Math.min(next.low, close);
    else next.high = Math.max(next.high, close);
    return next;
  });
  const m5 = aggregate(m1, 300);
  const m15 = aggregate(m1, 900);
  return {
    ...book,
    m1,
    m5,
    m15,
    price: close,
    bid: close - book.spread / 2,
    ask: close + book.spread / 2,
  };
}
