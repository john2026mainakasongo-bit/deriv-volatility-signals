import test from "node:test";
import assert from "node:assert/strict";
import { atr, classifyBias, clipEntryZone, evaluateSymbol, findSwings, orderPlanLevels, trapAgainst, triggerCandleLeftLevel } from "../public/engine/engine.js";
import { closedCandles } from "../public/engine/candles.js";

function c(time, open, high, low, close) {
  return { time, open, high, low, close };
}

function seriesFromTurns(turns, step, endTime) {
  const barsPerLeg = 6;
  const count = (turns.length - 1) * barsPerLeg;
  const start = endTime - (count - 1) * step;
  const candles = [];
  let time = start;
  let price = turns[0];
  for (let t = 0; t < turns.length - 1; t += 1) {
    const next = turns[t + 1];
    for (let i = 0; i < barsPerLeg; i += 1) {
      const open = price;
      price = open + (next - open) / (barsPerLeg - i);
      const peak = i === barsPerLeg - 1;
      const high = Math.max(open, price) + (peak ? 1.2 : 0.05);
      const low = Math.min(open, price) - (peak ? 1.2 : 0.05);
      candles.push(c(time, open, high, low, price));
      time += step;
    }
  }
  return candles;
}

const END = 1_700_010_000;

test("swing is unmarked until two right-hand candles exist", () => {
  const candles = [
    c(1, 10, 11, 9, 10),
    c(2, 10, 12, 9, 11),
    c(3, 11, 15, 10, 14),
    c(4, 14, 14.5, 12, 13),
  ];
  const early = findSwings(candles);
  assert.equal(early.highs.length, 0);
  candles.push(c(5, 13, 13.5, 11, 12));
  const confirmed = findSwings(candles);
  assert.equal(confirmed.highs.length, 1);
  assert.equal(confirmed.highs[0].price, 15);
});

test("forming candle is excluded from closed set", () => {
  const candles = [c(100, 1, 1, 1, 1), c(160, 1, 2, 1, 2)];
  const closed = closedCandles(candles, 60, 170);
  assert.equal(closed.length, 1);
  assert.equal(closed[0].time, 100);
});

test("unclear bias is classified when swings disagree", () => {
  const candles = seriesFromTurns([100, 120, 108, 116, 100, 124, 110], 900, END);
  const bias = classifyBias(candles);
  assert.equal(bias.state, "unclear");
});

test("up bias needs higher swing high and higher swing low", () => {
  const candles = seriesFromTurns([100, 120, 110, 130, 118, 140, 126, 136], 900, END);
  const bias = classifyBias(candles);
  assert.equal(bias.state, "up");
  assert.ok(atr(candles) > 0);
});

test("a setup is skipped when M5 structure points against the M15 bias", () => {
  const m15 = seriesFromTurns([100, 120, 110, 132, 118, 142, 126, 138], 900, END);
  const m5 = seriesFromTurns([150, 140, 146, 136, 142, 132, 138, 134], 300, END);
  const m1 = seriesFromTurns([132.3, 131.6, 131.9, 131.2, 131.5, 131, 131.1, 130.8], 60, END);
  const h1 = seriesFromTurns([100, 120, 110, 132, 118, 142, 126, 138], 3600, END);
  const result = evaluateSymbol({
    m1,
    m5,
    m15,
    h1,
    price: 130.8,
    spread: 0.2,
    spreadHistory: [0.2, 0.2, 0.2, 0.2, 0.2, 0.2],
    nowSec: END + 60,
  });
  assert.equal(classifyBias(m15).state, "up");
  assert.equal(classifyBias(m5).state, "down");
  assert.equal(result.status, "skipped");
  assert.match(result.reason, /M5 structure points against this setup/);
});

test("a setup is skipped when H1 structure points against the M15 bias", () => {
  const m15 = seriesFromTurns([100, 120, 110, 132, 118, 142, 126, 138], 900, END);
  const m5 = seriesFromTurns([120, 136, 128, 142, 132, 146, 136, 140], 300, END);
  const m1 = seriesFromTurns([136, 135.4, 135.8, 135.2, 135.5, 135.1, 135.3, 135], 60, END);
  const h1 = seriesFromTurns([140, 120, 130, 110, 122, 100, 112, 104], 3600, END);
  const result = evaluateSymbol({
    m1,
    m5,
    m15,
    h1,
    price: 135,
    spread: 0.2,
    spreadHistory: [0.2, 0.2, 0.2, 0.2, 0.2, 0.2],
    nowSec: END + 60,
  });
  assert.equal(classifyBias(h1).state, "down");
  assert.equal(result.status, "skipped");
  assert.match(result.reason, /H1 structure points against this setup/);
});

test("a fake-move flag against the setup blocks a new entry", () => {
  assert.equal(trapAgainst({ kind: "wick-rejection", side: "up", reason: "Upper wick." }, "long")?.kind, "wick-rejection");
  assert.equal(trapAgainst({ kind: "wick-rejection", side: "down", reason: "Lower wick." }, "long"), null);
  assert.equal(trapAgainst({ kind: "setup-failed", side: "up", reason: "Failed." }, "long"), null);
});

test("a new setup waits when H1 confirmation is not ready", () => {
  const m15 = seriesFromTurns([100, 120, 110, 132, 118, 142, 126, 138], 900, END);
  const m5 = seriesFromTurns([120, 136, 128, 142, 132, 146, 136, 140], 300, END);
  const m1 = seriesFromTurns([136, 135.4, 135.8, 135.2, 135.5, 135.1, 135.3, 135], 60, END);
  const input = {
    m1,
    m5,
    m15,
    price: 135,
    spread: 0.2,
    spreadHistory: [0.2, 0.2, 0.2, 0.2, 0.2, 0.2],
    nowSec: END + 60,
  };
  const waiting = evaluateSymbol(input);
  assert.equal(waiting.status, "scanning");
  assert.match(waiting.reason, /H1 confirmation is not ready/);
  const ready = evaluateSymbol({
    ...input,
    h1: seriesFromTurns([100, 120, 110, 132, 118, 142, 126, 138], 3600, END),
  });
  assert.equal(ready.status, "watching");
});

test("unclear bias skips and does not publish a trigger", () => {
  const m15 = seriesFromTurns([100, 118, 110, 124, 106, 132, 98, 120], 900, END);
  const m5 = seriesFromTurns([100, 110, 104, 112, 106, 114, 108], 300, END);
  const m1 = seriesFromTurns([100, 104, 102, 105, 103, 106, 104], 60, END);
  const now = END + 60;
  const result = evaluateSymbol({
    m1,
    m5,
    m15,
    price: m1.at(-1).close,
    spread: 0.2,
    spreadHistory: [0.2, 0.2, 0.2, 0.2, 0.2, 0.2],
    nowSec: now,
  });
  assert.equal(result.status, "skipped");
  assert.match(result.reason, /swing|unclear|neither/i);
});

test("open trigger candle cannot publish a triggered alert", () => {
  const m15 = seriesFromTurns([100, 120, 110, 132, 118, 142, 126, 138], 900, END);
  const m5 = seriesFromTurns([120, 130, 124, 136, 128, 140, 130, 133], 300, END);
  const m1 = seriesFromTurns([130, 132, 131, 133, 131.5, 132.2, 131.8], 60, END);
  const last = m1.at(-1);
  const now = last.time + 10;
  const result = evaluateSymbol({
    m1,
    m5,
    m15,
    price: last.close,
    spread: 0.2,
    spreadHistory: [0.2, 0.2, 0.2, 0.2, 0.2, 0.2],
    nowSec: now,
  });
  assert.notEqual(result.status, "triggered");
});

test("watching expires after six setup candles", () => {
  const m15 = seriesFromTurns([100, 120, 110, 132, 118, 142, 126, 138], 900, END);
  const m5 = seriesFromTurns([120, 130, 124, 136, 128, 140, 130, 133, 131, 132, 131.5, 132], 300, END);
  const m1 = seriesFromTurns([131, 132, 131.4, 131.8, 131.2, 131.6, 131.3], 60, END);
  const enteredAt = m5.at(-8).time;
  const result = evaluateSymbol({
    m1,
    m5,
    m15,
    price: m1.at(-1).close,
    spread: 0.2,
    spreadHistory: [0.2, 0.2, 0.2, 0.2, 0.2, 0.2],
    nowSec: END + 60,
    prior: {
      id: "exp-1",
      status: "watching",
      plan: {
        direction: "long",
        invalidation: 100,
        stop: 99,
        enteredAt,
        expiresAt: enteredAt + 1800,
        level: 130,
      },
    },
  });
  assert.equal(result.status, "expired");
});

test("setup close beyond invalidation marks the alert invalidated", () => {
  const m15 = seriesFromTurns([100, 120, 110, 132, 118, 142, 126, 138], 900, END);
  const m5 = seriesFromTurns([120, 130, 124, 136, 128, 140, 130, 120], 300, END);
  const closedIndex = m5.findLastIndex((candle) => candle.time + 300 <= END + 60);
  m5[closedIndex] = c(m5[closedIndex].time, 121, 122, 118, 119);
  const m1 = seriesFromTurns([122, 121, 120, 119.5, 119.2, 119.1, 119], 60, END);
  const result = evaluateSymbol({
    m1,
    m5,
    m15,
    price: 119,
    spread: 0.2,
    spreadHistory: [0.2, 0.2, 0.2, 0.2, 0.2, 0.2],
    nowSec: END + 60,
    prior: {
      id: "inv-1",
      status: "triggered",
      plan: { direction: "long", invalidation: 120, stop: 118.5, level: 124 },
    },
  });
  assert.equal(result.status, "invalidated");
});

test("watching setup is invalidated when price trades through the written stop", () => {
  const m15 = seriesFromTurns([100, 120, 110, 132, 118, 142, 126, 138], 900, END);
  const m5 = seriesFromTurns([120, 130, 124, 136, 128, 140, 130, 133], 300, END);
  const m1 = seriesFromTurns([133, 132, 131, 130, 129, 128, 127], 60, END);
  const result = evaluateSymbol({
    m1,
    m5,
    m15,
    price: 98.5,
    spread: 0.2,
    spreadHistory: [0.2, 0.2, 0.2, 0.2, 0.2, 0.2],
    nowSec: END + 60,
    prior: {
      id: "watch-stop-1",
      status: "watching",
      plan: { direction: "long", invalidation: 100, stop: 99, level: 104, enteredAt: m5.at(-2).time },
    },
  });
  assert.equal(result.status, "invalidated");
  assert.equal(result.plan.stop, 99);
});

test("watching long is invalidated when price trades through invalidation", () => {
  const m15 = seriesFromTurns([100, 120, 110, 132, 118, 142, 126, 138], 900, END);
  const m5 = seriesFromTurns([120, 130, 124, 136, 128, 140, 130, 133], 300, END);
  const m1 = seriesFromTurns([133, 132, 131.5, 131, 130.5, 130, 129.5], 60, END);
  const result = evaluateSymbol({
    m1,
    m5,
    m15,
    price: 99.5,
    spread: 0.2,
    spreadHistory: [0.2, 0.2, 0.2, 0.2, 0.2, 0.2],
    nowSec: END + 60,
    prior: {
      id: "watch-inv-1",
      status: "watching",
      plan: { direction: "long", invalidation: 100, stop: 99, level: 104, enteredAt: m5.at(-2).time },
    },
  });
  assert.equal(result.status, "invalidated");
});

test("watching short is invalidated when price trades through invalidation", () => {
  const m15 = seriesFromTurns([140, 120, 130, 110, 122, 100, 112, 104], 900, END);
  const m5 = seriesFromTurns([120, 110, 116, 106, 112, 102, 108, 105], 300, END);
  const m1 = seriesFromTurns([105, 106, 105.5, 106.2, 105.8, 106.4, 106], 60, END);
  const result = evaluateSymbol({
    m1,
    m5,
    m15,
    price: 111,
    spread: 0.2,
    spreadHistory: [0.2, 0.2, 0.2, 0.2, 0.2, 0.2],
    nowSec: END + 60,
    prior: {
      id: "watch-inv-short",
      status: "watching",
      plan: { direction: "short", invalidation: 110, stop: 112, level: 106, enteredAt: m5.at(-2).time },
    },
  });
  assert.equal(result.status, "invalidated");
});

test("watching setup stays open when price leaves the zone but has not hit invalidation or the stop", () => {
  const m15 = seriesFromTurns([140, 120, 130, 110, 122, 100, 112, 104], 900, END);
  const m5 = seriesFromTurns([120, 110, 116, 106, 112, 102, 108, 105], 300, END);
  const m1 = seriesFromTurns([105, 104, 103.5, 103, 102.5, 102, 101.5], 60, END);
  const result = evaluateSymbol({
    m1,
    m5,
    m15,
    price: 101,
    spread: 0.2,
    spreadHistory: [0.2, 0.2, 0.2, 0.2, 0.2, 0.2],
    nowSec: END + 60,
    prior: {
      id: "watch-hold-short",
      status: "watching",
      plan: {
        type: "A",
        direction: "short",
        invalidation: 110,
        stop: 112,
        level: 106,
        zoneLow: 104,
        zoneHigh: 108,
        target: 90,
        buffer: 0.4,
        enteredAt: m5.at(-2).time,
        expiresAt: m5.at(-2).time + 1800,
      },
    },
  });
  assert.equal(result.status, "watching");
  assert.equal(result.plan.stop, 112);
  assert.equal(result.plan.invalidation, 110);
  assert.equal(result.id, "watch-hold-short");
});

test("triggered setup stays triggered until price trades through invalidation or the written stop", () => {
  const m15 = seriesFromTurns([140, 120, 130, 110, 122, 100, 112, 104], 900, END);
  const m5 = seriesFromTurns([120, 110, 116, 106, 112, 102, 108, 105], 300, END);
  const m1 = seriesFromTurns([105, 104, 103.5, 103, 102.5, 102, 101.5], 60, END);
  const result = evaluateSymbol({
    m1,
    m5,
    m15,
    price: 101,
    spread: 0.2,
    spreadHistory: [0.2, 0.2, 0.2, 0.2, 0.2, 0.2],
    nowSec: END + 60,
    prior: {
      id: "trig-hold-short",
      status: "triggered",
      reason: "Closed-candle trigger passed and the checklist passed.",
      plan: {
        type: "A",
        direction: "short",
        invalidation: 110,
        stop: 112,
        level: 106,
        target: 90,
        enteredAt: m5.at(-2).time,
      },
    },
  });
  assert.equal(result.status, "triggered");
  assert.equal(result.plan.stop, 112);
  assert.equal(result.id, "trig-hold-short");
});

test("long entry zone stays above the stop and invalidation", () => {
  const plan = clipEntryZone({
    direction: "long",
    zoneLow: 626.8084,
    zoneHigh: 629.6322,
    stop: 628.1226,
    invalidation: 628.2203,
    entryArea: { low: 626.8084, high: 629.6322 },
  });
  assert.equal(plan.zoneLow, 628.2203);
  assert.equal(plan.zoneHigh, 629.6322);
  assert.ok(plan.zoneLow > plan.stop);
  assert.ok(plan.zoneLow >= plan.invalidation);
});

test("short entry zone stays below the stop and invalidation", () => {
  const plan = clipEntryZone({
    direction: "short",
    zoneLow: 7703.11,
    zoneHigh: 7709.93,
    stop: 7709.30,
    invalidation: 7708.70,
    entryArea: { low: 7703.11, high: 7709.93 },
  });
  assert.equal(plan.zoneHigh, 7708.70);
  assert.equal(plan.zoneLow, 7703.11);
  assert.ok(plan.zoneHigh < plan.stop);
  assert.ok(plan.zoneHigh <= plan.invalidation);
});

test("a long stop stays below invalidation", () => {
  const plan = orderPlanLevels({
    direction: "long",
    stop: 55554.6179,
    invalidation: 55287.8795,
    buffer: 56.71,
  });
  assert.ok(plan.stop < plan.invalidation);
});

test("a short stop stays above invalidation", () => {
  const plan = orderPlanLevels({
    direction: "short",
    stop: 55200,
    invalidation: 55287.8795,
    buffer: 56.71,
  });
  assert.ok(plan.stop > plan.invalidation);
});

test("a long trigger is rejected after the candle trades through the stop", () => {
  assert.equal(triggerCandleLeftLevel({
    direction: "long",
    stop: 13938.077,
    invalidation: 13938.677,
    triggerCandle: { low: 13936.685, high: 13940.471 },
  }), true);
});

test("a short trigger is rejected after the candle trades through invalidation", () => {
  assert.equal(triggerCandleLeftLevel({
    direction: "short",
    stop: 7709.302,
    invalidation: 7708.702,
    triggerCandle: { low: 7706.564, high: 7712.404 },
  }), true);
});
