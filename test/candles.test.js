import test from "node:test";
import assert from "node:assert/strict";
import { applyTick } from "../public/engine/candles.js";
import { advanceDemoBook, createDemoBook } from "../public/engine/demo.js";
import { SYMBOLS } from "../public/engine/symbols.js";

test("ticks build a candle wick from the high and the low", () => {
  let candles = applyTick([], 60, 120, 100);
  candles = applyTick(candles, 60, 121, 104);
  candles = applyTick(candles, 60, 122, 97);
  candles = applyTick(candles, 60, 123, 101);
  assert.equal(candles.length, 1);
  assert.equal(candles[0].open, 100);
  assert.equal(candles[0].high, 104);
  assert.equal(candles[0].low, 97);
  assert.equal(candles[0].close, 101);
});

test("demo ticks inside one minute produce a wick beyond the body", () => {
  const symbol = SYMBOLS.find((item) => item.name === "Volatility 90 Index");
  const start = 1_700_000_040;
  let book = createDemoBook(symbol, start);
  const bucket = Math.floor((start + 60) / 60) * 60;
  for (let sec = bucket; sec < bucket + 60; sec += 1) {
    book = advanceDemoBook(book, symbol, sec);
  }
  const candle = book.m1.at(-1);
  assert.equal(candle.time, bucket);
  assert.ok(candle.high >= Math.max(candle.open, candle.close));
  assert.ok(candle.low <= Math.min(candle.open, candle.close));
  const wick = candle.high - Math.max(candle.open, candle.close) + (Math.min(candle.open, candle.close) - candle.low);
  assert.ok(wick > 0, "a minute of demo ticks should leave a wick");
});

test("demo history candles keep a wick beside the body", () => {
  const symbol = SYMBOLS.find((item) => item.name === "Volatility 90 Index");
  const book = createDemoBook(symbol, 1_700_000_040);
  const shares = book.m1.slice(-40).map((candle) => {
    const range = candle.high - candle.low;
    const wick = candle.high - Math.max(candle.open, candle.close) + (Math.min(candle.open, candle.close) - candle.low);
    return range > 0 ? wick / range : 0;
  });
  const median = shares.slice().sort((a, b) => a - b)[Math.floor(shares.length / 2)];
  assert.ok(median > 0.25, `median wick share ${median}`);
  for (const candle of book.m5.slice(-12)) {
    assert.ok(candle.high >= Math.max(candle.open, candle.close));
    assert.ok(candle.low <= Math.min(candle.open, candle.close));
    assert.ok(candle.high > candle.low);
  }
});
