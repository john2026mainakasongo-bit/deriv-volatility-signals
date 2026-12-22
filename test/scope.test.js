import test from "node:test";
import assert from "node:assert/strict";
import { SYMBOLS } from "../public/engine/symbols.js";
import { readFileSync } from "node:fs";

const EXPECTED = [
  "Volatility 5 Index",
  "Volatility 10 Index",
  "Volatility 15 Index",
  "Volatility 25 Index",
  "Volatility 30 Index",
  "Volatility 50 Index",
  "Volatility 75 Index",
  "Volatility 90 Index",
  "Volatility 100 Index",
  "Volatility 5 (1s) Index",
  "Volatility 10 (1s) Index",
  "Volatility 15 (1s) Index",
  "Volatility 25 (1s) Index",
  "Volatility 30 (1s) Index",
  "Volatility 50 (1s) Index",
  "Volatility 75 (1s) Index",
  "Volatility 90 (1s) Index",
  "Volatility 100 (1s) Index",
  "Volatility 150 (1s) Index",
  "Volatility 250 (1s) Index",
  "High Frequency Vol 10 Index",
  "High Frequency Vol 25 Index",
  "High Frequency Vol 50 Index",
  "High Frequency Vol 75 Index",
  "High Frequency Vol 100 Index",
];

test("dashboard universe is exactly the 25 locked Volatility names", () => {
  assert.deepEqual(SYMBOLS.map((symbol) => symbol.name), EXPECTED);
});

test("server source does not place, modify, or close orders", () => {
  const files = [
    "server.js",
    "server/index.js",
    "public/desk-runtime.js",
    "public/engine/store.js",
    "public/engine/live.js",
    "public/engine/engine.js",
    "public/engine/tradingview.js",
    "public/engine/analysis.js",
    "public/engine/records.js",
    "public/engine/timeframes.js",
    "public/engine/socket.js",
    "public/trade.js",
  ];
  const blob = files.map((file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8")).join("\n");
  assert.equal(/buy_contract|sell_contract|order_send|OrderSend|placeOrder/.test(blob), false);
});
