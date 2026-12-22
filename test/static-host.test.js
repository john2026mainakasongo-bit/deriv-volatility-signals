import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { RecordBook } from "../public/engine/records.js";
import { SignalStore } from "../public/engine/store.js";

test("browser desk modules do not import Node built-ins or the ws package at the top level", () => {
  const files = [
    "public/desk-runtime.js",
    "public/app.js",
    "public/trade.js",
    "public/engine/store.js",
    "public/engine/live.js",
    "public/engine/tradingview.js",
    "public/engine/records.js",
    "public/engine/socket.js",
    "public/engine/symbols.js",
    "public/engine/timeframes.js",
  ];
  for (const file of files) {
    const source = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
    assert.equal(/^\s*import\s+.*from\s+["'](?:node:|ws["'])/m.test(source), false, file);
  }
});

test("trading view keeps every timeframe control in one strip", () => {
  const trade = readFileSync(new URL("../public/trade.js", import.meta.url), "utf8");
  assert.equal(trade.includes("More TF"), false);
  assert.equal(trade.includes("trade-tf-more"), false);
  assert.equal(trade.includes("tf-chips"), false);
  assert.match(trade, /m15: "Bias"/);
  assert.match(trade, /m5: "Setup"/);
  assert.match(trade, /m1: "Trigger"/);
  assert.match(trade, /id="trade-tf"/);
  assert.match(trade, /handleScale/);
  assert.match(trade, /pressedMouseMove:\s*true/);
  assert.match(trade, /subscribeCrosshairMove/);
});

test("browser chart feed can use HTTP chart quotes when the Node API answers", () => {
  const source = readFileSync(new URL("../public/engine/tradingview.js", import.meta.url), "utf8");
  const server = readFileSync(new URL("../server/index.js", import.meta.url), "utf8");
  const nextStatus = readFileSync(new URL("../app/api/chart/status/route.js", import.meta.url), "utf8");
  const nextCandles = readFileSync(new URL("../app/api/chart/candles/route.js", import.meta.url), "utf8");
  const quotes = readFileSync(new URL("../server/chart-quotes.js", import.meta.url), "utf8");
  const statusModule = readFileSync(new URL("../server/chart-status.js", import.meta.url), "utf8");
  assert.match(source, /\/api\/chart\/status/);
  assert.match(source, /\/api\/chart\/candles/);
  assert.match(source, /\/api\/chart\/quotes/);
  assert.match(source, /VOLATILITY_5_INDEX/);
  assert.match(source, /this\.transport === "http"/);
  assert.match(server, /\/api\/chart\/status/);
  assert.match(server, /\/api\/chart\/candles/);
  assert.match(nextStatus, /chartStatus/);
  assert.match(nextStatus, /chart-status/);
  assert.equal(nextStatus.includes("chart-quotes"), false);
  assert.match(nextCandles, /loadChartCandles/);
  assert.match(statusModule, /CHART_SYMBOLS/);
  assert.match(quotes, /loadChartCandles/);
  assert.equal(source.includes("demoStart"), false);
  assert.equal(quotes.includes("demoStart"), false);
});

test("in-page store lists all 25 symbols without writing records", () => {
  const store = new SignalStore({ persist: false });
  const snapshot = store.snapshot();
  assert.equal(snapshot.symbols.length, 25);
  assert.equal(snapshot.alertsOnly, true);
  assert.equal(snapshot.orderPlacement, false);
  assert.equal(store.records.persistEnabled, false);
  const book = new RecordBook({ persist: false });
  assert.equal(book.persistEnabled, false);
});
