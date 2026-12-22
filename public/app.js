import { createTradeView } from "./trade.js";
import { loadDeskDetail, loadDeskSnapshot } from "./desk-runtime.js";

const app = document.getElementById("app");
const banner = document.getElementById("banner");
const state = { snapshot: null, filter: "all", chartTf: "m5" };
const tradeView = createTradeView(app, {
  num,
  pill,
  feedPill,
});

function route() {
  const hash = location.hash.replace(/^#/, "") || "/";
  const onTrade = hash === "/trade" || hash.startsWith("/trade/");
  document.body.classList.toggle("trade-mode", onTrade);
  if (state.snapshot) setBanner(state.snapshot);
  document.querySelectorAll("nav a").forEach((link) => {
    const nav = link.dataset.nav;
    link.classList.toggle(
      "active",
      link.getAttribute("href") === `#${hash}` ||
        (hash.startsWith("/symbol/") && nav === "overview") ||
        (onTrade && nav === "trade"),
    );
  });
  if (!onTrade) tradeView.leave();
  if (hash.startsWith("/trade/")) return tradeView.show(state.snapshot, decodeURIComponent(hash.slice("/trade/".length)));
  if (hash === "/trade") return tradeView.show(state.snapshot);
  if (hash.startsWith("/symbol/")) return renderSymbol(decodeURIComponent(hash.slice("/symbol/".length)));
  if (hash === "/alerts") return renderAlerts();
  if (hash === "/rules") return renderRules();
  return renderOverview();
}

function fmtTime(ms) {
  if (!ms) return "—";
  const date = new Date(ms > 1e12 ? ms : ms * 1000);
  const gmt = date.toISOString().replace(".000Z", "Z");
  const eat = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Nairobi",
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(date);
  return `${gmt} · ${eat} EAT`;
}

function num(value, digits = 4) {
  if (!Number.isFinite(value)) return "—";
  return Number(value).toLocaleString("en-US", { maximumFractionDigits: digits });
}

function pill(status) {
  return `<span class="pill ${status}">${status}</span>`;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function feedPill(feed) {
  const label = feed === "live"
    ? "live public feed"
    : feed === "chart"
      ? "Deriv chart quote"
      : feed === "unavailable"
        ? "quote unavailable"
        : feed === "demo-fallback"
          ? "demo fallback"
          : "demo feed";
  return `<span class="pill ${feed}">${label}</span>`;
}

function priceCell(row) {
  if (row.feed === "unavailable") return `— <span class="muted">${escapeHtml(row.quoteError || "quote unavailable")}</span>`;
  if (row.feed === "live" || row.feed === "chart") return num(row.price);
  return `${num(row.price)} <span class="muted">demo, not a Deriv price</span>`;
}

function setBanner(snapshot) {
  const live = snapshot.feedSummary.liveCount;
  const chart = snapshot.feedSummary.chartCount || 0;
  const demo = snapshot.feedSummary.demoCount;
  const unavailable = snapshot.feedSummary.unavailableCount || 0;
  banner.hidden = false;
  const onTrade = (location.hash || "").includes("/trade");
  const unavailableNote = unavailable ? ` · <strong>${unavailable} quote unavailable</strong>` : "";
  banner.innerHTML = onTrade
    ? `<strong>${live} live</strong> · <strong>${chart} Deriv chart quotes</strong> · <strong>${demo} demo</strong>${unavailableNote} · Rules engine cycle ${snapshot.analysisCycles || 0} · These prices are not a Kenya MT5 login. Alerts only. Educational, not financial advice, not a forecast.`
    : `<strong>Feed status.</strong> ${live} symbols use live Deriv public prices. ${chart} symbols use TradingView quotes for the Deriv chart, because the public options feed does not list those names. ${demo} symbols use a labeled demo feed.${unavailable ? ` ${unavailable} chart quotes are unavailable.` : ""} These prices are not a Kenya MT5 login. ${snapshot.analysisNote || ""} ${snapshot.kenyaNote}`;
}

async function loadSnapshot() {
  try {
    const snapshot = await loadDeskSnapshot();
    if (!snapshot || !Array.isArray(snapshot.symbols)) throw new Error("Snapshot missing symbols");
    state.snapshot = snapshot;
    setBanner(state.snapshot);
    noteTriggers(state.snapshot);
    const hash = location.hash.replace(/^#/, "") || "/";
    if ((hash === "/trade" || hash.startsWith("/trade/")) && app.dataset.mode === "trade") {
      tradeView.sync(state.snapshot);
      return;
    }
    route();
  } catch {
    if (!state.snapshot) route();
  }
}

function renderOverview() {
  const snap = state.snapshot;
  if (!snap) {
    app.innerHTML = `<p class="muted">Loading symbols…</p>`;
    return;
  }
  const counts = snap.symbols.reduce((acc, row) => {
    acc[row.status] = (acc[row.status] || 0) + 1;
    return acc;
  }, {});
  const filters = ["all", "watching", "triggered", "expired", "invalidated", "skipped", "scanning"];
  const rows = snap.symbols.filter((row) => state.filter === "all" || row.status === state.filter);
  app.innerHTML = `
    <section class="cards">
      <div class="card"><span class="muted">Symbols</span><b>25</b></div>
      <div class="card"><span class="muted">Watching</span><b>${counts.watching || 0}</b></div>
      <div class="card"><span class="muted">Triggered</span><b>${counts.triggered || 0}</b></div>
      <div class="card"><span class="muted">Skipped / finished</span><b>${(counts.skipped || 0) + (counts.expired || 0) + (counts.invalidated || 0)}</b></div>
    </section>
    <div class="filters">
      ${filters.map((name) => `<button data-filter="${name}" class="${state.filter === name ? "active" : ""}">${name}</button>`).join("")}
    </div>
    <section class="panel">
      <table class="symbol-table">
        <thead>
          <tr>
            <th>Symbol</th><th>Feed</th><th>Price</th><th>M15 bias</th><th>Status</th><th>Event</th><th>Note</th>
          </tr>
        </thead>
        <tbody>
          ${rows.map((row) => `
            <tr>
              <td><a href="#/trade/${encodeURIComponent(row.name)}">${row.name}</a><div class="muted">${row.family}</div></td>
              <td>${feedPill(row.feed)}</td>
              <td>${priceCell(row)}</td>
              <td>${row.bias || "—"}<div class="muted">TF ${row.agreement || "—"}</div></td>
              <td>${pill(row.status)}${row.followThrough === "weak" ? `<div class="muted">weak follow-through</div>` : ""}</td>
              <td>${row.entryType || "—"}<div class="muted">${row.direction || ""}</div></td>
              <td class="muted">${row.trap ? `Fake move: ${row.trap}. ` : ""}${row.reason || ""}</td>
            </tr>
          `).join("")}
        </tbody>
      </table>
    </section>
  `;
  app.querySelectorAll("[data-filter]").forEach((button) => {
    button.addEventListener("click", () => {
      state.filter = button.dataset.filter;
      renderOverview();
    });
  });
}

async function renderSymbol(name) {
  app.innerHTML = `<p class="muted">Loading ${escapeHtml(name)}…</p>`;
  const detail = await loadDeskDetail(name);
  if (!detail) {
    app.innerHTML = `<p>Unknown symbol.</p>`;
    return;
  }
  const signal = detail.signal || {};
  app.innerHTML = `
    <p><a href="#/">← All 25 symbols</a> · <a href="#/trade/${encodeURIComponent(detail.name)}">Open trading view</a></p>
    <section class="detail-grid">
      <div class="panel">
        <div class="tf">
          <button data-tf="m15">Bias M15</button>
          <button data-tf="m5">Setup M5</button>
          <button data-tf="m1">Trigger M1</button>
        </div>
        <div class="chart-wrap"><canvas id="chart" width="900" height="340"></canvas></div>
        <p class="muted">Closed candles only. Swings are marked after two candles on each side have closed. Patterns on these synthetic indices are not evidence of order flow.</p>
      </div>
      <div class="panel">
        <h2>${detail.name}</h2>
        <p>${feedPill(detail.feed)} ${pill(detail.status)}</p>
        <p class="muted">${detail.feedLabel}</p>
        <div class="kv">
          <span>Label</span><b>price-rule event</b>
          <span>Price</span><b>${num(detail.price)}</b>
          <span>Bid / ask</span><b>${num(detail.bid)} / ${num(detail.ask)}</b>
          <span>Bias M15</span><b>${signal.bias?.state || "—"}</b>
          <span>Direction</span><b>${signal.direction || "—"}</b>
          <span>Entry type</span><b>${signal.entryType || "—"}</b>
          <span>Location</span><b>${signal.locationZone ? `${num(signal.locationZone.low)} – ${num(signal.locationZone.high)}` : "—"}</b>
          <span>Stop</span><b>${num(signal.stop)}</b>
          <span>Invalidation</span><b>${num(signal.invalidation)}</b>
          <span>First target</span><b>${num(signal.target)}</b>
          <span>Stop distance</span><b>${num(signal.stopDistance)}</b>
          <span>Expiry</span><b>${signal.expiresAt ? fmtTime(signal.expiresAt) : "—"}</b>
          <span>Updated</span><b>${fmtTime(signal.updatedAt)}</b>
        </div>
        <p>${signal.triggerRule || signal.reason || ""}</p>
        <p class="muted">${signal.volumeNote || ""}</p>
        <p class="muted">${signal.stopsLevelNote || ""}</p>
        <h3>Risk notes</h3>
        <ul class="notes">${(signal.riskNotes || []).map((note) => `<li>${note}</li>`).join("")}</ul>
      </div>
    </section>
  `;
  app.querySelectorAll("[data-tf]").forEach((button) => {
    button.classList.toggle("active", button.dataset.tf === state.chartTf);
    button.addEventListener("click", () => {
      state.chartTf = button.dataset.tf;
      drawChart(detail, state.chartTf);
      app.querySelectorAll("[data-tf]").forEach((item) => item.classList.toggle("active", item.dataset.tf === state.chartTf));
    });
  });
  drawChart(detail, state.chartTf);
}

function drawChart(detail, tf) {
  const canvas = document.getElementById("chart");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const candles = (detail.chart?.[tf] || []).slice(-60);
  const width = canvas.width;
  const height = canvas.height;
  ctx.clearRect(0, 0, width, height);
  if (!candles.length) return;
  const plan = detail.plan || {};
  const levels = [plan.stop, plan.invalidation, plan.level, plan.zoneLow, plan.zoneHigh, plan.target].filter(Number.isFinite);
  const highs = candles.map((c) => c.high).concat(levels);
  const lows = candles.map((c) => c.low).concat(levels);
  const max = Math.max(...highs);
  const min = Math.min(...lows);
  const pad = (max - min) * 0.08 || 1;
  const top = max + pad;
  const bot = min - pad;
  const y = (price) => ((top - price) / (top - bot)) * (height - 20) + 10;
  const slot = width / candles.length;

  if (Number.isFinite(plan.zoneLow) && Number.isFinite(plan.zoneHigh)) {
    ctx.fillStyle = "rgba(214,177,90,0.12)";
    const y1 = y(plan.zoneHigh);
    const y2 = y(plan.zoneLow);
    ctx.fillRect(0, Math.min(y1, y2), width, Math.abs(y2 - y1));
  }

  const line = (price, color, label) => {
    if (!Number.isFinite(price)) return;
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, y(price));
    ctx.lineTo(width, y(price));
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.fillText(label, 8, y(price) - 4);
  };
  line(plan.level, "#d6b15a", "level");
  line(plan.invalidation, "#d27b6c", "invalidation");
  line(plan.stop, "#e07a5f", "stop");
  line(plan.target, "#7dcea0", "target");

  candles.forEach((candle, index) => {
    const x = index * slot + slot / 2;
    const up = candle.close >= candle.open;
    ctx.strokeStyle = up ? "#7dcea0" : "#d27b6c";
    ctx.fillStyle = ctx.strokeStyle;
    ctx.beginPath();
    ctx.moveTo(x, y(candle.high));
    ctx.lineTo(x, y(candle.low));
    ctx.stroke();
    const bodyTop = y(Math.max(candle.open, candle.close));
    const bodyBot = y(Math.min(candle.open, candle.close));
    ctx.fillRect(x - slot * 0.28, bodyTop, slot * 0.56, Math.max(bodyBot - bodyTop, 1));
  });

  const swings = tf === "m15" ? detail.swings?.m15 : detail.swings?.m5;
  if (swings) {
    ctx.fillStyle = "#7eb6d9";
    for (const swing of swings.highs || []) {
      const index = candles.findIndex((candle) => candle.time === swing.time);
      if (index >= 0) ctx.fillText("SH", index * slot, y(swing.price) - 6);
    }
    for (const swing of swings.lows || []) {
      const index = candles.findIndex((candle) => candle.time === swing.time);
      if (index >= 0) ctx.fillText("SL", index * slot, y(swing.price) + 12);
    }
  }
}

function noteTriggers(snapshot) {
  const triggered = snapshot.symbols.filter((row) => row.status === "triggered").map((row) => row.name);
  if (!state.seenTriggered) {
    state.seenTriggered = new Set(triggered);
    return;
  }
  const hash = location.hash.replace(/^#/, "") || "/";
  const onTrade = hash === "/trade" || hash.startsWith("/trade/");
  const openSymbol = tradeView.currentSymbol?.() || (hash.startsWith("/trade/") ? decodeURIComponent(hash.slice("/trade/".length)) : null);
  for (const name of triggered) {
    if (state.seenTriggered.has(name)) continue;
    if (onTrade && openSymbol && name !== openSymbol) showTriggerPopup(name);
  }
  state.seenTriggered = new Set(triggered);
}

function showTriggerPopup(name) {
  const host = document.getElementById("trigger-popup");
  if (!host) return;
  host.hidden = false;
  host.innerHTML = `
    <button type="button" class="trigger-popup-open" data-symbol="${encodeURIComponent(name)}">${name} triggered</button>
    <button type="button" class="trigger-popup-close" aria-label="Dismiss">Close</button>
  `;
  host.querySelector(".trigger-popup-open")?.addEventListener("click", () => {
    host.hidden = true;
    location.hash = `#/trade/${encodeURIComponent(name)}`;
  });
  host.querySelector(".trigger-popup-close")?.addEventListener("click", () => {
    host.hidden = true;
  });
}

function renderAlerts() {
  const snap = state.snapshot;
  if (!snap) return;
  const outcomes = snap.outcomes || [];
  const openSetups = snap.openSetups || [];
  app.innerHTML = `
    <section class="panel">
      <h2>Alert log</h2>
        <p class="muted">State changes only. Watching means price entered a location zone. Triggered means the closed-candle rule and checklist passed. Nothing here sends an order. Continuous analysis is a deterministic rules engine.</p>
      <table>
        <thead><tr><th>Time</th><th>Symbol</th><th>Status</th><th>Feed</th><th>Reason</th></tr></thead>
        <tbody>
          ${snap.alerts.map((alert) => `
            <tr>
              <td>${fmtTime(alert.time)}</td>
              <td><a href="#/symbol/${encodeURIComponent(alert.symbol)}">${alert.symbol}</a></td>
              <td>${pill(alert.status)}</td>
              <td>${feedPill(alert.feed)}</td>
              <td class="muted">${alert.reason}</td>
            </tr>
          `).join("") || `<tr><td colspan="5" class="muted">No alert-state changes yet.</td></tr>`}
        </tbody>
      </table>
    </section>
    <section class="panel">
      <h2>Setup outcome history</h2>
      <p class="muted">Each published setup is kept with the price level that finished it: target, stop, invalidation, or expiry. This is a record of later price. It is not a forecast and not a win rate.</p>
      <h3>Still open</h3>
      <table>
        <thead><tr><th>Opened</th><th>Symbol</th><th>Direction</th><th>Status</th><th>Entry</th><th>Stop</th><th>Take profit</th></tr></thead>
        <tbody>
          ${openSetups.map((row) => `
            <tr>
              <td>${fmtTime(row.openedAt)}</td>
              <td><a href="#/trade/${encodeURIComponent(row.symbol)}">${row.symbol}</a></td>
              <td>${row.direction || "—"}</td>
              <td>${pill(row.status)}</td>
              <td>${num(row.entry)}</td>
              <td>${num(row.stop)}</td>
              <td>${num(row.target)}</td>
            </tr>
          `).join("") || `<tr><td colspan="7" class="muted">No published setup is still open.</td></tr>`}
        </tbody>
      </table>
      <h3>Finished</h3>
      <table>
        <thead><tr><th>Closed</th><th>Symbol</th><th>Direction</th><th>Outcome</th><th>Entry</th><th>Close price</th><th>Feed</th></tr></thead>
        <tbody>
          ${outcomes.map((row) => `
            <tr>
              <td>${fmtTime(row.closedAt)}</td>
              <td><a href="#/trade/${encodeURIComponent(row.symbol)}">${row.symbol}</a></td>
              <td>${row.direction || "—"}</td>
              <td>${row.outcome}</td>
              <td>${num(row.entry)}</td>
              <td>${num(row.closePrice)}</td>
              <td>${feedPill(row.feed)}</td>
            </tr>
          `).join("") || `<tr><td colspan="7" class="muted">No setup has finished yet.</td></tr>`}
        </tbody>
      </table>
    </section>
    <section class="panel">
      <h2>Stored analysis records</h2>
      <p class="muted">Each symbol and each strategy keeps the latest analysis snapshot, the decision, the reasons, and the later outcome. This is a record of closed-candle rules. It is not a forecast and not a win rate.</p>
      <h3>By symbol</h3>
      <table>
        <thead><tr><th>Updated</th><th>Symbol</th><th>Decision</th><th>Strategy</th><th>Agreement</th><th>Trap</th><th>Outcome</th><th>Reason</th></tr></thead>
        <tbody>
          ${Object.entries(snap.records?.symbols || {}).flatMap(([name, rows]) => (rows || []).slice(0, 1).map((row) => `
            <tr>
              <td>${fmtTime(row.updatedAt)}</td>
              <td><a href="#/trade/${encodeURIComponent(name)}">${name}</a></td>
              <td>${pill(row.decision)}</td>
              <td>${row.strategy || "—"}</td>
              <td>${row.agreement || "—"}</td>
              <td>${row.trap || "—"}</td>
              <td>${row.outcome || "open"}</td>
              <td class="muted">${(row.reasons || [])[0] || ""}</td>
            </tr>
          `)).join("") || `<tr><td colspan="8" class="muted">No symbol records yet.</td></tr>`}
        </tbody>
      </table>
      <h3>By strategy</h3>
      <table>
        <thead><tr><th>Updated</th><th>Strategy</th><th>Symbol</th><th>Decision</th><th>Follow-through</th><th>Outcome</th><th>Reason</th></tr></thead>
        <tbody>
          ${["type-a", "type-b", "structure"].flatMap((strategy) => (snap.records?.strategies?.[strategy] || []).slice(0, 6).map((row) => `
            <tr>
              <td>${fmtTime(row.updatedAt)}</td>
              <td>${strategy}</td>
              <td><a href="#/trade/${encodeURIComponent(row.symbol)}">${row.symbol}</a></td>
              <td>${pill(row.decision)}</td>
              <td>${row.followThrough || "—"}</td>
              <td>${row.outcome || "open"}</td>
              <td class="muted">${(row.reasons || [])[0] || ""}</td>
            </tr>
          `)).join("") || `<tr><td colspan="7" class="muted">No strategy records yet.</td></tr>`}
        </tbody>
      </table>
    </section>
  `;
}

function renderRules() {
  app.innerHTML = `
    <section class="panel">
      <h2>Sharp-entry rules used here</h2>
      <p>Volatility indices only. Default timeframes: bias M15, setup M5, trigger M1. A signal is a price-rule event, not a read of market participants.</p>
      <ul>
        <li>Only closed candles count. An unfinished candle cannot confirm a swing or a trigger.</li>
        <li>Unclear M15 bias is skipped.</li>
        <li>A new watching or triggered alert waits until H1 is readable. If M5 or H1 points against the setup, the desk skips and does not force an entry.</li>
        <li>A fake-move flag against the setup blocks a new alert. An alert that is already triggered stays until invalidation or the written stop.</li>
        <li>A triggered alert also needs a usable spread. If the spread is missing, the desk does not invent one and does not publish the trigger.</li>
        <li>Type A pullback continuation is used only when bias is up or down.</li>
        <li>Type B range rejection is used only when bias is a range.</li>
        <li>Stop and invalidation are written before a triggered alert is published.</li>
        <li>Watching, triggered, expired, invalidated, and skipped are the alert states.</li>
        <li>No session or news filter is applied to these 24/7 synthetic names.</li>
        <li>This platform never places, modifies, or closes orders.</li>
        <li>The dashed setup path is a setup guide toward the written take profit. It is not a forecast of the next move.</li>
        <li>Published setups are recorded with the later outcome: target, stop, invalidation, or expiry. That history does not claim a win rate.</li>
        <li>Continuous analysis runs on every symbol, including when no chart is open. It reads M1, M2, M3, M5, M10, M15, M30, H1, H2, H4, H8, and D1, and shows where those timeframes agree or conflict.</li>
        <li>Fake-move flags cover a failed break, a wick rejection, a reverse through the idea, and a setup that looked valid and then failed. A flag against the setup blocks a new entry. It does not loosen the checklist.</li>
        <li>After a published entry, weak follow-through is marked on the chart and in the setup status. The alert stays triggered until invalidation or the written stop.</li>
        <li>Watching stays watching until the trigger closes, timeout, invalidation, or the written stop.</li>
        <li>No external model key is configured. Analysis is a deterministic rules engine. No machine-learning model was trained.</li>
      </ul>
      <p class="muted">Educational rules only. Not financial advice. Not a forecast. No win rate or profit claim.</p>
    </section>
  `;
}

window.addEventListener("hashchange", route);
route();
loadSnapshot();
setInterval(loadSnapshot, 2000);
