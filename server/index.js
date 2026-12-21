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
  const detail = store.detail(name);
  if (!detail) {
    res.status(404).json({ error: "Unknown symbol" });
    return;
  }
  res.json(detail);
});

app.get("/api/alerts", (_req, res) => {
  res.json({ alerts: store.snapshot().alerts });
});

// Alerts only. No route places, modifies, or closes an order.
app.use("/api", (_req, res) => {
  res.status(404).json({ error: "Not found. This platform is alerts only." });
});

await store.start();

app.listen(port, "0.0.0.0", () => {
  console.log(`Alerts-only dashboard listening on http://127.0.0.1:${port}`);
});
