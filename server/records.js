import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, "..", "data");
const DATA_FILE = path.join(DATA_DIR, "analysis-records.json");
const MAX_PER_KEY = 40;

function emptyBook() {
  return { symbols: {}, strategies: { "type-a": [], "type-b": [], structure: [] } };
}

export class RecordBook {
  constructor({ persist = true } = {}) {
    this.book = emptyBook();
    this.dirty = false;
    this.persistEnabled = persist;
    if (persist) this.load();
  }

  load() {
    try {
      if (!fs.existsSync(DATA_FILE)) return;
      const parsed = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
      this.book = {
        symbols: parsed.symbols || {},
        strategies: {
          "type-a": parsed.strategies?.["type-a"] || [],
          "type-b": parsed.strategies?.["type-b"] || [],
          structure: parsed.strategies?.structure || [],
        },
      };
    } catch {
      this.book = emptyBook();
    }
  }

  persist() {
    if (!this.dirty || !this.persistEnabled) return;
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(DATA_FILE, JSON.stringify(this.book));
    this.dirty = false;
  }

  #push(list, record) {
    const last = list.at(-1);
    if (
      last &&
      last.decision === record.decision &&
      last.strategy === record.strategy &&
      last.trap === record.trap &&
      last.followThrough === record.followThrough &&
      last.outcome === record.outcome &&
      last.agreement === record.agreement
    ) {
      list[list.length - 1] = { ...last, ...record, firstSeenAt: last.firstSeenAt || last.updatedAt };
      return;
    }
    list.push(record);
    if (list.length > MAX_PER_KEY) list.splice(0, list.length - MAX_PER_KEY);
  }

  remember({ symbol, analysis, evaluation, outcome = null }) {
    const record = {
      symbol,
      strategy: analysis.strategy,
      updatedAt: analysis.updatedAt,
      firstSeenAt: analysis.updatedAt,
      decision: evaluation?.status || analysis.decision,
      reasons: analysis.reasons.slice(0, 8),
      agreement: analysis.agreement.state,
      trap: analysis.trap?.kind || null,
      followThrough: analysis.followThrough.state,
      snapshot: {
        engine: analysis.engine,
        price: analysis.price,
        timeframes: analysis.timeframes.map((item) => ({ id: item.id, state: item.state })),
        agreement: analysis.agreement,
        traps: analysis.traps,
        followThrough: analysis.followThrough,
        notes: analysis.notes,
      },
      outcome,
    };
    if (!this.book.symbols[symbol]) this.book.symbols[symbol] = [];
    this.#push(this.book.symbols[symbol], record);
    const strategy = analysis.strategy || "structure";
    if (!this.book.strategies[strategy]) this.book.strategies[strategy] = [];
    this.#push(this.book.strategies[strategy], record);
    this.dirty = true;
  }

  markOutcome(symbol, outcome) {
    const list = this.book.symbols[symbol] || [];
    for (let i = list.length - 1; i >= 0; i -= 1) {
      if (!list[i].outcome && (list[i].decision === "watching" || list[i].decision === "triggered")) {
        list[i] = { ...list[i], outcome, updatedAt: Date.now() };
        this.dirty = true;
        break;
      }
    }
    for (const strategy of Object.keys(this.book.strategies)) {
      const rows = this.book.strategies[strategy];
      for (let i = rows.length - 1; i >= 0; i -= 1) {
        if (rows[i].symbol === symbol && !rows[i].outcome && (rows[i].decision === "watching" || rows[i].decision === "triggered")) {
          rows[i] = { ...rows[i], outcome, updatedAt: Date.now() };
          this.dirty = true;
          break;
        }
      }
    }
  }

  forSymbol(symbol) {
    return (this.book.symbols[symbol] || []).slice().reverse();
  }

  snapshot() {
    return {
      symbols: Object.fromEntries(
        Object.entries(this.book.symbols).map(([name, rows]) => [name, rows.slice(-8).reverse()]),
      ),
      strategies: Object.fromEntries(
        Object.entries(this.book.strategies).map(([name, rows]) => [name, rows.slice(-12).reverse()]),
      ),
    };
  }
}
