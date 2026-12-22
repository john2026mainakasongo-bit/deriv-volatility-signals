import { openSocket, SOCKET_CONNECTING, SOCKET_OPEN } from "./socket.js";
import { LIVE_FEED_URL } from "./symbols.js";
import { granularityMap } from "./timeframes.js";

const GRANULARITY = granularityMap();

export class LiveFeed {
  constructor() {
    this.ws = null;
    this.reqId = 1;
    this.pending = new Map();
    this.connected = false;
    this.lastError = null;
    this.tickHandlers = new Set();
    this.reconnectTimer = null;
    this.subscribed = new Set();
    this.pingTimer = null;
    this.lastMessageAt = 0;
  }

  onTick(handler) {
    this.tickHandlers.add(handler);
  }

  connect() {
    if (this.ws && (this.ws.readyState === SOCKET_OPEN || this.ws.readyState === SOCKET_CONNECTING)) {
      return;
    }
    const ws = openSocket(LIVE_FEED_URL);
    this.ws = ws;
    ws.on("open", () => {
      this.connected = true;
      this.lastError = null;
      this.lastMessageAt = Date.now();
      this.#startPing();
      for (const code of this.subscribed) {
        this.request({ ticks: code, subscribe: 1 }).catch((error) => {
          this.lastError = error.message || String(error);
        });
      }
    });
    ws.on("message", (raw) => this.#onMessage(String(raw)));
    ws.on("close", () => {
      this.connected = false;
      this.#stopPing();
      this.#rejectAll("Live feed closed");
      this.#scheduleReconnect();
    });
    ws.on("error", (error) => {
      this.lastError = error.message || String(error);
      this.connected = false;
    });
  }

  #startPing() {
    this.#stopPing();
    this.pingTimer = setInterval(() => {
      if (!this.ws || this.ws.readyState !== SOCKET_OPEN) return;
      if (this.lastMessageAt && Date.now() - this.lastMessageAt > 45000) {
        this.ws.close();
        return;
      }
      this.ws.send(JSON.stringify({ ping: 1 }));
    }, 20000);
  }

  #stopPing() {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
  }

  #scheduleReconnect() {
    if (this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, 4000);
  }

  #rejectAll(message) {
    for (const [, pending] of this.pending) pending.reject(new Error(message));
    this.pending.clear();
  }

  #onMessage(raw) {
    this.lastMessageAt = Date.now();
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (msg.msg_type === "tick" && msg.tick) {
      for (const handler of this.tickHandlers) handler(msg.tick);
    }
    const id = msg.req_id;
    if (id && this.pending.has(id)) {
      const pending = this.pending.get(id);
      this.pending.delete(id);
      if (msg.error) pending.reject(new Error(msg.error.message || msg.error.code || "Deriv error"));
      else pending.resolve(msg);
    }
  }

  request(payload, timeoutMs = 12000) {
    this.connect();
    const reqId = this.reqId;
    this.reqId += 1;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(reqId);
        reject(new Error("Live feed request timed out"));
      }, timeoutMs);
      this.pending.set(reqId, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      const send = () => {
        if (!this.ws || this.ws.readyState !== SOCKET_OPEN) {
          setTimeout(send, 150);
          return;
        }
        this.ws.send(JSON.stringify({ ...payload, req_id: reqId }));
      };
      send();
    });
  }

  async candles(code, timeframe, count = 140) {
    const msg = await this.request({
      ticks_history: code,
      adjust_start_time: 1,
      count,
      end: "latest",
      style: "candles",
      granularity: GRANULARITY[timeframe],
    });
    return (msg.candles || []).map((candle) => ({
      time: candle.epoch,
      open: Number(candle.open),
      high: Number(candle.high),
      low: Number(candle.low),
      close: Number(candle.close),
    }));
  }

  async subscribe(code) {
    this.subscribed.add(code);
    await this.request({ ticks: code, subscribe: 1 });
  }
}
