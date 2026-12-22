import express from "express";
import path from "node:path";
import { pathToFileURL } from "node:url";
import app, { started } from "./server/index.js";
import { attachChartRelay } from "./server/chart-relay.js";

const port = Number(process.env.PORT || 8787);
const launchedDirectly =
  Boolean(process.argv[1]) && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (typeof express !== "function") {
  throw new Error("Express is required to serve the alerts desk");
}

if (launchedDirectly) {
  const server = app.listen(port, "0.0.0.0", () => {
    console.log(`Alerts-only dashboard listening on http://127.0.0.1:${port}`);
  });
  attachChartRelay(server);
}

await started;

export default app;
