import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SignalStore } from "./store.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const store = new SignalStore();
const port = Number(process.env.PORT || 8787);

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

const started = store.start();

app.listen(port, "0.0.0.0", () => {
  console.log(`Alerts-only dashboard listening on http://127.0.0.1:${port}`);
});

await started;
