import { applyTick, median } from "./candles.js";
import { advanceDemoBook, createDemoBook, forceInvalidationPrice, seedPrior } from "./demo.js";
import { evaluateSymbol, findSwings, orderPlanLevels, publicSignal } from "./engine.js";
import { setupOutcome } from "./outcomes.js";
import { LiveFeed } from "./live.js";
import { TradingViewFeed } from "./tradingview.js";
import { FEED_NOTES, SYMBOLS } from "./symbols.js";

function nowSec() {
  return Math.floor(Date.now() / 1000);
}

function emptySeries() {
  return { m1: [], m5: [], m15: [] };
}

export class SignalStore {
  constructor() {
    this.live = new LiveFeed();
    this.chart = new TradingViewFeed();
    this.symbols = new Map();
    this.alerts = [];
    this.openSetups = new Map();
    this.outcomes = [];
    this.startedAt = Date.now();
    this.liveReady = false;
    this.liveError = null;
    this.priorityName = null;
    this.updateListeners = new Set();
    this.refreshing = false;
    this.loadingLive = new Set();
    for (const symbol of SYMBOLS) {
      this.symbols.set(symbol.name, {
        symbol,
        feedKind: symbol.apiCode ? "live" : symbol.tvSymbol ? "chart" : "demo",
        series: emptySeries(),
        price: null,
        bid: null,
        ask: null,
        spread: null,
        spreadHistory: [],
        prior: null,
        evaluation: null,
        signal: null,
        demoBook: null,
        seriesRevision: 0,
        loaded: !symbol.apiCode && !symbol.tvSymbol,
      });
    }
    this.live.onTick((tick) => this.#onTick(tick));
    this.chart.onQuote((quote) => this.#onChartQuote(quote));
  }

  async start() {
    const now = nowSec();
    for (const state of this.symbols.values()) {
      if (!state.symbol.apiCode && !state.symbol.tvSymbol) this.#loadDemo(state, now);
    }
    this.#evaluateAll();
    this.live.connect();
    this.chart.connect();
    setInterval(() => this.#tickDemoAndEvaluate(), 1000);
    setInterval(() => this.#refreshLiveCandles(), 30000);
    await Promise.all([this.#loadLive(), this.#loadCharts()]);
    this.#evaluateAll();
  }

  watch(name) {
    if (!this.symbols.has(name)) return;
    this.priorityName = name;
    const state = this.symbols.get(name);
    if (state.symbol.apiCode && !state.loaded && state.feedKind !== "demo-fallback") {
      this.#loadOneLive(state).catch((error) => {
        this.liveError = error.message || String(error);
      });
    }
    if (state.symbol.tvSymbol && !state.loaded && state.feedKind !== "demo-fallback") {
      this.#loadOneChart(state).catch((error) => {
        this.liveError = error.message || String(error);
      });
    }
  }

  onUpdate(listener) {
    this.updateListeners.add(listener);
    return () => this.updateListeners.delete(listener);
  }

  #emit(name, kind) {
    if (!this.updateListeners.size) return;
    const payload = kind === "tick" ? this.tickUpdate(name) : this.detail(name);
    if (!payload) return;
    for (const listener of this.updateListeners) listener({ kind, name, payload });
  }

  #loadDemo(state, now) {
    const book = createDemoBook(state.symbol, now);
    state.demoBook = book;
    state.series = { m1: book.m1, m5: book.m5, m15: book.m15 };
    state.price = book.price;
    state.bid = book.bid;
    state.ask = book.ask;
    state.spread = book.spread;
    state.spreadHistory = Array.from({ length: 12 }, () => book.spread);
    state.feedKind = "demo";
    state.loaded = true;
    state.seriesRevision += 1;
  }

  #orderedLiveStates() {
    const liveStates = [...this.symbols.values()].filter((state) => state.symbol.apiCode);
    liveStates.sort((a, b) => {
      if (a.symbol.name === this.priorityName) return -1;
      if (b.symbol.name === this.priorityName) return 1;
      return 0;
    });
    return liveStates;
  }

  async #loadOneLive(state) {
    if (state.feedKind === "live" && state.loaded) return;
    if (this.loadingLive.has(state.symbol.name)) return;
    this.loadingLive.add(state.symbol.name);
    try {
      const code = state.symbol.apiCode;
      const [m1, m5, m15] = await Promise.all([
        this.live.candles(code, "m1"),
        this.live.candles(code, "m5"),
        this.live.candles(code, "m15"),
      ]);
      if (m1.length < 20 || m5.length < 20 || m15.length < 20) {
        throw new Error("Not enough live candles");
      }
      state.series = { m1, m5, m15 };
      state.price = m1.at(-1).close;
      state.feedKind = "live";
      state.loaded = true;
      state.seriesRevision += 1;
      await this.live.subscribe(code);
      this.liveReady = true;
      this.#evaluateState(state);
      this.#emit(state.symbol.name, "state");
    } catch (error) {
      this.liveError = error.message || String(error);
      this.#loadDemo(state, nowSec());
      state.feedKind = "demo-fallback";
      this.#evaluateState(state);
      this.#emit(state.symbol.name, "state");
    } finally {
      this.loadingLive.delete(state.symbol.name);
    }
  }

  async #loadOneChart(state) {
    if (state.feedKind === "chart" && state.loaded) return;
    if (this.loadingLive.has(state.symbol.name)) return;
    this.loadingLive.add(state.symbol.name);
    try {
      const symbol = state.symbol.tvSymbol;
      const m1 = await this.chart.candles(symbol, "m1");
      const m5 = await this.chart.candles(symbol, "m5");
      const m15 = await this.chart.candles(symbol, "m15");
      if (m1.length < 20 || m5.length < 20 || m15.length < 20) {
        throw new Error("Not enough chart candles");
      }
      state.series = { m1, m5, m15 };
      state.price = m1.at(-1).close;
      state.feedKind = "chart";
      state.loaded = true;
      state.demoBook = null;
      state.seriesRevision += 1;
      await this.chart.subscribe(symbol);
      this.#evaluateState(state);
      this.#emit(state.symbol.name, "state");
    } catch (error) {
      this.liveError = error.message || String(error);
      this.#loadDemo(state, nowSec());
      state.feedKind = "demo-fallback";
      this.#evaluateState(state);
      this.#emit(state.symbol.name, "state");
    } finally {
      this.loadingLive.delete(state.symbol.name);
    }
  }

  async #loadCharts() {
    const pending = [...this.symbols.values()].filter((state) => state.symbol.tvSymbol);
    pending.sort((a, b) => {
      if (a.symbol.name === this.priorityName) return -1;
      if (b.symbol.name === this.priorityName) return 1;
      return 0;
    });
    for (const state of pending) await this.#loadOneChart(state);
  }

  async #loadLive() {
    const pending = this.#orderedLiveStates();
    const workers = Array.from({ length: 4 }, async () => {
      while (pending.length) {
        pending.sort((a, b) => {
          if (a.symbol.name === this.priorityName) return -1;
          if (b.symbol.name === this.priorityName) return 1;
          return 0;
        });
        const state = pending.shift();
        if (state) await this.#loadOneLive(state);
      }
    });
    await Promise.all(workers);
  }

  #mergeHistory(previous, incoming) {
    if (!incoming.length) return previous;
    if (!previous.length) return incoming;
    const lastPrev = previous.at(-1);
    const lastNext = incoming.at(-1);
    if (lastPrev.time === lastNext.time) {
      incoming[incoming.length - 1] = {
        time: lastNext.time,
        open: lastNext.open,
        high: Math.max(lastNext.high, lastPrev.high),
        low: Math.min(lastNext.low, lastPrev.low),
        close: lastPrev.close,
      };
    } else if (lastPrev.time > lastNext.time) {
      return previous;
    }
    return incoming;
  }

  async #refreshLiveCandles() {
    if (this.refreshing) return;
    this.refreshing = true;
    try {
      for (const state of this.symbols.values()) {
        const live = state.feedKind === "live" && state.symbol.apiCode && state.loaded;
        const chart = state.feedKind === "chart" && state.symbol.tvSymbol && state.loaded;
        if (!live && !chart) continue;
        try {
          const [m1, m5, m15] = live
            ? await Promise.all([
              this.live.candles(state.symbol.apiCode, "m1", 140),
              this.live.candles(state.symbol.apiCode, "m5", 140),
              this.live.candles(state.symbol.apiCode, "m15", 140),
            ])
            : [
              await this.chart.candles(state.symbol.tvSymbol, "m1", 140),
              await this.chart.candles(state.symbol.tvSymbol, "m5", 140),
              await this.chart.candles(state.symbol.tvSymbol, "m15", 140),
            ];
          state.series = {
            m1: this.#mergeHistory(state.series.m1, m1),
            m5: this.#mergeHistory(state.series.m5, m5),
            m15: this.#mergeHistory(state.series.m15, m15),
          };
          state.seriesRevision += 1;
          if (state.symbol.name === this.priorityName) this.#emit(state.symbol.name, "state");
        } catch (error) {
          this.liveError = error.message || String(error);
        }
      }
    } finally {
      this.refreshing = false;
    }
  }

  #onTick(tick) {
    const state = [...this.symbols.values()].find((item) => item.symbol.apiCode === tick.symbol && item.feedKind === "live");
    if (!state) return;
    const price = Number(tick.quote);
    const bid = Number(tick.bid);
    const ask = Number(tick.ask);
    const epoch = Number(tick.epoch);
    if (!Number.isFinite(price)) return;
    state.price = price;
    if (Number.isFinite(bid) && Number.isFinite(ask)) {
      state.bid = bid;
      state.ask = ask;
      state.spread = Math.max(ask - bid, 0);
      state.spreadHistory.push(state.spread);
      if (state.spreadHistory.length > 40) state.spreadHistory.shift();
    }
    state.series = {
      m1: applyTick(state.series.m1, 60, epoch, price),
      m5: applyTick(state.series.m5, 300, epoch, price),
      m15: applyTick(state.series.m15, 900, epoch, price),
    };
    if (state.symbol.name === this.priorityName) this.#emit(state.symbol.name, "tick");
  }

  #onChartQuote(quote) {
    const state = [...this.symbols.values()].find((item) => item.symbol.tvSymbol && quote.symbol === `DERIV:${item.symbol.tvSymbol}` && item.feedKind === "chart");
    if (!state || !state.loaded) return;
    state.price = quote.quote;
    if (Number.isFinite(quote.bid) && Number.isFinite(quote.ask)) {
      state.bid = quote.bid;
      state.ask = quote.ask;
      state.spread = Math.max(quote.ask - quote.bid, 0);
      state.spreadHistory.push(state.spread);
      if (state.spreadHistory.length > 40) state.spreadHistory.shift();
    }
    state.series = {
      m1: applyTick(state.series.m1, 60, quote.epoch, quote.quote),
      m5: applyTick(state.series.m5, 300, quote.epoch, quote.quote),
      m15: applyTick(state.series.m15, 900, quote.epoch, quote.quote),
    };
    if (state.symbol.name === this.priorityName) this.#emit(state.symbol.name, "tick");
  }

  #tickDemoAndEvaluate() {
    const now = nowSec();
    for (const state of this.symbols.values()) {
      if (state.feedKind === "live" || state.feedKind === "chart" || !state.demoBook) continue;
      const book = advanceDemoBook(state.demoBook, state.symbol, now);
      state.demoBook = book;
      state.series = { m1: book.m1, m5: book.m5, m15: book.m15 };
      state.price = book.price;
      state.bid = book.bid;
      state.ask = book.ask;
      state.spread = book.spread;
      state.spreadHistory.push(book.spread);
      if (state.spreadHistory.length > 40) state.spreadHistory.shift();
      if (state.symbol.name === this.priorityName) this.#emit(state.symbol.name, "tick");
    }
    this.#evaluateAll();
  }

  #evaluateAll() {
    for (const state of this.symbols.values()) this.#evaluateState(state);
  }

  #evaluateState(state) {
    if ((state.symbol.apiCode || state.symbol.tvSymbol) && !state.loaded && state.feedKind !== "demo-fallback") {
      const feed = this.#feedInfo(state);
      state.signal = {
        status: "scanning",
        reason: "Loading live prices.",
        feed: feed.kind,
        feedLabel: feed.label,
        label: "price-rule event",
        price: state.price,
      };
      return;
    }
    const now = nowSec();
    {
      let evaluation = evaluateSymbol({
        m1: state.series.m1,
        m5: state.series.m5,
        m15: state.series.m15,
        price: state.price,
        spread: state.spread,
        spreadHistory: state.spreadHistory,
        nowSec: now,
        prior: state.prior,
      });

      if (!state.prior && state.feedKind !== "live" && state.feedKind !== "chart") {
        const seeded = seedPrior(state.symbol, evaluation, now);
        if (seeded) {
          if (state.symbol.name === "Volatility 90 Index") {
            const forced = forceInvalidationPrice(state.demoBook, evaluation, now);
            state.demoBook = forced;
            state.series = { m1: forced.m1, m5: forced.m5, m15: forced.m15 };
            state.price = forced.price;
            state.bid = forced.bid;
            state.ask = forced.ask;
          }
          evaluation = evaluateSymbol({
            m1: state.series.m1,
            m5: state.series.m5,
            m15: state.series.m15,
            price: state.price,
            spread: state.spread,
            spreadHistory: state.spreadHistory,
            nowSec: now,
            prior: seeded,
          });
        }
      }

      if (
        state.prior &&
        (state.prior.status === "expired" || state.prior.status === "invalidated") &&
        evaluation.status !== "watching" &&
        evaluation.status !== "triggered"
      ) {
        evaluation = {
          ...evaluation,
          status: state.prior.status,
          reason: state.prior.reason,
          plan: orderPlanLevels({ ...(state.prior.plan || evaluation.plan) }),
          id: state.prior.id,
        };
      }

      const previousStatus = state.evaluation?.status;
      const previousReason = state.evaluation?.reason;
      state.evaluation = evaluation;
      if (evaluation.status === "watching" || evaluation.status === "triggered" || evaluation.status === "expired" || evaluation.status === "invalidated") {
        state.prior = {
          id: evaluation.id || `${state.symbol.name}-${evaluation.plan?.enteredAt || now}`,
          status: evaluation.status,
          reason: evaluation.reason,
          plan: evaluation.plan,
        };
        evaluation.id = state.prior.id;
      } else if (evaluation.status === "skipped") {
        state.prior = null;
      } else if (evaluation.status === "scanning" && state.prior && (state.prior.status === "expired" || state.prior.status === "invalidated")) {
        // Price left the finished alert’s zone. Allow a later setup to start cleanly.
        state.prior = null;
      }

      const feed = this.#feedInfo(state);
      state.signal = publicSignal(evaluation, state.symbol, feed);
      state.signal.id = state.prior?.id || state.signal.id;
      state.signal.updatedAt = Date.now();
      state.signal.spreadValue = state.spread;
      state.signal.bid = state.bid;
      state.signal.ask = state.ask;

      this.#recordSetup(state, evaluation, feed);
      if (previousStatus !== evaluation.status && ["watching", "triggered", "expired", "invalidated", "skipped"].includes(evaluation.status)) {
        this.alerts.unshift({
          time: Date.now(),
          symbol: state.symbol.name,
          status: evaluation.status,
          reason: evaluation.reason,
          feed: feed.kind,
          label: "price-rule event",
        });
        this.alerts = this.alerts.slice(0, 200);
      }
      if (
        state.symbol.name === this.priorityName &&
        (previousStatus !== evaluation.status || previousReason !== evaluation.reason)
      ) {
        this.#emit(state.symbol.name, "state");
      }
    }
  }

  #feedInfo(state) {
    if (state.feedKind === "live") {
      return { kind: "live", label: FEED_NOTES.live, spread: state.spread };
    }
    if (state.feedKind === "chart") {
      return { kind: "chart", label: FEED_NOTES.chart, spread: state.spread };
    }
    if (state.feedKind === "demo-fallback") {
      return { kind: "demo-fallback", label: FEED_NOTES.demoFallback, spread: state.spread };
    }
    return { kind: "demo", label: FEED_NOTES.demo, spread: state.spread };
  }

  snapshot() {
    const rows = SYMBOLS.map((symbol) => {
      const state = this.symbols.get(symbol.name);
      const feed = this.#feedInfo(state);
      return {
        name: symbol.name,
        family: symbol.family,
        tick: symbol.tick,
        apiCode: symbol.apiCode,
        minSize: symbol.minSize,
        publishedMinSpread: symbol.publishedMinSpread,
        feed: feed.kind,
        feedLabel: feed.label,
        price: state.price,
        bid: state.bid,
        ask: state.ask,
        spread: state.spread,
        status: state.signal?.status || "scanning",
        reason: state.signal?.reason || "",
        direction: state.signal?.direction || null,
        entryType: state.signal?.entryType || null,
        bias: state.signal?.bias?.state || null,
      };
    });
    const liveCount = rows.filter((row) => row.feed === "live").length;
    const chartCount = rows.filter((row) => row.feed === "chart").length;
    const demoCount = rows.length - liveCount - chartCount;
    return {
      generatedAt: Date.now(),
      timezone: "Africa/Nairobi",
      alertsOnly: true,
      orderPlacement: false,
      kenyaNote:
        "Scope is Kenya. The 25 names are Deriv’s published global MT5 Volatility range. A Kenya MT5 login was not available, so account-level availability is unconfirmed.",
      feedSummary: {
        liveCount,
        chartCount,
        demoCount,
        liveReady: this.liveReady,
        liveError: this.liveError,
        liveSource: "Deriv public Options WebSocket, no account credentials",
        chartSource: "TradingView quotes for Deriv chart symbols that the public options feed does not list",
        classicMt5Host: "ws.derivws.com returned HTTP 530 from this environment",
      },
      symbols: rows,
      alerts: this.alerts,
      outcomes: this.outcomes,
      openSetups: [...this.openSetups.values()],
    };
  }

  #recordSetup(state, evaluation, feed) {
    const plan = evaluation.plan;
    const id = evaluation.id || state.prior?.id;
    if ((evaluation.status === "watching" || evaluation.status === "triggered") && plan && id) {
      const existing = this.openSetups.get(id);
      const entry = Number.isFinite(plan.triggerCandle?.close) ? plan.triggerCandle.close : plan.level;
      if (!existing) {
        this.openSetups.set(id, {
          id,
          symbol: state.symbol.name,
          feed: feed.kind,
          direction: plan.direction,
          status: evaluation.status,
          entry,
          stop: plan.stop,
          invalidation: plan.invalidation,
          target: plan.target,
          openedAt: Date.now(),
        });
      } else {
        existing.status = evaluation.status;
        existing.stop = plan.stop;
        existing.invalidation = plan.invalidation;
        existing.target = plan.target;
        if (Number.isFinite(plan.triggerCandle?.close)) existing.entry = plan.triggerCandle.close;
      }
    }

    for (const [setupId, record] of this.openSetups) {
      if (record.symbol !== state.symbol.name) continue;
      const candle = state.series.m1.at(-1);
      const laterCandle = candle && candle.time * 1000 >= record.openedAt ? candle : null;
      let outcome = setupOutcome(record, state.price, laterCandle);
      if (!outcome && evaluation.status === "expired" && record.id === id) outcome = "expiry";
      if (!outcome && evaluation.status === "invalidated" && record.id === id) {
        outcome = setupOutcome(record, state.price, laterCandle) || "invalidation";
      }
      if (!outcome) continue;
      this.outcomes.unshift({
        ...record,
        outcome,
        closedAt: Date.now(),
        closePrice: state.price,
      });
      this.outcomes = this.outcomes.slice(0, 200);
      this.openSetups.delete(setupId);
    }
  }

  detail(name) {
    const state = this.symbols.get(name);
    if (!state) return null;
    const evaluation = state.evaluation;
    return {
      ...this.snapshot().symbols.find((row) => row.name === name),
      signal: state.signal,
      chart: evaluation?.chart || { m1: [], m5: [], m15: [], forming: {} },
      series: state.series,
      swings: {
        m15: evaluation?.bias?.swings || findSwings(evaluation?.chart?.m15 || []),
        m5: findSwings(evaluation?.chart?.m5 || []),
      },
      plan: evaluation?.plan || null,
      riskNotes: evaluation?.riskNotes || [],
      medianSpread: median(state.spreadHistory),
      seriesRevision: state.seriesRevision,
      loaded: state.loaded,
    };
  }

  tickUpdate(name) {
    const state = this.symbols.get(name);
    if (!state) return null;
    return {
      name,
      price: state.price,
      bid: state.bid,
      ask: state.ask,
      status: state.signal?.status || "scanning",
      reason: state.signal?.reason || "",
      last: {
        m1: state.series.m1.at(-1) || null,
        m5: state.series.m5.at(-1) || null,
        m15: state.series.m15.at(-1) || null,
      },
      seriesRevision: state.seriesRevision,
      loaded: state.loaded,
    };
  }
}
