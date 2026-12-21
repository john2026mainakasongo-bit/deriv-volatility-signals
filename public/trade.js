const TF_LABEL = { m15: "Bias M15", m5: "Setup M5", m1: "Trigger M1" };
const ACTIVE = ["watching", "triggered", "expired", "invalidated"];

export function createTradeView(root, helpers) {
  const view = {
    symbol: null,
    tf: "m5",
    chart: null,
    series: null,
    markers: null,
    priceLines: [],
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
    const { createChart, CandlestickSeries, createSeriesMarkers, CrosshairMode } = window.LightweightCharts;
    view.chart = createChart(host, {
      autoSize: true,
      layout: { background: { color: "#0c100b" }, textColor: "#c5d0bc" },
      grid: { vertLines: { color: "#172014" }, horzLines: { color: "#172014" } },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: { borderColor: "#31402c", scaleMargins: { top: 0.08, bottom: 0.06 } },
      timeScale: { borderColor: "#31402c", timeVisible: true, secondsVisible: false, barSpacing: 9, rightOffset: 18 },
    });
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
    const step = tf === "m15" ? 900 : tf === "m5" ? 300 : 60;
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

  function drawMarks(detail, candles) {
    for (const line of view.priceLines) view.series.removePriceLine(line);
    view.priceLines = [];
    const active = ACTIVE.includes(detail.status);
    const plan = active ? (detail.plan || {}) : {};
    const entry = active ? entryOf(detail) : { price: null, kind: "Entry", time: null };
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
    markers.sort((a, b) => a.time - b.time);
    view.markers.setMarkers(markers);
    requestAnimationFrame(() => placeLabels());
  }

  function paint(detail, { resetRange = false } = {}) {
    ensureChart();
    if (!view.series) return;
    const candles = candlesOf(detail);
    if (!candles.length) return;

    const fitKey = `${detail.name}:${view.tf}`;
    const previousRange = view.chart.timeScale().getVisibleLogicalRange();
    const revision = detail.seriesRevision ?? 0;
    const mustReload = resetRange || view.paintedRevision !== revision || view.fittedKey !== fitKey;
    if (mustReload) view.series.setData(candles);
    else view.series.update(candles.at(-1));
    view.paintedRevision = revision;
    drawMarks(detail, candles);

    if (view.fittedKey !== fitKey) {
      const visible = view.tf === "m1" ? 64 : view.tf === "m5" ? 48 : 36;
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
    }
    if (tick.seriesRevision !== view.detail.seriesRevision) {
      view.detail.seriesRevision = tick.seriesRevision;
    }
    for (const tf of ["m1", "m5", "m15"]) {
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
    ].filter((item) => Number.isFinite(item.price));

    const placed = items.map((item) => ({
      ...item,
      y: view.series.priceToCoordinate(item.price),
    })).filter((item) => item.y != null);
    placed.sort((a, b) => a.y - b.y);
    for (let i = 1; i < placed.length; i += 1) {
      if (placed[i].y - placed[i - 1].y < 20) placed[i].y = placed[i - 1].y + 20;
    }

    const scaleWidth = view.chart.priceScale("right").width();
    layer.innerHTML = placed.map((item) => `
      <div class="chart-label ${item.key}" style="top:${Math.round(item.y - 10)}px; right:${Math.round(scaleWidth + 6)}px; border-color:${item.color}; color:${item.color}">
        ${item.text} ${helpers.num(item.price)}
      </div>
    `).join("");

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
          <div class="tf">
            ${Object.entries(TF_LABEL).map(([tf, label]) => `<button data-tf="${tf}" class="${view.tf === tf ? "active" : ""}">${label}</button>`).join("")}
          </div>
          <button type="button" id="toggle-symbols" class="ghost-btn">Symbols</button>
          <button type="button" id="toggle-details" class="ghost-btn">Details</button>
          <button type="button" id="toggle-swings" class="ghost-btn ${view.showSwings ? "active" : ""}">Swings</button>
        </div>
        <div class="entry-strip" id="entry-strip"></div>
        <div class="trade-chart-wrap">
          <div id="trade-zone" class="trade-zone" hidden></div>
          <div id="trade-chart" class="trade-chart"></div>
          <div id="trade-labels" class="trade-labels"></div>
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

  function renderEntry(detail) {
    const strip = root.querySelector("#entry-strip");
    const setupEl = root.querySelector("#trade-setup");
    const signal = detail.signal || {};
    const active = ACTIVE.includes(detail.status);
    const entry = active ? entryOf(detail) : { price: null, kind: "Entry", time: null };
    const plan = active ? (detail.plan || {}) : {};
    const loading = detail.loaded === false;
    if (strip) {
      const prices = active ? `
        <div class="entry-prices">
          <div class="entry-price"><span>${entry.kind}</span><b>${entry.text}</b></div>
          <div class="stop-price"><span>Stop</span><b>${helpers.num(plan.stop)}</b></div>
          <div class="invalid-price"><span>Invalidation</span><b>${helpers.num(plan.invalidation)}</b></div>
        </div>
      ` : `<p class="skip-line">${loading ? "Loading live prices." : `${detail.status}: ${detail.reason || signal.reason || "No entry rule is active."}`}</p>`;
      strip.innerHTML = `
        <div class="entry-status">
          <strong id="trade-title">${detail.name}</strong>
          <span>${helpers.pill(detail.status)} ${helpers.feedPill(detail.feed)} <b class="live-price">${helpers.num(detail.price)}</b>${detail.feed === "live" ? "" : ` <span class="muted">demo price, not a Deriv quote</span>`}</span>
          <span class="muted">${TF_LABEL[view.tf]}${signal.direction ? ` · ${signal.direction}` : ""} · price-rule event</span>
        </div>
        ${prices}
      `;
    }
    if (setupEl) {
      setupEl.innerHTML = `
        <h2>Setup details</h2>
        <p>${signal.triggerRule || detail.reason || signal.reason || "No entry rule is active."}</p>
        <div class="kv">
          <span>Bias M15</span><b>${signal.bias?.state || "—"}</b>
          <span>Entry type</span><b>${signal.entryType || "—"}</b>
          <span>Price</span><b>${helpers.num(detail.price)}</b>
          <span>Zone</span><b>${Number.isFinite(plan.zoneLow) ? `${helpers.num(plan.zoneLow)} – ${helpers.num(plan.zoneHigh)}` : "—"}</b>
          <span>Target</span><b>${helpers.num(plan.target)}</b>
        </div>
        <p class="muted">${detail.feedLabel || ""}</p>
        <p class="muted">Educational price-rule event. Not financial advice. Alerts only.</p>
      `;
    }
  }

  function openStream(symbol) {
    closeStream();
    const source = new EventSource(`/api/stream?symbol=${encodeURIComponent(symbol)}`);
    view.source = source;
    source.addEventListener("state", (event) => {
      if (view.symbol !== symbol) return;
      view.detail = JSON.parse(event.data);
      renderEntry(view.detail);
      paint(view.detail);
    });
    source.addEventListener("tick", (event) => {
      if (view.symbol !== symbol) return;
      applyTick(JSON.parse(event.data));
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
      if (select) select.value = encodeURIComponent(view.symbol);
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
