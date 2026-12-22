import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SignalStore } from "../public/engine/store.js";
import { SYMBOLS } from "../public/engine/symbols.js";
import { TIMEFRAME_IDS } from "../public/engine/timeframes.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const store = new SignalStore();

app.disable("x-powered-by");
app.use(express.static(path.join(__dirname, "..", "public")));

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    alertsOnly: true,
    orderPlacement: false,
    symbols: 25,
  });
});

app.get("/api/chart/status", (_req, res) => {
  res.json({
    ok: true,
    alertsOnly: true,
    orderPlacement: false,
    chartQuotes: true,
  });
});

app.get("/api/chart/candles", async (req, res) => {
  const symbol = String(req.query.symbol || "");
  const timeframe = String(req.query.tf || "");
  const count = Math.min(Math.max(Number(req.query.count) || 140, 20), 500);
  if (!SYMBOLS.some((item) => item.tvSymbol === symbol) || !TIMEFRAME_IDS.includes(timeframe)) {
    res.status(400).json({ error: "Unknown chart symbol or timeframe", candles: [] });
    return;
  }
  try {
    const candles = await store.chart.candles(symbol, timeframe, count);
    res.json({ symbol, timeframe, candles });
  } catch (error) {
    res.status(502).json({
      error: error.message || "Chart quote unavailable",
      candles: [],
    });
  }
});

app.get("/api/chart/quotes", (_req, res) => {
  const quotes = [];
  for (const quote of store.chart.latestQuotes.values()) quotes.push(quote);
  res.json({ quotes });
});

app.get("/api/snapshot", (_req, res) => {
  res.json(store.snapshot());
});

app.get("/api/symbols/:name", (req, res) => {
  const name = decodeURIComponent(req.params.name);
  store.watch(name);
  const detail = store.detail(name);
  if (!detail) {
    res.status(404).json({ error: "Unknown symbol" });
    return;
  }
  res.json(detail);
});

app.get("/api/stream", (req, res) => {
  const name = String(req.query.symbol || "");
  store.watch(name);
  const detail = store.detail(name);
  if (!detail) {
    res.status(404).json({ error: "Unknown symbol" });
    return;
  }
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
  });
  res.write(`event: state\ndata: ${JSON.stringify(store.detail(name))}\n\n`);
  const stop = store.onUpdate((event) => {
    if (event.name !== name) return;
    res.write(`event: ${event.kind}\ndata: ${JSON.stringify(event.payload)}\n\n`);
  });
  const heartbeat = setInterval(() => {
    res.write(": keep-alive\n\n");
  }, 15000);
  res.on("close", () => {
    clearInterval(heartbeat);
    stop();
  });
});

app.get("/api/alerts", (_req, res) => {
  res.json({ alerts: store.snapshot().alerts });
});

app.get("/api/outcomes", (_req, res) => {
  const snap = store.snapshot();
  res.json({ outcomes: snap.outcomes, openSetups: snap.openSetups });
});

app.get("/api/records", (_req, res) => {
  res.json(store.recordsView());
});

app.get("/api/analysis", (_req, res) => {
  const snap = store.snapshot();
  res.json({
    engine: snap.analysisEngine,
    model: null,
    note: snap.analysisNote,
    cycles: snap.analysisCycles,
    lastAnalysisAt: snap.lastAnalysisAt,
    symbols: snap.symbols.map((row) => ({
      name: row.name,
      status: row.status,
      agreement: row.agreement,
      trap: row.trap,
      followThrough: row.followThrough,
      strategy: row.strategy,
      analysisUpdatedAt: row.analysisUpdatedAt,
    })),
  });
});

// Alerts only. No route places, modifies, or closes an order.
app.use("/api", (_req, res) => {
  res.status(404).json({ error: "Not found. This platform is alerts only." });
});

export const started = store.start();
export default app;

await started;
