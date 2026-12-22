import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { RecordBook } from "../public/engine/records.js";

function sampleAnalysis() {
  return {
    strategy: "type-a",
    updatedAt: Date.now(),
    decision: "watching",
    reasons: ["Price entered the location zone."],
    agreement: { state: "agree" },
    trap: { kind: null },
    followThrough: { state: "none" },
    engine: "deterministic rules engine",
    price: 100,
    timeframes: [{ id: "m15", state: "up" }],
    traps: [],
    notes: [],
  };
}

test("persist keeps records in memory when the data folder cannot be written", () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "records-ro-"));
  const book = new RecordBook({ persist: true, dataDir });
  book.remember({
    symbol: "Volatility 75 Index",
    analysis: sampleAnalysis(),
    evaluation: { status: "watching" },
  });
  fs.chmodSync(dataDir, 0o555);
  try {
    assert.doesNotThrow(() => book.persist());
    assert.equal(book.persistEnabled, false);
    assert.equal(book.forSymbol("Volatility 75 Index").length, 1);
    assert.doesNotThrow(() => book.persist());
  } finally {
    fs.chmodSync(dataDir, 0o755);
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
