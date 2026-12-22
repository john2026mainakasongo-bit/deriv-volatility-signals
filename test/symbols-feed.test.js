import test from "node:test";
import assert from "node:assert/strict";
import { SYMBOLS } from "../public/engine/symbols.js";

test("names missing from the public options feed have a Deriv chart symbol", () => {
  const chart = SYMBOLS.filter((symbol) => !symbol.apiCode);
  assert.equal(chart.length, 12);
  assert.deepEqual(chart.map((symbol) => symbol.tvSymbol), [
    "VOLATILITY_5_INDEX",
    "VOLATILITY_15_INDEX",
    "VOLATILITY_30_INDEX",
    "VOLATILITY_90_INDEX",
    "VOLATILITY_5_1S_INDEX",
    "VOLATILITY_150_1S_INDEX",
    "VOLATILITY_250_1S_INDEX",
    "HIGH_FREQUENCY_VOL_10_INDEX",
    "HIGH_FREQUENCY_VOL_25_INDEX",
    "HIGH_FREQUENCY_VOL_50_INDEX",
    "HIGH_FREQUENCY_VOL_75_INDEX",
    "HIGH_FREQUENCY_VOL_100_INDEX",
  ]);
});
