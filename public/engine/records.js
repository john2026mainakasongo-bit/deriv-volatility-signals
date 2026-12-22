const nodeFs = typeof process !== "undefined" && process.versions?.node ? await import("node:fs") : null;
const nodePath = nodeFs ? await import("node:path") : null;
const nodeUrl = nodeFs ? await import("node:url") : null;

const DEFAULT_DATA_DIR = nodePath
  ? nodePath.join(nodePath.dirname(nodeUrl.fileURLToPath(import.meta.url)), "..", "..", "data")
  : "";
const MAX_PER_KEY = 40;
const OPEN_DECISIONS = new Set(["watching", "triggered"]);
const CLOSED_DECISIONS = new Set(["invalidated", "expired"]);

function carriedOutcome(list, record) {
  const last = list.at(-1);
  if (!last || last.strategy !== record.strategy) return null;
  if (last.outcome && last.decision === record.decision) return last.outcome;
  if (!CLOSED_DECISIONS.has(record.decision)) return null;
  if (last.outcome && (OPEN_DECISIONS.has(last.decision) || CLOSED_DECISIONS.has(last.decision))) return last.outcome;
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const row = list[i];
    if (row.strategy !== record.strategy) continue;
    if (row.outcome && OPEN_DECISIONS.has(row.decision)) return row.outcome;
    if (OPEN_DECISIONS.has(row.decision)) break;
  }
  return record.decision === "expired" ? "expiry" : "invalidation";
}

function fillMissingOutcomes(list, symbol = null) {
  let changed = false;
  for (let i = 0; i < list.length; i += 1) {
    const row = list[i];
    if (symbol && row.symbol !== symbol) continue;
    if (row.outcome || !CLOSED_DECISIONS.has(row.decision)) continue;
    let outcome = null;
    for (let j = i - 1; j >= 0; j -= 1) {
      const prev = list[j];
      if (symbol && prev.symbol !== symbol) continue;
      if (prev.strategy !== row.strategy) continue;
      if (prev.outcome && (OPEN_DECISIONS.has(prev.decision) || CLOSED_DECISIONS.has(prev.decision))) {
        outcome = prev.outcome;
        break;
      }
      if (OPEN_DECISIONS.has(prev.decision) || CLOSED_DECISIONS.has(prev.decision)) break;
    }
    if (!outcome) outcome = row.decision === "expired" ? "expiry" : "invalidation";
    list[i] = { ...row, outcome };
    changed = true;
    for (let j = i - 1; j >= 0; j -= 1) {
      const prev = list[j];
      if (symbol && prev.symbol !== symbol) continue;
      if (prev.strategy !== row.strategy) continue;
      if (!OPEN_DECISIONS.has(prev.decision)) break;
      if (!prev.outcome) {
        list[j] = { ...prev, outcome };
        changed = true;
      }
    }
  }
  return changed;
}

function emptyBook() {
  return { symbols: {}, strategies: { "type-a": [], "type-b": [], structure: [] } };
}

export class RecordBook {
  constructor({ persist = true, dataDir = DEFAULT_DATA_DIR } = {}) {
    this.book = emptyBook();
    this.dirty = false;
    const canPersist = Boolean(persist && nodeFs && nodePath && dataDir);
    this.persistEnabled = canPersist;
    this.dataDir = dataDir;
    this.dataFile = canPersist ? nodePath.join(dataDir, "analysis-records.json") : "";
    if (canPersist) this.load();
  }

  load() {
    if (!nodeFs || !this.dataFile) return;
    try {
      if (!nodeFs.existsSync(this.dataFile)) return;
      const parsed = JSON.parse(nodeFs.readFileSync(this.dataFile, "utf8"));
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
    this.#repairOutcomes();
  }

  persist() {
    if (!this.dirty || !this.persistEnabled || !nodeFs) return;
    try {
      nodeFs.mkdirSync(this.dataDir, { recursive: true });
      nodeFs.writeFileSync(this.dataFile, JSON.stringify(this.book));
      this.dirty = false;
    } catch {
      // Published hosts can mount the app folder read-only. Keep the in-memory
      // book and leave the desk running if the save cannot be written.
      this.persistEnabled = false;
    }
  }

  #push(list, record) {
    const last = list.at(-1);
    if (
      last &&
      last.symbol === record.symbol &&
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
      outcome: outcome || null,
    };
    if (!record.outcome) record.outcome = carriedOutcome(this.book.symbols[symbol] || [], record);
    if (!this.book.symbols[symbol]) this.book.symbols[symbol] = [];
    this.#push(this.book.symbols[symbol], record);
    const strategy = analysis.strategy || "structure";
    if (!this.book.strategies[strategy]) this.book.strategies[strategy] = [];
    this.#push(this.book.strategies[strategy], { ...record });
    this.#fillSymbol(symbol);
    this.dirty = true;
  }

  markOutcome(symbol, outcome) {
    if (!outcome) return;
    const list = this.book.symbols[symbol] || [];
    for (let i = list.length - 1; i >= 0; i -= 1) {
      if (!OPEN_DECISIONS.has(list[i].decision) && !CLOSED_DECISIONS.has(list[i].decision)) continue;
      if (!list[i].outcome) {
        list[i] = { ...list[i], outcome, updatedAt: Date.now() };
        this.dirty = true;
      }
      break;
    }
    for (const strategy of Object.keys(this.book.strategies)) {
      const rows = this.book.strategies[strategy];
      for (let i = rows.length - 1; i >= 0; i -= 1) {
        if (rows[i].symbol !== symbol) continue;
        if (!OPEN_DECISIONS.has(rows[i].decision) && !CLOSED_DECISIONS.has(rows[i].decision)) continue;
        if (!rows[i].outcome) {
          rows[i] = { ...rows[i], outcome, updatedAt: Date.now() };
          this.dirty = true;
        }
        break;
      }
    }
    this.#fillSymbol(symbol);
  }

  #repairOutcomes() {
    for (const symbol of Object.keys(this.book.symbols)) this.#fillSymbol(symbol);
  }

  #fillSymbol(symbol) {
    const list = this.book.symbols[symbol];
    if (list && fillMissingOutcomes(list)) this.dirty = true;
    for (const strategy of Object.keys(this.book.strategies)) {
      if (fillMissingOutcomes(this.book.strategies[strategy], symbol)) this.dirty = true;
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
