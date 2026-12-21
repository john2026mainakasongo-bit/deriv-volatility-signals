import { applyTick, median } from "./candles.js";
import { advanceDemoBook, createDemoBook, forceInvalidationPrice, seedPrior } from "./demo.js";
import { evaluateSymbol, findSwings, publicSignal } from "./engine.js";
import { LiveFeed } from "./live.js";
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
    this.symbols = new Map();
    this.alerts = [];
    this.startedAt = Date.now();
    this.liveReady = false;
    this.liveError = null;
    for (const symbol of SYMBOLS) {
      this.symbols.set(symbol.name, {
        symbol,
        feedKind: symbol.apiCode ? "live" : "demo",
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
      });
    }
    this.live.onTick((tick) => this.#onTick(tick));
  }

  async start() {
    const now = nowSec();
    for (const state of this.symbols.values()) {
      if (!state.symbol.apiCode) this.#loadDemo(state, now);
    }
    this.#evaluateAll();
    this.live.connect();
    await this.#loadLive();
    this.#evaluateAll();
    setInterval(() => this.#tickDemoAndEvaluate(), 1000);
    setInterval(() => this.#refreshLiveCandles(), 30000);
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
  }

  async #loadLive() {
    const liveStates = [...this.symbols.values()].filter((state) => state.symbol.apiCode);
    for (const state of liveStates) {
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
        await this.live.subscribe(code);
        this.liveReady = true;
      } catch (error) {
        this.liveError = error.message || String(error);
        this.#loadDemo(state, nowSec());
        state.feedKind = "demo-fallback";
      }
    }
  }

  async #refreshLiveCandles() {
    for (const state of this.symbols.values()) {
      if (state.feedKind !== "live" || !state.symbol.apiCode) continue;
      try {
        const code = state.symbol.apiCode;
        const [m1, m5, m15] = await Promise.all([
          this.live.candles(code, "m1", 140),
          this.live.candles(code, "m5", 140),
          this.live.candles(code, "m15", 140),
        ]);
        state.series = { m1, m5, m15 };
      } catch (error) {
        this.liveError = error.message || String(error);
      }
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
  }

  #tickDemoAndEvaluate() {
    const now = nowSec();
    for (const state of this.symbols.values()) {
      if (state.feedKind === "live" || !state.demoBook) continue;
      const book = advanceDemoBook(state.demoBook, state.symbol, now);
      state.demoBook = book;
      state.series = { m1: book.m1, m5: book.m5, m15: book.m15 };
      state.price = book.price;
      state.bid = book.bid;
      state.ask = book.ask;
      state.spread = book.spread;
      state.spreadHistory.push(book.spread);
      if (state.spreadHistory.length > 40) state.spreadHistory.shift();
    }
    this.#evaluateAll();
  }

  #evaluateAll() {
    const now = nowSec();
    for (const state of this.symbols.values()) {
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

      if (!state.prior && state.feedKind !== "live") {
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
          plan: state.prior.plan || evaluation.plan,
          id: state.prior.id,
        };
      }

      const previousStatus = state.evaluation?.status;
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
    }
  }

  #feedInfo(state) {
    if (state.feedKind === "live") {
      return { kind: "live", label: FEED_NOTES.live, spread: state.spread };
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
        signal: state.signal,
      };
    });
    const liveCount = rows.filter((row) => row.feed === "live").length;
    const demoCount = rows.length - liveCount;
    return {
      generatedAt: Date.now(),
      timezone: "Africa/Nairobi",
      alertsOnly: true,
      orderPlacement: false,
      kenyaNote:
        "Scope is Kenya. The 25 names are Deriv’s published global MT5 Volatility range. A Kenya MT5 login was not available, so account-level availability is unconfirmed.",
      feedSummary: {
        liveCount,
        demoCount,
        liveReady: this.liveReady,
        liveError: this.liveError,
        liveSource: "Deriv public Options WebSocket, no account credentials",
        classicMt5Host: "ws.derivws.com returned HTTP 530 from this environment",
      },
      symbols: rows,
      alerts: this.alerts,
    };
  }

  detail(name) {
    const state = this.symbols.get(name);
    if (!state) return null;
    const evaluation = state.evaluation;
    return {
      ...this.snapshot().symbols.find((row) => row.name === name),
      chart: evaluation?.chart || { m1: [], m5: [], m15: [], forming: {} },
      series: state.series,
      swings: {
        m15: evaluation?.bias?.swings || findSwings(evaluation?.chart?.m15 || []),
        m5: findSwings(evaluation?.chart?.m5 || []),
      },
      plan: evaluation?.plan || null,
      riskNotes: evaluation?.riskNotes || [],
      medianSpread: median(state.spreadHistory),
    };
  }
}
