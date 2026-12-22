import { openSocket, SOCKET_CONNECTING, SOCKET_OPEN } from "./socket.js";
import { resolutionMap } from "./timeframes.js";

const TV_URL = "wss://data.tradingview.com/socket.io/websocket";
const RESOLUTION = resolutionMap();

function wrap(message) {
  const payload = JSON.stringify(message);
  return `~m~${payload.length}~m~${payload}`;
}

function packets(raw) {
  const text = String(raw);
  const out = [];
  const marks = /~m~\d+~m~/g;
  const starts = [];
  let match;
  while ((match = marks.exec(text))) starts.push({ index: match.index, end: marks.lastIndex });
  for (let i = 0; i < starts.length; i += 1) {
    const body = text.slice(starts[i].end, starts[i + 1]?.index ?? text.length);
    if (body.startsWith("~h~")) out.push(body);
    else {
      try {
        out.push(JSON.parse(body));
      } catch {
        // Ignore a partial frame. The next message will carry a later quote.
      }
    }
  }
  return out;
}

function barsFrom(packet, seriesId) {
  const rows = packet?.p?.[1]?.[seriesId]?.s;
  if (!Array.isArray(rows)) return [];
  return rows.map((bar) => ({
    time: bar.v[0],
    open: Number(bar.v[1]),
    high: Number(bar.v[2]),
    low: Number(bar.v[3]),
    close: Number(bar.v[4]),
  })).filter((bar) => Number.isFinite(bar.time) && Number.isFinite(bar.close));
}

function inNode() {
  return typeof process !== "undefined" && process.versions?.node;
}

export class TradingViewFeed {
  constructor() {
    this.ws = null;
    this.connected = false;
    this.lastError = null;
    this.quoteHandlers = new Set();
    this.subscribed = new Set();
    this.quoted = new Set();
    this.pendingSeries = new Map();
    this.seriesSeq = 1;
    this.seriesChain = Promise.resolve();
    this.latestQuotes = new Map();
    this.reconnectTimer = null;
    this.chartSession = "cs_deriv_chart";
    this.quoteSession = "qs_deriv_chart";
    this.transport = inNode() ? "direct" : null;
    this.transportReady = null;
    this.httpPoll = null;
  }

  onQuote(handler) {
    this.quoteHandlers.add(handler);
  }

  #relayUrl() {
    const host = globalThis.location?.host;
    if (!host) return null;
    const proto = globalThis.location?.protocol === "https:" ? "wss:" : "ws:";
    return `${proto}//${host}/api/chart-feed`;
  }

  async #readChartJson(res) {
    const type = res.headers.get("content-type") || "";
    if (!type.includes("application/json")) {
      return { error: `Chart quote route returned ${res.status} without prices` };
    }
    try {
      return { body: await res.json() };
    } catch {
      return { error: "Chart quote route did not return prices" };
    }
  }

  async #probeHttp() {
    try {
      const res = await fetch("/api/chart/status", { cache: "no-store" });
      const parsed = await this.#readChartJson(res);
      if (res.ok && parsed.body?.chartQuotes) return true;
      this.lastError = parsed.error || parsed.body?.error || "Chart quote route did not answer";
    } catch (error) {
      this.lastError = error.message || "Chart quote route did not answer";
    }
    try {
      const res = await fetch("/api/chart/candles?symbol=VOLATILITY_5_INDEX&tf=m1&count=20", { cache: "no-store" });
      const parsed = await this.#readChartJson(res);
      if (res.ok && Array.isArray(parsed.body?.candles) && parsed.body.candles.length) return true;
      if (parsed.body?.error) this.lastError = parsed.body.error;
      else if (parsed.error) this.lastError = parsed.error;
      else if (!this.lastError) this.lastError = `Chart quote route returned ${res.status}`;
    } catch (error) {
      this.lastError = error.message || "Chart quote route did not answer";
    }
    return false;
  }

  async #detectTransport() {
    if (this.transport === "http" || inNode()) {
      if (inNode()) this.transport = "direct";
      return this.transport;
    }
    if (await this.#probeHttp()) {
      this.transport = "http";
      this.lastError = null;
      this.#startHttpPoll();
      return this.transport;
    }
    if (!this.lastError) this.lastError = "Chart quote route did not answer";
    this.transport = this.#relayUrl() ? "relay" : "direct";
    return this.transport;
  }

  connect() {
    this.#detectTransport().then((transport) => {
      if (transport === "http") {
        this.connected = true;
        this.lastError = null;
        this.#startHttpPoll();
        return;
      }
      this.#connectSocket(transport);
    }).catch((error) => {
      this.lastError = error.message || String(error);
      this.connected = false;
    });
  }

  #connectSocket(transport) {
    if (this.ws && (this.ws.readyState === SOCKET_OPEN || this.ws.readyState === SOCKET_CONNECTING)) return;
    const endpoint = transport === "direct" || inNode()
      ? { url: TV_URL, headers: { Origin: "https://www.tradingview.com" } }
      : { url: this.#relayUrl() };
    if (!endpoint.url) {
      this.lastError = "Chart quote feed did not connect";
      return;
    }
    const ws = openSocket(endpoint.url, endpoint.headers);
    this.ws = ws;
    ws.on("open", () => {
      this.connected = true;
      this.lastError = null;
      this.quoted.clear();
      this.#send("set_auth_token", ["unauthorized_user_token"]);
      this.#send("chart_create_session", [this.chartSession, ""]);
      this.#send("quote_create_session", [this.quoteSession]);
      this.#send("quote_set_fields", [this.quoteSession, "lp", "bid", "ask", "lp_time", "short_name"]);
      for (const symbol of this.subscribed) {
        this.quoted.add(symbol);
        this.#send("quote_add_symbols", [this.quoteSession, symbol]);
      }
    });
    ws.on("message", (raw) => this.#onMessage(raw));
    ws.on("close", () => {
      this.connected = false;
      this.#rejectSeries("Chart quote feed closed");
      this.#scheduleReconnect();
    });
    ws.on("error", (error) => {
      this.lastError = error.message || String(error);
      this.connected = false;
    });
  }

  #startHttpPoll() {
    if (this.httpPoll) return;
    const pull = async () => {
      if (!this.subscribed.size) return;
      try {
        const res = await fetch("/api/chart/quotes", { cache: "no-store" });
        if (!res.ok) return;
        const body = await res.json();
        for (const quote of body.quotes || []) {
          if (!quote?.symbol || !this.subscribed.has(quote.symbol)) continue;
          this.latestQuotes.set(quote.symbol, quote);
          if (!Number.isFinite(quote.quote)) continue;
          for (const handler of this.quoteHandlers) handler(quote);
        }
      } catch (error) {
        this.lastError = error.message || String(error);
      }
    };
    pull();
    this.httpPoll = setInterval(pull, 1000);
  }

  #send(method, params) {
    if (!this.ws || this.ws.readyState !== SOCKET_OPEN) return;
    this.ws.send(wrap({ m: method, p: params }));
  }

  #scheduleReconnect() {
    if (this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, 4000);
  }

  #rejectSeries(message) {
    for (const [, pending] of this.pendingSeries) pending.reject(new Error(message));
    this.pendingSeries.clear();
  }

  #onMessage(raw) {
    for (const packet of packets(raw)) {
      if (typeof packet === "string" && packet.startsWith("~h~")) {
        if (this.ws?.readyState === SOCKET_OPEN) this.ws.send(`~m~${packet.length}~m~${packet}`);
        continue;
      }
      if (packet?.m === "qsd") {
        const row = packet.p?.[1];
        const values = row?.v || {};
        if (row?.s === "error" || !row?.n) continue;
        const previous = this.latestQuotes.get(row.n) || {};
        const quote = {
          symbol: row.n,
          quote: Number.isFinite(Number(values.lp))
            ? Number(values.lp)
            : Number.isFinite(Number(values.bid))
              ? Number(values.bid)
              : previous.quote,
          bid: Number.isFinite(Number(values.bid)) ? Number(values.bid) : previous.bid,
          ask: Number.isFinite(Number(values.ask)) ? Number(values.ask) : previous.ask,
          epoch: Number(values.lp_time) || previous.epoch || Math.floor(Date.now() / 1000),
        };
        this.latestQuotes.set(row.n, quote);
        if (!Number.isFinite(quote.quote)) continue;
        for (const handler of this.quoteHandlers) handler(quote);
      }
      if (packet?.m === "timescale_update" || packet?.m === "du") {
        for (const [id, pending] of this.pendingSeries) {
          const bars = barsFrom(packet, id);
          if (!bars.length) continue;
          this.pendingSeries.delete(id);
          pending.resolve(bars);
        }
      }
      if (packet?.m === "symbol_error" || packet?.m === "series_error" || packet?.m === "critical_error") {
        const message = JSON.stringify(packet.p || packet).slice(0, 180);
        this.lastError = message;
        if (/already in session/i.test(message)) continue;
        this.#rejectSeries(message);
      }
    }
  }

  async #ready() {
    const transport = await this.#detectTransport();
    this.connect();
    if (transport === "http") {
      this.connected = true;
      return;
    }
    const started = Date.now();
    while (!this.ws || this.ws.readyState !== SOCKET_OPEN) {
      if (this.ws && this.ws.readyState !== SOCKET_CONNECTING && this.ws.readyState !== SOCKET_OPEN) {
        throw new Error(this.lastError || "Chart quote feed did not connect");
      }
      if (Date.now() - started > 12000) throw new Error("Chart quote feed did not connect");
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  candles(tvSymbol, timeframe, count = 140) {
    const run = this.seriesChain.then(() => this.#candlesNow(tvSymbol, timeframe, count));
    this.seriesChain = run.catch(() => {});
    return run;
  }

  async #httpCandles(tvSymbol, timeframe, count) {
    const query = new URLSearchParams({ symbol: tvSymbol, tf: timeframe, count: String(count) });
    const res = await fetch(`/api/chart/candles?${query}`, { cache: "no-store" });
    const parsed = await this.#readChartJson(res);
    const body = parsed.body || {};
    if (!res.ok || !Array.isArray(body.candles) || !body.candles.length) {
      throw new Error(body.error || parsed.error || `Chart quote route returned ${res.status}`);
    }
    return body.candles;
  }

  async #candlesNow(tvSymbol, timeframe, count) {
    const transport = await this.#detectTransport();
    if (transport === "http") return this.#httpCandles(tvSymbol, timeframe, count);
    await this.#ready();
    const id = `s${this.seriesSeq}`;
    this.seriesSeq += 1;
    const symbolId = `sym_${id}`;
    const bars = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingSeries.delete(id);
        reject(new Error("Chart candle request timed out"));
      }, 15000);
      this.pendingSeries.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      const resolution = RESOLUTION[timeframe];
      if (!resolution) {
        clearTimeout(timer);
        this.pendingSeries.delete(id);
        reject(new Error(`No TradingView resolution for ${timeframe}`));
        return;
      }
      this.#send("resolve_symbol", [this.chartSession, symbolId, `DERIV:${tvSymbol}`]);
      this.#send("create_series", [this.chartSession, id, id, symbolId, resolution, count]);
    }).finally(() => {
      this.#send("remove_series", [this.chartSession, id]);
    });
    return bars;
  }

  async subscribe(tvSymbol) {
    const symbol = `DERIV:${tvSymbol}`;
    this.subscribed.add(symbol);
    const transport = await this.#detectTransport();
    if (transport === "http") {
      this.#startHttpPoll();
      return;
    }
    await this.#ready();
    if (this.quoted.has(symbol)) return;
    this.quoted.add(symbol);
    this.#send("quote_add_symbols", [this.quoteSession, symbol]);
  }
}
