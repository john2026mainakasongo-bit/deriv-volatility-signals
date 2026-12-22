import test from "node:test";
import assert from "node:assert/strict";
import { SignalStore } from "../public/engine/store.js";
import { SYMBOLS } from "../public/engine/symbols.js";

function candleSet(close) {
  return Array.from({ length: 40 }, (_, index) => ({
    time: 1_700_000_000 + index * 60,
    open: close,
    high: close + 20,
    low: close - 20,
    close: close + index,
  }));
}

function liveFeed() {
  return {
    connect() {},
    onTick() {},
    async candles() {
      return candleSet(4900);
    },
    async subscribe() {},
  };
}

test("a failed Deriv chart quote stays unavailable and does not use the demo scale", async () => {
  const chart = {
    connect() {},
    onQuote() {},
    async candles() {
      throw new Error("Chart quote feed did not connect");
    },
    async subscribe() {},
  };
  const store = new SignalStore({ persist: false, live: liveFeed(), chart });
  try {
    await store.start();
    const row = store.snapshot().symbols.find((item) => item.name === "Volatility 5 Index");
    const symbol = SYMBOLS.find((item) => item.name === "Volatility 5 Index");
    assert.equal(row.feed, "unavailable");
    assert.equal(row.price, null);
    assert.equal(row.reason, "Quote unavailable.");
    assert.equal(store.snapshot().feedSummary.unavailableCount, 12);
    assert.equal(store.snapshot().feedSummary.chartCount, 0);
    assert.equal(store.snapshot().feedSummary.demoCount, 0);
    assert.ok(symbol.demoStart < 20000);
  } finally {
    store.stop();
  }
});

test("a loaded Deriv chart quote keeps the chart price scale", async () => {
  const chart = {
    connect() {},
    onQuote() {},
    async candles() {
      return candleSet(101800);
    },
    async subscribe() {},
  };
  const store = new SignalStore({ persist: false, live: liveFeed(), chart });
  try {
    await store.start();
    const row = store.snapshot().symbols.find((item) => item.name === "Volatility 5 Index");
    assert.equal(row.feed, "chart");
    assert.ok(row.price > 100000);
    assert.equal(store.snapshot().feedSummary.chartCount, 12);
    assert.equal(store.snapshot().feedSummary.unavailableCount, 0);
  } finally {
    store.stop();
  }
});
