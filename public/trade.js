const TF_LABEL = { m15: "Bias M15", m5: "Setup M5", m1: "Trigger M1" };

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
    scaleMarks: [],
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

  function ensureChart() {
    const host = root.querySelector("#trade-chart");
    if (!host || !window.LightweightCharts) return;
    if (view.chart) return;
    const { createChart, CandlestickSeries, createSeriesMarkers, CrosshairMode } = window.LightweightCharts;
    view.chart = createChart(host, {
      autoSize: true,
      layout: {
        background: { color: "#0c100b" },
        textColor: "#c5d0bc",
      },
      grid: {
        vertLines: { color: "#1c2619" },
        horzLines: { color: "#1c2619" },
      },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: { borderColor: "#31402c", scaleMargins: { top: 0.12, bottom: 0.1 } },
      timeScale: { borderColor: "#31402c", timeVisible: true, secondsVisible: false, barSpacing: 9, rightOffset: 6 },
    });
    view.series = view.chart.addSeries(CandlestickSeries, {
      upColor: "#7dcea0",
      downColor: "#d27b6c",
      borderVisible: false,
      wickUpColor: "#7dcea0",
      wickDownColor: "#d27b6c",
      autoscaleInfoProvider: (original) => {
        const base = original();
        if (!base) return base;
        const span = Math.max(base.priceRange.maxValue - base.priceRange.minValue, Number.EPSILON);
        const pad = span * 0.06;
        let minValue = base.priceRange.minValue - pad;
        let maxValue = base.priceRange.maxValue + pad;
        for (const price of view.scaleMarks) {
          if (price >= base.priceRange.minValue - span * 0.25 && price <= base.priceRange.maxValue + span * 0.25) {
            minValue = Math.min(minValue, price - pad);
            maxValue = Math.max(maxValue, price + pad);
          }
        }
        return { priceRange: { minValue, maxValue } };
      },
    });
    view.markers = createSeriesMarkers(view.series, []);
  }

  function candleTimeFor(candles, swingTime, tf) {
    const step = tf === "m15" ? 900 : tf === "m5" ? 300 : 60;
    const bucket = Math.floor(swingTime / step) * step;
    return candles.some((candle) => candle.time === bucket) ? bucket : null;
  }

  function setupMarks(detail) {
    const plan = detail.plan || {};
    const marks = [];
    const add = (name, price, kind) => {
      if (Number.isFinite(price)) marks.push({ name, price, kind });
    };
    add("Marked level", plan.level, "level");
    add("Location zone low", plan.zoneLow, "zone");
    add("Location zone high", plan.zoneHigh, "zone");
    add("Stop", plan.stop, "stop");
    add("Invalidation", plan.invalidation, "invalidation");
    add("First target", plan.target, "target");
    add("Pullback extreme", plan.pullbackExtreme, "level");
    if (plan.range) {
      add("Range high", plan.range.high, "range");
      add("Range low", plan.range.low, "range");
    }
    for (const swing of detail.swings?.m15?.highs?.slice(-4) || []) add(`M15 swing high`, swing.price, "swing");
    for (const swing of detail.swings?.m15?.lows?.slice(-4) || []) add(`M15 swing low`, swing.price, "swing");
    for (const swing of detail.swings?.m5?.highs?.slice(-4) || []) add(`M5 swing high`, swing.price, "swing");
    for (const swing of detail.swings?.m5?.lows?.slice(-4) || []) add(`M5 swing low`, swing.price, "swing");
    return marks;
  }

  function paint(detail) {
    ensureChart();
    if (!view.series) return;
    const candles = (detail.series?.[view.tf] || detail.chart?.[view.tf] || []).map((candle) => ({
      time: candle.time,
      open: candle.open,
      high: candle.high,
      low: candle.low,
      close: candle.close,
    }));
    if (!candles.length) return;

    const fitKey = `${detail.name}:${view.tf}`;
    const previousRange = view.chart.timeScale().getVisibleLogicalRange();
    view.series.setData(candles);

    for (const line of view.priceLines) view.series.removePriceLine(line);
    view.priceLines = [];
    const plan = detail.plan || {};
    view.scaleMarks = [plan.level, plan.zoneLow, plan.zoneHigh, plan.stop, plan.invalidation, plan.target, plan.range?.high, plan.range?.low].filter(Number.isFinite);
    const line = (price, color, style = 2, width = 1) => {
      if (!Number.isFinite(price)) return;
      view.priceLines.push(
        view.series.createPriceLine({
          price,
          color,
          lineWidth: width,
          lineStyle: style,
          axisLabelVisible: false,
          title: "",
        }),
      );
    };
    line(plan.zoneHigh, "#d6b15a");
    line(plan.zoneLow, "#d6b15a");
    line(plan.level, "#f0d48a", 0, 2);
    line(plan.stop, "#e07a5f", 0, 2);
    line(plan.invalidation, "#d27b6c", 2, 2);
    line(plan.target, "#7dcea0", 2, 2);
    if (plan.range) {
      line(plan.range.high, "#7eb6d9");
      line(plan.range.low, "#7eb6d9");
    }

    const markers = [];
    const swingSource = view.tf === "m15" ? "m15" : "m5";
    const swings = detail.swings?.[swingSource];
    for (const swing of swings?.highs?.slice(-6) || []) {
      const time = candleTimeFor(candles, swing.time, view.tf);
      if (time) markers.push({ time, position: "aboveBar", color: "#7eb6d9", shape: "circle", text: "SH" });
    }
    for (const swing of swings?.lows?.slice(-6) || []) {
      const time = candleTimeFor(candles, swing.time, view.tf);
      if (time) markers.push({ time, position: "belowBar", color: "#7eb6d9", shape: "circle", text: "SL" });
    }
    if (plan.triggerCandle?.time) {
      const time = candleTimeFor(candles, plan.triggerCandle.time, view.tf);
      if (time) {
        markers.push({
          time,
          position: plan.direction === "short" ? "aboveBar" : "belowBar",
          color: "#d6b15a",
          shape: plan.direction === "short" ? "arrowDown" : "arrowUp",
          text: "trigger",
        });
      }
    }
    markers.sort((a, b) => a.time - b.time);
    view.markers.setMarkers(markers);

    if (view.fittedKey !== fitKey) {
      const visible = view.tf === "m1" ? 72 : view.tf === "m5" ? 56 : 40;
      const last = candles.length - 1;
      view.chart.timeScale().setVisibleLogicalRange({
        from: Math.max(0, last - visible),
        to: last + 4,
      });
      view.fittedKey = fitKey;
    } else if (previousRange) {
      view.chart.timeScale().setVisibleLogicalRange(previousRange);
    }
  }

  function renderShell(snapshot) {
    const symbols = snapshot?.symbols || [];
    if (!view.symbol) {
      const active = symbols.find((row) => row.status === "triggered" || row.status === "watching");
      view.symbol = active?.name || symbols[0]?.name || "Volatility 75 Index";
    }
    root.innerHTML = `
      <section class="trade-layout">
        <aside class="panel trade-symbols">
          <h2>Symbols</h2>
          <div class="trade-symbol-list">
            ${symbols.map((row) => `
              <button class="trade-symbol ${row.name === view.symbol ? "active" : ""}" data-symbol="${encodeURIComponent(row.name)}">
                <span class="trade-symbol-name">${row.name}</span>
                <span class="pill ${row.status}">${row.status}</span>
              </button>
            `).join("")}
          </div>
        </aside>
        <div class="trade-main">
          <div class="panel">
            <div class="trade-toolbar">
              <div>
                <h2 id="trade-title">${view.symbol}</h2>
                <p class="muted" id="trade-meta">Loading chart…</p>
              </div>
              <div class="trade-controls">
                <label class="trade-picker">Symbol
                  <select id="trade-symbol-select">
                    ${symbols.map((row) => `<option value="${encodeURIComponent(row.name)}" ${row.name === view.symbol ? "selected" : ""}>${row.name}</option>`).join("")}
                  </select>
                </label>
                <div class="tf">
                  ${Object.entries(TF_LABEL).map(([tf, label]) => `<button data-tf="${tf}" class="${view.tf === tf ? "active" : ""}">${label}</button>`).join("")}
                </div>
              </div>
            </div>
            <div id="trade-chart" class="trade-chart"></div>
            <div class="mark-legend" aria-label="Chart mark colors">
              <span><i class="swatch level"></i>Level</span>
              <span><i class="swatch zone"></i>Zone</span>
              <span><i class="swatch stop"></i>Stop</span>
              <span><i class="swatch invalidation"></i>Invalidation</span>
              <span><i class="swatch target"></i>Target</span>
              <span><i class="swatch swing"></i>Swing</span>
            </div>
            <p class="muted">Latest candles are shown first. Drag to pan, scroll to zoom. Marks use closed candles. This view does not place orders.</p>
          </div>
          <div class="trade-side">
            <div class="panel" id="trade-marks"></div>
            <div class="panel" id="trade-setup"></div>
          </div>
        </div>
      </section>
    `;
    destroyChart();
    view.fittedKey = "";
    root.querySelectorAll("[data-symbol]").forEach((button) => {
      button.addEventListener("click", () => {
        view.symbol = decodeURIComponent(button.dataset.symbol);
        location.hash = `#/trade/${encodeURIComponent(view.symbol)}`;
      });
    });
    root.querySelector("#trade-symbol-select")?.addEventListener("change", (event) => {
      view.symbol = decodeURIComponent(event.target.value);
      location.hash = `#/trade/${encodeURIComponent(view.symbol)}`;
    });
    root.querySelectorAll("[data-tf]").forEach((button) => {
      button.addEventListener("click", () => {
        view.tf = button.dataset.tf;
        root.querySelectorAll("[data-tf]").forEach((item) => item.classList.toggle("active", item.dataset.tf === view.tf));
        if (view.detail) {
          renderMarks(view.detail);
          paint(view.detail);
        }
      });
    });
  }

  function renderMarks(detail) {
    const marks = setupMarks(detail);
    const planMarks = marks.filter((mark) => mark.kind !== "swing");
    const swingMarks = marks.filter((mark) => mark.kind === "swing");
    const marksEl = root.querySelector("#trade-marks");
    const setupEl = root.querySelector("#trade-setup");
    const signal = detail.signal || {};
    if (marksEl) {
      marksEl.innerHTML = `
        <h3>Setup marks</h3>
        ${planMarks.length ? `<ul class="mark-list">${planMarks.map((mark) => `<li><span>${mark.name}</span><b>${helpers.num(mark.price)}</b></li>`).join("")}</ul>` : `<p class="muted">No setup marks yet. Bias or location is not ready.</p>`}
        ${swingMarks.length ? `<details class="swing-details"><summary>Recent swings</summary><ul class="mark-list">${swingMarks.map((mark) => `<li><span>${mark.name}</span><b>${helpers.num(mark.price)}</b></li>`).join("")}</ul></details>` : ""}
      `;
    }
    if (setupEl) {
      setupEl.innerHTML = `
        <h3>Setup</h3>
        <p>${helpers.feedPill(detail.feed)} ${helpers.pill(detail.status)}</p>
        <div class="kv">
          <span>Label</span><b>price-rule event</b>
          <span>Price</span><b>${helpers.num(detail.price)}</b>
          <span>Bias M15</span><b>${signal.bias?.state || "—"}</b>
          <span>Entry type</span><b>${signal.entryType || "—"}</b>
          <span>Direction</span><b>${signal.direction || "—"}</b>
          <span>Stop</span><b>${helpers.num(signal.stop)}</b>
          <span>Invalidation</span><b>${helpers.num(signal.invalidation)}</b>
        </div>
        <p>${signal.triggerRule || signal.reason || ""}</p>
        <p class="muted">${detail.feedLabel || ""}</p>
      `;
    }
    const title = root.querySelector("#trade-title");
    const meta = root.querySelector("#trade-meta");
    if (title) title.textContent = detail.name;
    if (meta) meta.textContent = `${TF_LABEL[view.tf]} · ${detail.feed === "live" ? "live public feed" : "demo feed"} · alerts only`;
  }

  return {
    setSymbol(name) {
      if (name && name !== view.symbol) {
        view.symbol = name;
        view.fittedKey = "";
      }
    },
    async show(snapshot, symbolFromRoute) {
      if (symbolFromRoute) view.symbol = symbolFromRoute;
      const needsShell = !root.querySelector("#trade-chart") || root.dataset.mode !== "trade";
      if (needsShell) {
        renderShell(snapshot);
        root.dataset.mode = "trade";
      } else {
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
      }
      const res = await fetch(`/api/symbols/${encodeURIComponent(view.symbol)}`);
      if (!res.ok) return;
      view.detail = await res.json();
      renderMarks(view.detail);
      paint(view.detail);
    },
    leave() {
      destroyChart();
      root.dataset.mode = "";
      view.fittedKey = "";
    },
  };
}
