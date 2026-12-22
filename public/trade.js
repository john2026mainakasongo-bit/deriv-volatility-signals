import { openDeskStream } from "./desk-runtime.js";

const TF_LABEL = {
  m1: "M1",
  m2: "M2",
  m3: "M3",
  m5: "M5",
  m10: "M10",
  m15: "M15",
  m30: "M30",
  h1: "H1",
  h2: "H2",
  h4: "H4",
  h8: "H8",
  d1: "D1",
};
const TF_SECONDS = {
  m1: 60, m2: 120, m3: 180, m5: 300, m10: 600, m15: 900, m30: 1800, h1: 3600, h2: 7200, h4: 14400, h8: 28800, d1: 86400,
};
const TF_ROLE = {
  m15: "Bias",
  m5: "Setup",
  m1: "Trigger",
};
const TF_ORDER = ["m1", "m2", "m3", "m5", "m10", "m15", "m30", "h1", "h2", "h4", "h8", "d1"];
const ACTIVE = ["watching", "triggered", "expired", "invalidated"];

function tfButtonLabel(tf) {
  const role = TF_ROLE[tf];
  return role ? `${role} ${TF_LABEL[tf]}` : TF_LABEL[tf];
}

function checklistSummary(gates) {
  if (!Array.isArray(gates) || !gates.length) return "";
  const passed = gates.filter((gate) => gate.pass).length;
  return `<span class="muted checklist-summary">Checklist ${passed}/${gates.length} passed. The desk does not force an entry.</span>`;
}

export function createTradeView(root, helpers) {
  const view = {
    symbol: null,
    tf: "m5",
    chart: null,
    series: null,
    markers: null,
    priceLines: [],
    pathSeries: null,
    detail: null,
    fittedKey: "",
    paintedRevision: -1,
    scaleMarks: [],
    showSwings: false,
    symbolsOpen: false,
    detailsOpen: false,
    source: null,
  };

  function destroyChart() {
    if (view.chart) {
      view.chart.remove();
      view.chart = null;
      view.series = null;
      view.markers = null;
      view.priceLines = [];
      view.pathSeries = null;
    }
  }

  function closeStream() {
    if (view.source) {
      view.source.close();
      view.source = null;
    }
  }

  function entryOf(detail) {
    const plan = detail.plan || {};
    if (Number.isFinite(plan.triggerCandle?.close)) {
      return {
        price: plan.triggerCandle.close,
        kind: "Entry",
        time: plan.triggerCandle.time,
        text: helpers.num(plan.triggerCandle.close),
      };
    }
    if (detail.status === "watching" && Number.isFinite(plan.zoneLow) && Number.isFinite(plan.zoneHigh)) {
      return {
        price: Number.isFinite(plan.level) ? plan.level : null,
        kind: "Entry zone",
        time: null,
        text: `${helpers.num(plan.zoneLow)} – ${helpers.num(plan.zoneHigh)}`,
      };
    }
    if ((detail.status === "watching" || detail.status === "triggered") && Number.isFinite(plan.level)) {
      return { price: plan.level, kind: detail.status === "triggered" ? "Entry" : "Entry zone", time: null, text: helpers.num(plan.level) };
    }
    return { price: null, kind: "Entry", time: null, text: "—" };
  }

  function ensureChart() {
    const host = root.querySelector("#trade-chart");
    if (!host || !window.LightweightCharts) return;
    if (view.chart) return;
    const { createChart, CandlestickSeries, LineSeries, LineStyle, createSeriesMarkers, CrosshairMode } = window.LightweightCharts;
    view.chart = createChart(host, {
      autoSize: true,
      layout: { background: { color: "#0c100b" }, textColor: "#c5d0bc" },
      grid: { vertLines: { color: "#172014" }, horzLines: { color: "#172014" } },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: "#d6b15a", labelBackgroundColor: "#d6b15a", labelVisible: true },
        horzLine: { color: "#d6b15a", labelBackgroundColor: "#d6b15a", labelVisible: true },
      },
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: true,
      },
      handleScale: {
        mouseWheel: true,
        pinch: true,
        axisPressedMouseMove: { time: true, price: true },
        axisDoubleClickReset: { time: true, price: true },
      },
      kineticScroll: { mouse: true, touch: true },
      rightPriceScale: { borderColor: "#31402c", scaleMargins: { top: 0.12, bottom: 0.1 } },
      timeScale: { borderColor: "#31402c", timeVisible: true, secondsVisible: false, barSpacing: 9, rightOffset: 22 },
    });
    view.chart.subscribeCrosshairMove((event) => showHover(event));
    view.series = view.chart.addSeries(CandlestickSeries, {
      upColor: "#7dcea0",
      downColor: "#d27b6c",
      borderVisible: true,
      wickVisible: true,
      wickUpColor: "#7dcea0",
      wickDownColor: "#d27b6c",
      lastValueVisible: false,
      priceLineVisible: true,
      autoscaleInfoProvider: (original) => {
        const base = original();
        if (!base) return base;
        const span = Math.max(base.priceRange.maxValue - base.priceRange.minValue, Number.EPSILON);
        const pad = span * 0.08;
        let minValue = base.priceRange.minValue - pad;
        let maxValue = base.priceRange.maxValue + pad;
        for (const price of view.scaleMarks) {
          if (price >= base.priceRange.minValue - span * 0.2 && price <= base.priceRange.maxValue + span * 0.2) {
            minValue = Math.min(minValue, price - pad);
            maxValue = Math.max(maxValue, price + pad);
          }
        }
        return { priceRange: { minValue, maxValue } };
      },
    });
    view.markers = createSeriesMarkers(view.series, []);
    view.chart.timeScale().subscribeVisibleLogicalRangeChange(() => placeLabels());
  }

  function candleTimeFor(candles, swingTime, tf) {
    const step = TF_SECONDS[tf] || 60;
    const bucket = Math.floor(swingTime / step) * step;
    return candles.some((candle) => candle.time === bucket) ? bucket : null;
  }

  function candlesOf(detail) {
    return (detail.series?.[view.tf] || detail.chart?.[view.tf] || []).map((candle) => ({
      time: candle.time,
      open: candle.open,
      high: candle.high,
      low: candle.low,
      close: candle.close,
    }));
  }

  function drawSetupPath(detail, candles, guided) {
    const { LineSeries, LineStyle } = window.LightweightCharts;
    if (!view.pathSeries && view.chart && LineSeries) {
      view.pathSeries = view.chart.addSeries(LineSeries, {
        color: "#9ec7e8",
        lineWidth: 2,
        lineStyle: LineStyle?.Dashed ?? 2,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
        autoscaleInfoProvider: () => null,
      });
    }
    const note = root.querySelector("#setup-path-note");
    const last = candles.at(-1);
    const target = detail.plan?.target;
    if (!view.pathSeries || !guided || !last || !Number.isFinite(target)) {
      view.pathSeries?.setData([]);
      view.pathEnd = null;
      if (note) note.hidden = true;
      return;
    }
    const step = TF_SECONDS[view.tf] || 60;
    const endTime = last.time + step * 10;
    view.pathSeries.setData([
      { time: last.time, value: last.close },
      { time: endTime, value: target },
    ]);
    view.pathEnd = { time: endTime, price: target };
    if (note) {
      note.hidden = false;
      note.textContent = "Setup path: setup guide, not a forecast.";
    }
  }

  function drawMarks(detail, candles) {
    for (const line of view.priceLines) view.series.removePriceLine(line);
    view.priceLines = [];
    const active = ACTIVE.includes(detail.status);
    const plan = active ? (detail.plan || {}) : {};
    const entry = active ? entryOf(detail) : { price: null, kind: "Entry", time: null };
    const guided = detail.status === "watching" || detail.status === "triggered";
    view.scaleTarget = null;
    view.scaleMarks = [entry.price, plan.zoneLow, plan.zoneHigh, plan.stop, plan.invalidation].filter(Number.isFinite);

    const line = (price, color, style, width) => {
      if (!Number.isFinite(price)) return;
      view.priceLines.push(view.series.createPriceLine({
        price,
        color,
        lineWidth: width,
        lineStyle: style,
        axisLabelVisible: false,
        title: "",
      }));
    };
    line(entry.price, "#f0d48a", 0, 2);
    line(plan.stop, "#e07a5f", 0, 2);
    line(plan.invalidation, "#d27b6c", 2, 2);
    if (guided) line(plan.target, "#7dcea0", 0, 2);
    drawSetupPath(detail, candles, guided);

    const markers = [];
    if (view.showSwings) {
      const swings = detail.swings?.[view.tf === "m15" ? "m15" : "m5"];
      for (const swing of swings?.highs?.slice(-3) || []) {
        const time = candleTimeFor(candles, swing.time, view.tf);
        if (time) markers.push({ time, position: "aboveBar", color: "#7eb6d9", shape: "circle", text: "" });
      }
      for (const swing of swings?.lows?.slice(-3) || []) {
        const time = candleTimeFor(candles, swing.time, view.tf);
        if (time) markers.push({ time, position: "belowBar", color: "#7eb6d9", shape: "circle", text: "" });
      }
    }
    const markerTime = entry.time
      ? candleTimeFor(candles, entry.time, view.tf)
      : ((detail.status === "watching" || detail.status === "triggered") ? candles.at(-1)?.time : null);
    if (markerTime && active) {
      markers.push({
        time: markerTime,
        position: plan.direction === "short" ? "aboveBar" : "belowBar",
        color: "#f0d48a",
        shape: plan.direction === "short" ? "arrowDown" : "arrowUp",
        text: "ENTRY",
      });
    }
    const analysis = detail.analysis || detail.signal?.analysis;
    const trap = analysis?.trap;
    if (trap?.time) {
      const time = candleTimeFor(candles, trap.time, view.tf);
      if (time) {
        markers.push({
          time,
          position: trap.side === "down" ? "belowBar" : "aboveBar",
          color: "#e0a15a",
          shape: "circle",
          text: "FAKE",
        });
      }
    }
    if (detail.status === "triggered" && analysis?.followThrough?.state === "weak") {
      const time = analysis.followThrough.time
        ? candleTimeFor(candles, analysis.followThrough.time, view.tf)
        : candles.at(-1)?.time;
      if (time) {
        markers.push({
          time,
          position: plan.direction === "short" ? "belowBar" : "aboveBar",
          color: "#d27b6c",
          shape: "square",
          text: "WEAK",
        });
      }
    }
    markers.sort((a, b) => a.time - b.time);
    view.markers.setMarkers(markers);
    requestAnimationFrame(() => placeLabels());
  }

  function paint(detail, { resetRange = false } = {}) {
    ensureChart();
    if (!view.series) return;
    const candles = candlesOf(detail);
    if (!candles.length) {
      renderAnalysis(detail);
      return;
    }

    const fitKey = `${detail.name}:${view.tf}`;
    const previousRange = view.chart.timeScale().getVisibleLogicalRange();
    const revision = detail.seriesRevision ?? 0;
    const mustReload = resetRange || view.paintedRevision !== revision || view.fittedKey !== fitKey;
    if (mustReload) view.series.setData(candles);
    else view.series.update(candles.at(-1));
    view.paintedRevision = revision;
    drawMarks(detail, candles);

    if (view.fittedKey !== fitKey) {
      const visible = (TF_SECONDS[view.tf] || 60) <= 60 ? 64 : (TF_SECONDS[view.tf] || 300) <= 300 ? 48 : 36;
      const last = candles.length - 1;
      view.chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, last - visible), to: last + 18 });
      view.fittedKey = fitKey;
    } else if (previousRange && mustReload) {
      view.chart.timeScale().setVisibleLogicalRange(previousRange);
    }
  }

  function applyTick(tick) {
    if (!view.detail || tick.name !== view.detail.name) return;
    view.detail.price = tick.price;
    view.detail.bid = tick.bid;
    view.detail.ask = tick.ask;
    view.detail.status = tick.status;
    view.detail.reason = tick.reason;
    if (view.detail.signal) {
      view.detail.signal.status = tick.status;
      view.detail.signal.reason = tick.reason;
      view.detail.signal.price = tick.price;
      if (tick.analysis) view.detail.signal.analysis = tick.analysis;
    }
    if (tick.analysis) view.detail.analysis = tick.analysis;
    if (tick.seriesRevision !== view.detail.seriesRevision) {
      view.detail.seriesRevision = tick.seriesRevision;
    }
    for (const tf of Object.keys(TF_SECONDS)) {
      const last = tick.last?.[tf];
      const rows = view.detail.series?.[tf];
      if (!last || !rows) continue;
      const current = rows.at(-1);
      if (!current || current.time < last.time) rows.push(last);
      else if (current.time === last.time) rows[rows.length - 1] = last;
    }
    renderEntry(view.detail);
    if (!view.series) return;
    const last = tick.last?.[view.tf];
    if (last) view.series.update({
      time: last.time,
      open: last.open,
      high: last.high,
      low: last.low,
      close: last.close,
    });
    const markerTime = view.detail.status === "watching" || view.detail.status === "triggered";
    if (markerTime) drawMarks(view.detail, candlesOf(view.detail));
    else requestAnimationFrame(() => placeLabels());
  }

  function showHover(event) {
    const hover = root.querySelector("#chart-hover");
    if (!hover) return;
    if (!event?.point || !view.series) {
      hover.hidden = true;
      return;
    }
    const bar = event.seriesData?.get(view.series);
    const price = Number.isFinite(bar?.close)
      ? bar.close
      : view.series.coordinateToPrice(event.point.y);
    if (!Number.isFinite(price)) {
      hover.hidden = true;
      return;
    }
    hover.hidden = false;
    hover.textContent = Number.isFinite(bar?.close)
      ? `Hover ${helpers.num(bar.close)} · O ${helpers.num(bar.open)} H ${helpers.num(bar.high)} L ${helpers.num(bar.low)}`
      : `Hover ${helpers.num(price)}`;
  }

  function placeLabels() {
    const layer = root.querySelector("#trade-labels");
    const host = root.querySelector("#trade-chart");
    if (!layer || !host || !view.series || !view.detail) return;
    const active = ACTIVE.includes(view.detail.status);
    const plan = active ? (view.detail.plan || {}) : {};
    const entry = active ? entryOf(view.detail) : { price: null, kind: "Entry", time: null };
    const items = [
      { key: "entry", text: entry.kind === "Entry zone" ? "Level" : entry.kind, price: entry.price, color: "#f0d48a" },
      { key: "stop", text: "Stop", price: plan.stop, color: "#e07a5f" },
      { key: "invalidation", text: "Invalidation", price: plan.invalidation, color: "#d27b6c" },
    ];
    if (view.detail.status === "watching" || view.detail.status === "triggered") {
      const targetY = Number.isFinite(plan.target) ? view.series.priceToCoordinate(plan.target) : null;
      if (targetY != null && targetY >= 8 && targetY <= host.clientHeight - 8) {
        items.push({ key: "target", text: "Take profit", price: plan.target, color: "#7dcea0" });
      }
    }
    const labeled = items.filter((item) => Number.isFinite(item.price));

    const placed = labeled.map((item) => ({
      ...item,
      y: view.series.priceToCoordinate(item.price),
    })).filter((item) => item.y != null);
    placed.sort((a, b) => a.y - b.y);
    for (let i = 1; i < placed.length; i += 1) {
      if (placed[i].y - placed[i - 1].y < 20) placed[i].y = placed[i - 1].y + 20;
    }

    const scaleWidth = view.chart.priceScale("right").width();
    const last = candlesOf(view.detail).at(-1);
    const lastX = last ? view.chart.timeScale().timeToCoordinate(last.time) : null;
    const gutter = lastX == null ? 0 : host.clientWidth - scaleWidth - lastX;
    if (gutter >= 78) {
      layer.innerHTML = placed.map((item) => `
        <div class="chart-label ${item.key}" style="top:${Math.round(item.y - 9)}px; right:${Math.round(scaleWidth + 4)}px; border-color:${item.color}; color:${item.color}">
          ${item.text}
        </div>
      `).join("");
    } else {
      layer.innerHTML = "";
    }

    const edge = root.querySelector("#take-profit-edge");
    const guidedNow = view.detail.status === "watching" || view.detail.status === "triggered";
    const targetPrice = guidedNow ? plan.target : null;
    if (edge && Number.isFinite(targetPrice)) {
      const y = view.series.priceToCoordinate(targetPrice);
      const height = host.clientHeight;
      if (y == null || y < 8 || y > height - 8) {
        edge.hidden = false;
        edge.textContent = `Take profit ${helpers.num(targetPrice)}`;
        const above = view.detail.plan?.direction === "short" ? false : true;
        edge.style.top = above ? "8px" : `${Math.max(8, height - 28)}px`;
      } else {
        edge.hidden = true;
      }
    } else if (edge) {
      edge.hidden = true;
    }

    const pathLabel = root.querySelector("#setup-path-label");
    if (pathLabel && view.pathEnd && view.chart) {
      const x = view.chart.timeScale().timeToCoordinate(view.pathEnd.time);
      const y = view.series.priceToCoordinate(view.pathEnd.price);
      const candles = candlesOf(view.detail);
      const last = candles.at(-1);
      const startX = last ? view.chart.timeScale().timeToCoordinate(last.time) : null;
      const startY = last ? view.series.priceToCoordinate(last.close) : null;
      const anchorX = x != null ? x : startX;
      const anchorY = y != null ? y : (view.detail.plan?.direction === "short" ? host.clientHeight - 36 : 36);
      if (anchorX != null && Number.isFinite(anchorY)) {
        pathLabel.hidden = false;
        pathLabel.style.left = `${Math.round(Math.max(8, Math.min(anchorX - 40, host.clientWidth - 96)))}px`;
        pathLabel.style.top = `${Math.round(Math.max(8, anchorY - 18))}px`;
      } else if (startX != null && startY != null) {
        pathLabel.hidden = false;
        pathLabel.style.left = `${Math.round(startX + 8)}px`;
        pathLabel.style.top = `${Math.round(startY)}px`;
      } else {
        pathLabel.hidden = true;
      }
    } else if (pathLabel) {
      pathLabel.hidden = true;
    }

    const zone = root.querySelector("#trade-zone");
    if (zone && active && Number.isFinite(plan.zoneLow) && Number.isFinite(plan.zoneHigh)) {
      const y1 = view.series.priceToCoordinate(plan.zoneHigh);
      const y2 = view.series.priceToCoordinate(plan.zoneLow);
      if (y1 != null && y2 != null) {
        zone.hidden = false;
        zone.style.top = `${Math.min(y1, y2)}px`;
        zone.style.height = `${Math.max(Math.abs(y2 - y1), 2)}px`;
        zone.style.right = `${scaleWidth}px`;
      } else {
        zone.hidden = true;
      }
    } else if (zone) {
      zone.hidden = true;
    }
  }

  function renderShell(snapshot) {
    const symbols = snapshot?.symbols || [];
    if (!view.symbol) {
      const active = symbols.find((row) => row.status === "triggered" || row.status === "watching");
      view.symbol = active?.name || symbols[0]?.name || "Volatility 75 Index";
    }
    root.innerHTML = `
      <section class="trade-stage">
        <div class="trade-bar">
          <label class="trade-picker">
            <select id="trade-symbol-select" aria-label="Symbol">
              ${symbols.map((row) => `<option value="${encodeURIComponent(row.name)}" ${row.name === view.symbol ? "selected" : ""}>${row.name}</option>`).join("")}
            </select>
          </label>
          <div class="tf" id="trade-tf" role="toolbar" aria-label="Chart timeframes">
            ${TF_ORDER.map((tf) => `<button type="button" data-tf="${tf}" class="${view.tf === tf ? "active" : ""}" title="${tfButtonLabel(tf)}">${tfButtonLabel(tf)}</button>`).join("")}
          </div>
          <button type="button" id="toggle-symbols" class="ghost-btn">Symbols</button>
          <button type="button" id="toggle-details" class="ghost-btn">Details</button>
          <button type="button" id="toggle-swings" class="ghost-btn ${view.showSwings ? "active" : ""}">Swings</button>
        </div>
        <div class="entry-strip" id="entry-strip"></div>
        <div class="analysis-rail" id="analysis-rail">
          <span class="muted">Continuous rules engine starting…</span>
          <span id="chart-hover" class="chart-hover" hidden></span>
        </div>
        <div class="trade-chart-wrap">
          <div id="trade-zone" class="trade-zone" hidden></div>
          <div id="trade-chart" class="trade-chart"></div>
          <div id="trade-labels" class="trade-labels"></div>
          <div id="setup-path-label" class="setup-path-label" hidden>Setup path</div>
          <p id="setup-path-note" class="setup-path-note" hidden>Setup path: setup guide, not a forecast.</p>
          <div id="take-profit-edge" class="take-profit-edge" hidden></div>
        </div>
        <aside class="trade-drawer ${view.symbolsOpen ? "open" : ""}" id="symbol-drawer">
          <div class="drawer-head"><h2>Symbols</h2><button type="button" class="ghost-btn" data-close="symbols">Close</button></div>
          <div class="trade-symbol-list">
            ${symbols.map((row) => `
              <button class="trade-symbol ${row.name === view.symbol ? "active" : ""}" data-symbol="${encodeURIComponent(row.name)}">
                <span class="trade-symbol-name">${row.name}</span>
                <span class="pill ${row.status}">${row.status}</span>
              </button>
            `).join("")}
          </div>
        </aside>
        <aside class="trade-drawer trade-drawer-right ${view.detailsOpen ? "open" : ""}" id="details-drawer">
          <div class="drawer-head"><h2>Details</h2><button type="button" class="ghost-btn" data-close="details">Close</button></div>
          <div id="trade-setup"></div>
        </aside>
      </section>
    `;
    destroyChart();
    view.fittedKey = "";
    view.paintedRevision = -1;
    root.querySelector("#trade-symbol-select")?.addEventListener("change", (event) => {
      location.hash = `#/trade/${event.target.value}`;
    });
    root.querySelectorAll("[data-symbol]").forEach((button) => {
      button.addEventListener("click", () => {
        view.symbolsOpen = false;
        root.querySelector("#symbol-drawer")?.classList.remove("open");
        location.hash = `#/trade/${button.dataset.symbol}`;
      });
    });
    root.querySelectorAll("[data-tf]").forEach((button) => {
      button.addEventListener("click", () => {
        view.tf = button.dataset.tf;
        root.querySelectorAll("[data-tf]").forEach((item) => item.classList.toggle("active", item.dataset.tf === view.tf));
        if (view.detail) {
          renderEntry(view.detail);
          paint(view.detail, { resetRange: true });
        }
      });
    });
    root.querySelector("#toggle-symbols")?.addEventListener("click", () => {
      view.symbolsOpen = !view.symbolsOpen;
      root.querySelector("#symbol-drawer")?.classList.toggle("open", view.symbolsOpen);
    });
    root.querySelector("#toggle-details")?.addEventListener("click", () => {
      view.detailsOpen = !view.detailsOpen;
      root.querySelector("#details-drawer")?.classList.toggle("open", view.detailsOpen);
    });
    root.querySelectorAll("[data-close]").forEach((button) => {
      button.addEventListener("click", () => {
        if (button.dataset.close === "symbols") {
          view.symbolsOpen = false;
          root.querySelector("#symbol-drawer")?.classList.remove("open");
        } else {
          view.detailsOpen = false;
          root.querySelector("#details-drawer")?.classList.remove("open");
        }
      });
    });
    root.querySelector("#toggle-swings")?.addEventListener("click", () => {
      view.showSwings = !view.showSwings;
      root.querySelector("#toggle-swings")?.classList.toggle("active", view.showSwings);
      if (view.detail) paint(view.detail);
    });
  }

  function renderAnalysis(detail) {
    const rail = root.querySelector("#analysis-rail");
    if (!rail) return;
    const analysis = detail.analysis || detail.signal?.analysis;
    if (!analysis) {
      const hover = rail.querySelector("#chart-hover");
      const hoverHtml = hover ? hover.outerHTML : `<span id="chart-hover" class="chart-hover" hidden></span>`;
      rail.innerHTML = `<span class="muted">Continuous rules engine starting…</span>${hoverHtml}`;
      return;
    }
    for (const item of analysis.timeframes || []) {
      const button = root.querySelector(`[data-tf="${item.id}"]`);
      if (!button) continue;
      const mark = item.state === "up" ? "↑" : item.state === "down" ? "↓" : item.state === "range" ? "↔" : item.state === "insufficient" ? "·" : "~";
      const klass = analysis.agreement?.conflict?.includes(item.id) ? "conflict" : analysis.agreement?.agree?.includes(item.id) ? "agree" : "mixed";
      button.classList.remove("agree", "conflict", "mixed");
      button.classList.add(klass);
      button.title = item.reason || tfButtonLabel(item.id);
      button.dataset.mark = mark;
    }
    const trap = analysis.trap ? `<span class="flag fake">Fake move: ${analysis.trap.kind.replaceAll("-", " ")}</span>` : `<span class="muted">No fake-move flag</span>`;
    const follow = analysis.followThrough?.state === "weak"
      ? `<span class="flag weak">Weak follow-through</span>`
      : analysis.followThrough?.state && analysis.followThrough.state !== "none"
        ? `<span class="muted">Follow-through: ${analysis.followThrough.state}</span>`
        : "";
    const updated = analysis.updatedAt ? new Date(analysis.updatedAt).toISOString().slice(11, 19) : "—";
    const hover = rail.querySelector("#chart-hover");
    const hoverHtml = hover ? hover.outerHTML : `<span id="chart-hover" class="chart-hover" hidden></span>`;
    rail.innerHTML = `
      <span class="engine-label">Rules engine · ${analysis.agreement?.state || "—"} · ${updated}Z</span>
      ${trap}
      ${follow}
      ${hoverHtml}
    `;
  }

  function renderEntry(detail) {
    const strip = root.querySelector("#entry-strip");
    const setupEl = root.querySelector("#trade-setup");
    const signal = detail.signal || {};
    const analysis = detail.analysis || signal.analysis;
    const active = ACTIVE.includes(detail.status);
    const entry = active ? entryOf(detail) : { price: null, kind: "Entry", time: null };
    const plan = active ? (detail.plan || {}) : {};
    const loading = detail.loaded === false;
    const followNote = detail.status === "triggered" && analysis?.followThrough?.state === "weak" ? " · weak follow-through" : "";
    if (strip) {
      const prices = active ? `
        <div class="entry-prices">
          <div class="entry-price"><span>${entry.kind}</span><b>${entry.text}</b></div>
          <div class="stop-price"><span>Stop</span><b>${helpers.num(plan.stop)}</b></div>
          <div class="invalid-price"><span>Invalidation</span><b>${helpers.num(plan.invalidation)}</b></div>
          <div class="target-price"><span>Take profit</span><b>${helpers.num(plan.target)}</b></div>
        </div>
      ` : `<p class="skip-line">${loading ? "Loading live prices." : `${detail.status}: ${detail.reason || signal.reason || "No entry rule is active."}`}</p>`;
      strip.innerHTML = `
        <div class="entry-status">
          <strong id="trade-title">${detail.name}</strong>
          <span>${helpers.pill(detail.status)} ${helpers.feedPill(detail.feed)} <b class="live-price">${helpers.num(detail.price)}</b>${detail.feed === "live" ? "" : detail.feed === "chart" ? ` <span class="muted">TradingView Deriv chart quote, not an MT5 login</span>` : detail.feed === "unavailable" ? ` <span class="muted">${detail.quoteError || "quote unavailable"}</span>` : ` <span class="muted">demo price, not a Deriv quote</span>`}</span>
          <span class="muted">${TF_LABEL[view.tf]}${signal.direction ? ` · ${signal.direction}` : ""} · price-rule event${followNote}</span>
          ${checklistSummary(signal.checklist || detail.checklist)}
        </div>
        ${prices}
      `;
    }
    renderAnalysis(detail);
    if (setupEl) {
      const records = detail.records || [];
      setupEl.innerHTML = `
        <h2>Setup details</h2>
        <p>${signal.triggerRule || detail.reason || signal.reason || "No entry rule is active."}</p>
        <div class="kv">
          <span>Bias M15</span><b>${signal.bias?.state || "—"}</b>
          <span>Entry type</span><b>${signal.entryType || "—"}</b>
          <span>Price</span><b>${helpers.num(detail.price)}</b>
          <span>Zone</span><b>${Number.isFinite(plan.zoneLow) ? `${helpers.num(plan.zoneLow)} – ${helpers.num(plan.zoneHigh)}` : "—"}</b>
          <span>Target</span><b>${helpers.num(plan.target)}</b>
          <span>TF agreement</span><b>${analysis?.agreement?.state || "—"}</b>
          <span>Strategy</span><b>${analysis?.strategy || "—"}</b>
          <span>Follow-through</span><b>${analysis?.followThrough?.state || "—"}</b>
        </div>
        <p class="muted">${analysis?.agreement?.reason || ""}</p>
        <h3>Entry checklist</h3>
        <ul class="checklist">
          ${(signal.checklist || detail.checklist || []).map((gate) => `<li class="${gate.pass ? "pass" : "fail"}"><b>${gate.pass ? "Passed" : "Waiting"}</b> · ${gate.label}</li>`).join("") || `<li class="muted">Checklist is not ready.</li>`}
        </ul>
        <p class="muted">Watching can open in the location zone. A triggered alert needs the closed M1 rule, a usable spread, H1 confirmation, and no fake-move flag against the setup. The desk does not force an entry. This is not a forecast.</p>
        <p class="muted">${analysis?.trap?.reason || "No fake-move flag on this snapshot."}</p>
        <p class="muted">${analysis?.followThrough?.reason || ""}</p>
        <p class="muted">${(analysis?.notes || []).slice(0, 3).map((note) => note.text).join(" ")}</p>
        <h3>Stored records</h3>
        <ul class="record-list">
          ${records.map((row) => `<li><b>${row.decision}</b> · ${row.strategy} · ${row.agreement || "—"} · ${row.trap || "no trap"} · ${row.outcome || "open"}<div class="muted">${(row.reasons || [])[0] || ""}</div></li>`).join("") || `<li class="muted">No stored record yet.</li>`}
        </ul>
        <p class="muted">${detail.feedLabel || ""}</p>
        <p class="muted">Educational price-rule event. Not financial advice. Not a forecast. Alerts only. Analysis is a deterministic rules engine, not a trained model.</p>
      `;
    }
  }

  function openStream(symbol) {
    closeStream();
    const pending = { close() {} };
    view.source = pending;
    openDeskStream(symbol, {
      onState(detail) {
        if (view.symbol !== symbol) return;
        view.detail = detail;
        renderEntry(view.detail);
        paint(view.detail);
      },
      onTick(tick) {
        if (view.symbol !== symbol) return;
        applyTick(tick);
      },
      onReplace(next) {
        if (view.source === pending) view.source = next;
      },
    }).then((source) => {
      if (view.symbol !== symbol) {
        source.close();
        return;
      }
      if (view.source === pending) view.source = source;
    });
  }

  return {
    async show(snapshot, symbolFromRoute) {
      const previous = view.symbol;
      if (symbolFromRoute) view.symbol = symbolFromRoute;
      const needsShell = !root.querySelector("#trade-chart") || root.dataset.mode !== "trade";
      if (needsShell) {
        renderShell(snapshot);
        root.dataset.mode = "trade";
      } else {
        this.sync(snapshot);
      }
      if (previous !== view.symbol || !view.source) {
        view.detail = null;
        openStream(view.symbol);
      }
    },
    sync(snapshot) {
      if (!snapshot || root.dataset.mode !== "trade") return;
      const select = root.querySelector("#trade-symbol-select");
      if (select && select.options.length === 0 && snapshot.symbols?.length) {
        renderShell(snapshot);
        root.dataset.mode = "trade";
      }
      const nextSelect = root.querySelector("#trade-symbol-select");
      if (nextSelect) nextSelect.value = encodeURIComponent(view.symbol);
      root.querySelectorAll("[data-symbol]").forEach((button) => {
        const name = decodeURIComponent(button.dataset.symbol);
        const row = snapshot.symbols.find((item) => item.name === name);
        button.classList.toggle("active", name === view.symbol);
        const status = button.querySelector(".pill");
        if (row && status) {
          status.className = `pill ${row.status}`;
          status.textContent = row.status;
        }
      });
    },
    currentSymbol() {
      return view.symbol;
    },
    leave() {
      closeStream();
      destroyChart();
      root.dataset.mode = "";
      view.fittedKey = "";
      view.paintedRevision = -1;
      view.detail = null;
    },
  };
}
