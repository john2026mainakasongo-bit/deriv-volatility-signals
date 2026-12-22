import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chartStatus, readChartQuery } from "../server/chart-status.js";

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

test("chart status answers without loading the TradingView socket", () => {
  const status = chartStatus();
  assert.equal(status.chartQuotes, true);
  assert.equal(status.orderPlacement, false);
  const route = readFileSync(new URL("../app/api/chart/status/route.js", import.meta.url), "utf8");
  const statusModule = readFileSync(new URL("../server/chart-status.js", import.meta.url), "utf8");
  assert.equal(route.includes("chart-quotes"), false);
  assert.equal(statusModule.includes("tradingview"), false);
  assert.equal(statusModule.includes("ws"), false);
  assert.match(route, /chart-status/);
});
