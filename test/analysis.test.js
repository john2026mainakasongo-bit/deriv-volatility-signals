import test from "node:test";
import assert from "node:assert/strict";
import { analyzeSymbol, detectTraps, measureFollowThrough } from "../public/engine/analysis.js";
import { TIMEFRAME_IDS } from "../public/engine/timeframes.js";
import { RecordBook } from "../public/engine/records.js";

function c(time, open, high, low, close) {
  return { time, open, high, low, close };
}

function trend(start, step, count, drift, endTime) {
  const candles = [];
  let price = start;
  let time = endTime - (count - 1) * step;
  for (let i = 0; i < count; i += 1) {
    const open = price;
    price = open + drift;
    candles.push(c(time, open, Math.max(open, price) + 0.4, Math.min(open, price) - 0.4, price));
    time += step;
  }
  return candles;
}

const END = 1_700_010_000;

test("analysis covers every loaded timeframe and labels a rules engine", () => {
  const series = {};
  for (const id of TIMEFRAME_IDS) {
    const step = id === "d1" ? 86400 : id.startsWith("h") ? Number(id.slice(1)) * 3600 : Number(id.slice(1)) * 60;
    series[id] = trend(100, step, 40, 0.4, END);
  }
  const analysis = analyzeSymbol({
    series,
    nowSec: END + 86400,
    price: 120,
    evaluation: { status: "scanning", reason: "Bias is clear.", plan: { direction: "long" } },
  });
  assert.equal(analysis.engine, "deterministic rules engine");
  assert.equal(analysis.model, null);
  assert.equal(analysis.trained, false);
  assert.equal(analysis.timeframes.length, TIMEFRAME_IDS.length);
  assert.ok(analysis.agreement.state);
  assert.match(analysis.educational, /not financial advice/i);
  assert.match(analysis.educational, /not a forecast/i);
});

test("a failed break is flagged after price closes back through the broken swing", () => {
  const step = 300;
  const start = END - 12 * step;
  const m5 = [
    c(start + 0 * step, 100, 101, 99, 100.2),
    c(start + 1 * step, 100.2, 102, 100, 101.5),
    c(start + 2 * step, 101.5, 106, 101, 105),
    c(start + 3 * step, 105, 105.2, 103, 103.4),
    c(start + 4 * step, 103.4, 104, 102.5, 103),
    c(start + 5 * step, 103, 103.5, 101, 101.4),
    c(start + 6 * step, 101.4, 102, 100.2, 101),
    c(start + 7 * step, 101, 103, 100.8, 102.4),
    c(start + 8 * step, 102.4, 104, 102, 103.2),
    c(start + 9 * step, 103.2, 107.4, 103, 106.8),
    c(start + 10 * step, 106.8, 106.9, 104.2, 104.6),
    c(start + 11 * step, 104.6, 105, 103.8, 104.1),
  ];
  const flags = detectTraps({
    series: { m5, m1: m5 },
    nowSec: END + 300,
    evaluation: { status: "watching", plan: { direction: "long", level: 106 } },
  });
  assert.equal(flags.some((flag) => flag.kind === "failed-break"), true);
});

test("a long upper wick that closes back is a wick rejection", () => {
  const m1 = [c(END - 60, 10, 10.2, 9.8, 10.1), c(END, 10.1, 12.8, 10.0, 10.2)];
  const flags = detectTraps({
    series: { m1, m5: m1 },
    nowSec: END + 60,
    evaluation: { status: "scanning" },
  });
  assert.equal(flags.some((flag) => flag.kind === "wick-rejection"), true);
});

test("weak follow-through is marked after a published entry stalls", () => {
  const trigger = c(END - 300, 100, 100.4, 99.8, 100.2);
  const later = [
    trigger,
    c(END - 240, 100.2, 100.3, 99.7, 99.8),
    c(END - 180, 99.8, 99.9, 99.4, 99.5),
    c(END - 120, 99.5, 99.6, 99.2, 99.3),
    c(END - 60, 99.3, 99.4, 99.0, 99.1),
  ];
  const follow = measureFollowThrough({
    evaluation: {
      status: "triggered",
      plan: { direction: "long", target: 110, level: 100, triggerCandle: trigger },
    },
    series: { m1: later },
    nowSec: END,
    price: 99.1,
  });
  assert.equal(follow.state, "weak");
});

test("watching status is not changed by a fake-move flag", () => {
  const series = { m1: trend(100, 60, 30, 0.1, END), m5: trend(100, 300, 30, 0.2, END), m15: trend(100, 900, 30, 0.3, END) };
  const analysis = analyzeSymbol({
    series,
    nowSec: END + 60,
    price: 104,
    evaluation: { status: "watching", reason: "Price is in the location zone. The trigger candle has not closed.", plan: { direction: "long", type: "A" } },
  });
  assert.equal(analysis.decision, "watching");
});

test("records keep a snapshot for a symbol and a strategy", () => {
  const book = new RecordBook({ persist: false });
  const analysis = {
    strategy: "type-a",
    updatedAt: Date.now(),
    decision: "triggered",
    reasons: ["Closed-candle trigger passed and the checklist passed."],
    agreement: { state: "partial" },
    trap: { kind: "wick-rejection" },
    followThrough: { state: "weak" },
    engine: "deterministic rules engine",
    price: 100,
    timeframes: [{ id: "m15", state: "up" }],
    traps: [{ kind: "wick-rejection" }],
    notes: [],
  };
  book.remember({ symbol: "Volatility 75 Index", analysis, evaluation: { status: "triggered" } });
  book.markOutcome("Volatility 75 Index", "target");
  const symbolRows = book.forSymbol("Volatility 75 Index");
  assert.equal(symbolRows.length, 1);
  assert.equal(symbolRows[0].strategy, "type-a");
  assert.equal(symbolRows[0].outcome, "target");
  assert.ok(symbolRows[0].snapshot.timeframes.length);
  assert.equal(book.snapshot().strategies["type-a"][0].symbol, "Volatility 75 Index");
});

test("an invalidated record keeps the later outcome on the symbol and the strategy", () => {
  const book = new RecordBook({ persist: false });
  const base = {
    strategy: "type-a",
    updatedAt: Date.now(),
    reasons: ["Price traded through invalidation or the written stop."],
    agreement: { state: "conflict" },
    trap: { kind: "wick-rejection" },
    followThrough: { state: "none" },
    engine: "deterministic rules engine",
    price: 100,
    timeframes: [{ id: "m15", state: "up" }],
    traps: [{ kind: "wick-rejection" }],
    notes: [],
  };
  book.remember({
    symbol: "Volatility 25 (1s) Index",
    analysis: { ...base, decision: "watching" },
    evaluation: { status: "watching" },
  });
  book.markOutcome("Volatility 25 (1s) Index", "invalidation");
  book.remember({
    symbol: "Volatility 25 (1s) Index",
    analysis: { ...base, decision: "invalidated", updatedAt: Date.now() + 1 },
    evaluation: { status: "invalidated" },
    outcome: "invalidation",
  });
  const symbolRows = book.forSymbol("Volatility 25 (1s) Index");
  assert.equal(symbolRows[0].decision, "invalidated");
  assert.equal(symbolRows[0].outcome, "invalidation");
  assert.equal(book.snapshot().strategies["type-a"][0].outcome, "invalidation");
});

test("expiry, stop, and target are stored when the setup finishes", () => {
  const book = new RecordBook({ persist: false });
  const analysis = {
    strategy: "type-a",
    updatedAt: Date.now(),
    decision: "triggered",
    reasons: ["Closed-candle trigger passed and the checklist passed."],
    agreement: { state: "partial" },
    trap: null,
    followThrough: { state: "holding" },
    engine: "deterministic rules engine",
    price: 100,
    timeframes: [{ id: "m5", state: "up" }],
    traps: [],
    notes: [],
  };
  book.remember({ symbol: "Volatility 75 Index", analysis, evaluation: { status: "triggered" } });
  book.markOutcome("Volatility 75 Index", "target");
  book.remember({
    symbol: "Volatility 75 Index",
    analysis: { ...analysis, updatedAt: Date.now() + 1 },
    evaluation: { status: "triggered" },
  });
  assert.equal(book.forSymbol("Volatility 75 Index")[0].outcome, "target");

  book.remember({
    symbol: "Volatility 50 Index",
    analysis: { ...analysis, decision: "watching" },
    evaluation: { status: "watching" },
  });
  book.remember({
    symbol: "Volatility 50 Index",
    analysis: { ...analysis, decision: "expired", updatedAt: Date.now() + 2 },
    evaluation: { status: "expired" },
    outcome: "expiry",
  });
  assert.equal(book.forSymbol("Volatility 50 Index")[0].outcome, "expiry");

  book.remember({
    symbol: "Volatility 25 Index",
    analysis: { ...analysis, decision: "invalidated" },
    evaluation: { status: "invalidated" },
    outcome: "stop",
  });
  assert.equal(book.forSymbol("Volatility 25 Index")[0].outcome, "stop");
  assert.equal(book.snapshot().strategies["type-a"].find((row) => row.symbol === "Volatility 25 Index").outcome, "stop");
});
