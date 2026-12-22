import { aggregate, applyTick, median } from "./candles.js";
import { analyzeSymbol, ENGINE_LABEL, ENGINE_NOTE } from "./analysis.js";
import { advanceDemoBook, createDemoBook, forceInvalidationPrice, seedPrior, stallFollowThrough } from "./demo.js";
import { evaluateSymbol, findSwings, orderPlanLevels, publicSignal, trapAgainst } from "./engine.js";
import { setupOutcome } from "./outcomes.js";
import { RecordBook } from "./records.js";
import { LiveFeed } from "./live.js";
import { TradingViewFeed } from "./tradingview.js";
import { FEED_NOTES, SYMBOLS } from "./symbols.js";
import { CORE_TIMEFRAMES, EXTRA_TIMEFRAMES, TIMEFRAME_IDS, emptySeries, secondsOf } from "./timeframes.js";

function nowSec() {
  return Math.floor(Date.now() / 1000);
}

const CORE_COUNT = { m1: 500, m5: 140, m15: 140 };
const EXTRA_COUNT = {
  m2: 160,
  m3: 160,
  m10: 140,
  m30: 140,
  h1: 120,
  h2: 100,
  h4: 90,
  h8: 70,
  d1: 60,
};

export class SignalStore {
  constructor({ persist = true, live, chart } = {}) {
    this.live = live || new LiveFeed();
    this.chart = chart || new TradingViewFeed();
    this.symbols = new Map();
    this.alerts = [];
    this.openSetups = new Map();
    this.outcomes = [];
    this.records = new RecordBook({ persist });
    this.startedAt = Date.now();
    this.liveReady = false;
    this.liveError = null;
    this.priorityName = null;
    this.updateListeners = new Set();
    this.refreshing = false;
    this.loadingLive = new Set();
    this.loadingExtra = new Set();
    this.analysisCycles = 0;
    this.lastAnalysisAt = null;
    this.timers = [];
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
        analysis: null,
        signal: null,
        demoBook: null,
        seriesRevision: 0,
        loaded: !symbol.apiCode && !symbol.tvSymbol,
        extraLoaded: false,
        quoteFailedAt: 0,
        quoteError: null,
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
    this.timers.push(setInterval(() => this.#tickDemoAndEvaluate(), 1000));
    this.timers.push(setInterval(() => this.#retryUnavailableCharts(), 20000));
    this.timers.push(setInterval(() => this.#refreshLiveCandles(false), 30000));
    this.timers.push(setInterval(() => this.#refreshLiveCandles(true), 120000));
    this.timers.push(setInterval(() => {
      try {
        this.records.persist();
      } catch {
        // A failed record save must not stop the alerts desk.
      }
    }, 5000));
    await Promise.all([this.#loadLive(), this.#loadCharts()]);
    this.#evaluateAll();
    this.#loadAllExtra().catch((error) => {
      this.liveError = error.message || String(error);
    });
  }

  stop() {
    for (const timer of this.timers) clearInterval(timer);
    this.timers = [];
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
    if (state.symbol.tvSymbol && (!state.loaded || state.feedKind === "unavailable")) {
      this.#loadOneChart(state).catch((error) => {
        this.liveError = error.message || String(error);
      });
    }
    if (state.loaded && !state.extraLoaded && state.feedKind !== "demo" && state.feedKind !== "demo-fallback" && state.feedKind !== "unavailable") {
      this.#loadExtra(state).catch((error) => {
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

  #applySeries(state, series) {
    const next = emptySeries();
    for (const id of TIMEFRAME_IDS) next[id] = series[id] || state.series[id] || [];
    state.series = next;
  }

  #fillDerivedTimeframes(state) {
    const m1 = state.series.m1 || [];
    if (m1.length < 20) return;
    const next = { ...state.series };
    for (const id of EXTRA_TIMEFRAMES) {
      if (next[id]?.length >= 20) continue;
      next[id] = aggregate(m1, secondsOf(id));
    }
    state.series = next;
  }

  #markQuoteUnavailable(state, error) {
    state.demoBook = null;
    state.series = emptySeries();
    state.price = null;
    state.bid = null;
    state.ask = null;
    state.spread = null;
    state.spreadHistory = [];
    state.feedKind = "unavailable";
    state.loaded = true;
    state.extraLoaded = true;
    state.quoteFailedAt = Date.now();
    state.quoteError = error?.message || String(error || "Quote unavailable");
    state.seriesRevision += 1;
    this.liveError = state.quoteError;
  }

  #loadDemo(state, now) {
    const book = createDemoBook(state.symbol, now);
    state.demoBook = book;
    this.#applySeries(state, book);
    state.price = book.price;
    state.bid = book.bid;
    state.ask = book.ask;
    state.spread = book.spread;
    state.spreadHistory = Array.from({ length: 12 }, () => book.spread);
    state.feedKind = "demo";
    state.loaded = true;
    state.extraLoaded = true;
    this.#fillDerivedTimeframes(state);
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

  async #fetchCore(state) {
    if (state.feedKind === "chart" || (state.symbol.tvSymbol && !state.symbol.apiCode)) {
      const symbol = state.symbol.tvSymbol;
      const m1 = await this.chart.candles(symbol, "m1", CORE_COUNT.m1);
      const m5 = await this.chart.candles(symbol, "m5", CORE_COUNT.m5);
      const m15 = await this.chart.candles(symbol, "m15", CORE_COUNT.m15);
      return { m1, m5, m15 };
    }
    const code = state.symbol.apiCode;
    const [m1, m5, m15] = await Promise.all([
      this.live.candles(code, "m1", CORE_COUNT.m1),
      this.live.candles(code, "m5", CORE_COUNT.m5),
      this.live.candles(code, "m15", CORE_COUNT.m15),
    ]);
    return { m1, m5, m15 };
  }

  async #loadOneLive(state) {
    if (state.feedKind === "live" && state.loaded) return;
    if (this.loadingLive.has(state.symbol.name)) return;
    this.loadingLive.add(state.symbol.name);
    try {
      const core = await this.#fetchCore(state);
      if (core.m1.length < 20 || core.m5.length < 20 || core.m15.length < 20) {
        throw new Error("Not enough live candles");
      }
      this.#applySeries(state, core);
      this.#fillDerivedTimeframes(state);
      state.price = core.m1.at(-1).close;
      state.feedKind = "live";
      state.loaded = true;
      state.seriesRevision += 1;
      await this.live.subscribe(state.symbol.apiCode);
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
    if (state.feedKind === "unavailable" && Date.now() - state.quoteFailedAt < 15000) return;
    if (this.loadingLive.has(state.symbol.name)) return;
    this.loadingLive.add(state.symbol.name);
    try {
      const core = await this.#fetchCore({ ...state, feedKind: "chart" });
      if (core.m1.length < 20 || core.m5.length < 20 || core.m15.length < 20) {
        throw new Error("Not enough chart candles");
      }
      this.#applySeries(state, core);
      this.#fillDerivedTimeframes(state);
      state.price = core.m1.at(-1).close;
      state.feedKind = "chart";
      state.loaded = true;
      state.demoBook = null;
      state.quoteFailedAt = 0;
      state.quoteError = null;
      state.seriesRevision += 1;
      await this.chart.subscribe(state.symbol.tvSymbol);
      this.#evaluateState(state);
      this.#emit(state.symbol.name, "state");
    } catch (error) {
      this.#markQuoteUnavailable(state, error);
      this.#evaluateState(state);
      this.#emit(state.symbol.name, "state");
    } finally {
      this.loadingLive.delete(state.symbol.name);
    }
  }

  async #loadExtra(state) {
    if (!state.loaded || state.extraLoaded) return;
    if (state.feedKind === "demo" || state.feedKind === "demo-fallback" || state.feedKind === "unavailable") {
      state.extraLoaded = true;
      return;
    }
    if (this.loadingExtra.has(state.symbol.name)) return;
    this.loadingExtra.add(state.symbol.name);
    try {
      this.#fillDerivedTimeframes(state);
      const next = { ...state.series };
      const nativeExtra = state.feedKind === "chart" ? ["h4", "d1", "h1", "m30"] : ["m30", "h1", "h4", "d1"];
      for (const tf of nativeExtra) {
        try {
          const count = EXTRA_COUNT[tf] || 80;
          const rows = state.feedKind === "live"
            ? await this.live.candles(state.symbol.apiCode, tf, count)
            : await this.chart.candles(state.symbol.tvSymbol, tf, count);
          if (rows.length) {
            const previous = state.series[tf] || [];
            next[tf] = rows.length >= previous.length ? rows : this.#mergeHistory(previous, rows);
          }
        } catch (error) {
          this.liveError = `${state.symbol.name} ${tf}: ${error.message || String(error)}`;
        }
      }
      if (next.h1?.length) next.h2 = aggregate(next.h1, 7200);
      if (next.h4?.length) next.h8 = aggregate(next.h4, 28800);
      state.series = next;
      state.extraLoaded = true;
      state.seriesRevision += 1;
      this.#evaluateState(state);
      this.#emit(state.symbol.name, "state");
    } finally {
      this.loadingExtra.delete(state.symbol.name);
    }
  }

  async #loadAllExtra() {
    const pending = [...this.symbols.values()].filter((state) => state.loaded && !state.extraLoaded);
    pending.sort((a, b) => {
      if (a.symbol.name === this.priorityName) return -1;
      if (b.symbol.name === this.priorityName) return 1;
      return 0;
    });
    for (const state of pending) {
      try {
        await this.#loadExtra(state);
      } catch (error) {
        this.liveError = error.message || String(error);
      }
    }
    for (const state of pending) {
      if (state.feedKind !== "chart") continue;
      if ((state.series.h4 || []).length >= 20 && (state.series.d1 || []).length >= 20) continue;
      state.extraLoaded = false;
      try {
        await this.#loadExtra(state);
      } catch (error) {
        this.liveError = error.message || String(error);
      }
    }
  }

  #retryUnavailableCharts() {
    for (const state of this.symbols.values()) {
      if (state.feedKind !== "unavailable" || !state.symbol.tvSymbol) continue;
      this.#loadOneChart(state).catch((error) => {
        this.liveError = error.message || String(error);
      });
    }
  }

  async #loadCharts() {
    const pending = [...this.symbols.values()].filter((state) => state.symbol.tvSymbol);
    pending.sort((a, b) => {
      if (a.symbol.name === this.priorityName) return -1;
      if (b.symbol.name === this.priorityName) return 1;
      return 0;
    });
    const workers = Array.from({ length: 3 }, async () => {
      while (pending.length) {
        pending.sort((a, b) => {
          if (a.symbol.name === this.priorityName) return -1;
          if (b.symbol.name === this.priorityName) return 1;
          return 0;
        });
        const state = pending.shift();
        if (state) await this.#loadOneChart(state);
      }
    });
    await Promise.all(workers);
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

  async #refreshLiveCandles(includeExtra = false) {
    if (this.refreshing || this.loadingExtra.size) return;
    this.refreshing = true;
    try {
      for (const state of this.symbols.values()) {
        const live = state.feedKind === "live" && state.symbol.apiCode && state.loaded;
        const chart = state.feedKind === "chart" && state.symbol.tvSymbol && state.loaded;
        if (!live && !chart) continue;
        try {
          const next = { ...state.series };
          const ids = includeExtra && state.extraLoaded
            ? [...CORE_TIMEFRAMES, "m30", "h1", "h4", "d1"]
            : CORE_TIMEFRAMES;
          for (const tf of ids) {
            const count = CORE_COUNT[tf] || EXTRA_COUNT[tf] || 80;
            const rows = live
              ? await this.live.candles(state.symbol.apiCode, tf, count)
              : await this.chart.candles(state.symbol.tvSymbol, tf, count);
            next[tf] = this.#mergeHistory(state.series[tf] || [], rows);
          }
          state.series = next;
          if (next.h1?.length) state.series.h2 = aggregate(next.h1, 7200);
          if (next.h4?.length) state.series.h8 = aggregate(next.h4, 28800);
          if (!includeExtra) this.#fillDerivedTimeframes(state);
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

  #applyTickToSeries(state, epoch, price) {
    const next = { ...state.series };
    for (const id of TIMEFRAME_IDS) {
      if (!next[id]?.length) continue;
      next[id] = applyTick(next[id], secondsOf(id), epoch, price);
    }
    state.series = next;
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
    this.#applyTickToSeries(state, epoch, price);
    if (state.symbol.name === this.priorityName) this.#emit(state.symbol.name, "tick");
  }

  #onChartQuote(quote) {
    const state = [...this.symbols.values()].find((item) => item.symbol.tvSymbol && quote.symbol === `DERIV:${item.symbol.tvSymbol}` && item.feedKind === "chart");
    if (!state || !state.loaded) return;
    state.price = quote.quote;
    const bid = Number(quote.bid);
    const ask = Number(quote.ask);
    if (Number.isFinite(bid) && Number.isFinite(ask)) {
      state.bid = bid;
      state.ask = ask;
      state.spread = Math.max(ask - bid, 0);
      state.spreadHistory.push(state.spread);
      if (state.spreadHistory.length > 40) state.spreadHistory.shift();
    }
    this.#applyTickToSeries(state, quote.epoch, quote.quote);
    if (state.symbol.name === this.priorityName) this.#emit(state.symbol.name, "tick");
  }

  #tickDemoAndEvaluate() {
    const now = nowSec();
    for (const state of this.symbols.values()) {
      if (state.feedKind === "live" || state.feedKind === "chart" || state.feedKind === "unavailable" || !state.demoBook) continue;
      const book = advanceDemoBook(state.demoBook, state.symbol, now);
      state.demoBook = book;
      this.#applySeries(state, book);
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
    this.analysisCycles += 1;
    this.lastAnalysisAt = Date.now();
  }

  #evaluateState(state) {
    if (state.feedKind === "unavailable") {
      const feed = this.#feedInfo(state);
      state.signal = {
        status: "unavailable",
        reason: "Quote unavailable.",
        feed: feed.kind,
        feedLabel: feed.label,
        label: "price-rule event",
        price: null,
      };
      return;
    }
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
        h1: state.series.h1,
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
            this.#applySeries(state, forced);
            state.price = forced.price;
            state.bid = forced.bid;
            state.ask = forced.ask;
          }
          if (state.symbol.name === "Volatility 15 Index") {
            const stalled = stallFollowThrough(state.demoBook, evaluation, now);
            state.demoBook = stalled;
            this.#applySeries(state, stalled);
            state.price = stalled.price;
            state.bid = stalled.bid;
            state.ask = stalled.ask;
          }
          evaluation = evaluateSymbol({
            m1: state.series.m1,
            m5: state.series.m5,
            m15: state.series.m15,
            h1: state.series.h1,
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
      const previousTrap = state.analysis?.trap?.kind || null;
      const previousFollow = state.analysis?.followThrough?.state || null;
      const previousAgreement = state.analysis?.agreement?.state || null;
      const priorForTraps = state.prior;
      const analysis = analyzeSymbol({
        series: state.series,
        evaluation,
        prior: priorForTraps,
        price: state.price,
        nowSec: now,
      });
      const direction = evaluation.plan?.direction || null;
      const trap = (analysis.traps || []).find((flag) => trapAgainst(flag, direction)) || null;
      const alreadyTriggered = priorForTraps?.status === "triggered";
      if (!alreadyTriggered && trap && (evaluation.status === "watching" || evaluation.status === "triggered")) {
        evaluation = {
          ...evaluation,
          status: "skipped",
          reason: `${trap.reason} No entry is published.`,
          checklist: (evaluation.checklist || []).map((gate) => (
            gate.id === "publish" ? { ...gate, pass: false, label: "No entry is published." } : gate
          )),
        };
      }
      evaluation = {
        ...evaluation,
        checklist: [
          ...(evaluation.checklist || []),
          {
            id: "trap",
            pass: Boolean(direction) && !trap,
            label: trap ? trap.reason : direction ? "No fake-move flag points against this setup." : "No setup direction to compare with a fake-move flag.",
          },
        ],
      };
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
        state.prior = null;
      }
      state.analysis = analysis;

      const feed = this.#feedInfo(state);
      state.signal = publicSignal(evaluation, state.symbol, feed);
      state.signal.id = state.prior?.id || state.signal.id;
      state.signal.updatedAt = Date.now();
      state.signal.spreadValue = state.spread;
      state.signal.bid = state.bid;
      state.signal.ask = state.ask;
      state.signal.analysis = this.#publicAnalysis(analysis);
      state.signal.followThrough = analysis.followThrough;
      state.signal.trap = analysis.trap;
      if (analysis.followThrough.state === "weak" && evaluation.status === "triggered") {
        state.signal.statusNote = "weak follow-through";
      }

      const outcome = this.#recordSetup(state, evaluation, feed);
      this.records.remember({
        symbol: state.symbol.name,
        analysis,
        evaluation,
        outcome,
      });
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
        (previousStatus !== evaluation.status ||
          previousReason !== evaluation.reason ||
          previousTrap !== (analysis.trap?.kind || null) ||
          previousFollow !== (analysis.followThrough?.state || null) ||
          previousAgreement !== (analysis.agreement?.state || null))
      ) {
        this.#emit(state.symbol.name, "state");
      }
    }
  }

  #publicAnalysis(analysis) {
    if (!analysis) return null;
    return {
      engine: analysis.engine,
      model: null,
      trained: false,
      label: analysis.label,
      educational: analysis.educational,
      updatedAt: analysis.updatedAt,
      agreement: analysis.agreement,
      timeframes: analysis.timeframes,
      traps: analysis.traps,
      trap: analysis.trap,
      followThrough: analysis.followThrough,
      notes: analysis.notes,
      decision: analysis.decision,
      strategy: analysis.strategy,
      reasons: analysis.reasons,
    };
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
    if (state.feedKind === "unavailable") {
      return { kind: "unavailable", label: FEED_NOTES.unavailable, spread: null };
    }
    return { kind: "demo", label: FEED_NOTES.demo, spread: state.spread };
  }

  snapshot() {
    const rows = SYMBOLS.map((symbol) => {
      const state = this.symbols.get(symbol.name);
      const feed = this.#feedInfo(state);
      const analysis = state.analysis;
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
        quoteError: state.quoteError || null,
        checklist: state.signal?.checklist || [],
        direction: state.signal?.direction || null,
        entryType: state.signal?.entryType || null,
        bias: state.signal?.bias?.state || null,
        agreement: analysis?.agreement?.state || null,
        trap: analysis?.trap?.kind || null,
        followThrough: analysis?.followThrough?.state || null,
        strategy: analysis?.strategy || null,
        analysisUpdatedAt: analysis?.updatedAt || null,
        extraLoaded: state.extraLoaded,
      };
    });
    const liveCount = rows.filter((row) => row.feed === "live").length;
    const chartCount = rows.filter((row) => row.feed === "chart" && Number.isFinite(row.price)).length;
    const unavailableCount = rows.filter((row) => row.feed === "unavailable").length;
    const demoCount = rows.filter((row) => row.feed === "demo" || row.feed === "demo-fallback").length;
    return {
      generatedAt: Date.now(),
      timezone: "Africa/Nairobi",
      alertsOnly: true,
      orderPlacement: false,
      analysisEngine: ENGINE_LABEL,
      analysisNote: ENGINE_NOTE,
      analysisCycles: this.analysisCycles,
      lastAnalysisAt: this.lastAnalysisAt,
      kenyaNote:
        "Scope is Kenya. The 25 names are Deriv’s published global MT5 Volatility range. A Kenya MT5 login was not available, so account-level availability is unconfirmed.",
      feedSummary: {
        liveCount,
        chartCount,
        unavailableCount,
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
      records: this.records.snapshot(),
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
          strategy: evaluation.plan?.type === "B" || evaluation.bias?.state === "range" ? "type-b" : evaluation.plan?.type === "A" ? "type-a" : "structure",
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

    let closed = null;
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
      this.records.markOutcome(state.symbol.name, outcome);
      this.openSetups.delete(setupId);
      closed = outcome;
    }
    if (!closed && (evaluation.status === "invalidated" || evaluation.status === "expired")) {
      const candle = state.series.m1.at(-1);
      const plan = evaluation.plan || state.prior?.plan;
      if (evaluation.status === "expired") closed = "expiry";
      else if (plan) {
        closed = setupOutcome(
          { direction: plan.direction, stop: plan.stop, invalidation: plan.invalidation, target: plan.target },
          state.price,
          candle,
        ) || "invalidation";
      } else closed = "invalidation";
      this.records.markOutcome(state.symbol.name, closed);
    }
    return closed;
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
      analysis: this.#publicAnalysis(state.analysis),
      records: this.records.forSymbol(name).slice(0, 8),
      riskNotes: evaluation?.riskNotes || [],
      medianSpread: median(state.spreadHistory),
      seriesRevision: state.seriesRevision,
      loaded: state.loaded,
      extraLoaded: state.extraLoaded,
    };
  }

  tickUpdate(name) {
    const state = this.symbols.get(name);
    if (!state) return null;
    const last = {};
    for (const id of TIMEFRAME_IDS) last[id] = state.series[id]?.at(-1) || null;
    return {
      name,
      price: state.price,
      bid: state.bid,
      ask: state.ask,
      status: state.signal?.status || "scanning",
      reason: state.signal?.reason || "",
      analysis: this.#publicAnalysis(state.analysis),
      last,
      seriesRevision: state.seriesRevision,
      loaded: state.loaded,
    };
  }

  recordsView() {
    return {
      engine: ENGINE_LABEL,
      model: null,
      note: ENGINE_NOTE,
      ...this.records.snapshot(),
    };
  }
}
