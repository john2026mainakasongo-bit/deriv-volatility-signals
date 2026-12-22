import test from "node:test";
import assert from "node:assert/strict";
import { readChartQuery } from "../server/chart-quotes.js";

test("chart quote API accepts only known Deriv chart symbols and timeframes", () => {
  const ok = readChartQuery(new URLSearchParams({ symbol: "VOLATILITY_5_INDEX", tf: "m1", count: "40" }));
  assert.equal(ok.symbol, "VOLATILITY_5_INDEX");
  assert.equal(ok.timeframe, "m1");
  assert.equal(ok.count, 40);

  const badSymbol = readChartQuery(new URLSearchParams({ symbol: "R_100", tf: "m1" }));
  assert.equal(badSymbol.status, 400);

  const badTf = readChartQuery(new URLSearchParams({ symbol: "VOLATILITY_5_INDEX", tf: "m7" }));
  assert.equal(badTf.status, 400);
});
