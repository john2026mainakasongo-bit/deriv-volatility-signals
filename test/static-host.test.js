import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { RecordBook } from "../public/engine/records.js";
import { SignalStore } from "../public/engine/store.js";

test("browser desk modules do not import Node built-ins or the ws package at the top level", () => {
  const files = [
    "public/desk-runtime.js",
    "public/app.js",
    "public/trade.js",
    "public/engine/store.js",
    "public/engine/live.js",
    "public/engine/tradingview.js",
    "public/engine/records.js",
    "public/engine/socket.js",
    "public/engine/symbols.js",
  ];
  for (const file of files) {
    const source = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
    assert.equal(/^\s*import\s+.*from\s+["'](?:node:|ws["'])/m.test(source), false, file);
  }
});

test("in-page store lists all 25 symbols without writing records", () => {
  const store = new SignalStore({ persist: false });
  const snapshot = store.snapshot();
  assert.equal(snapshot.symbols.length, 25);
  assert.equal(snapshot.alertsOnly, true);
  assert.equal(snapshot.orderPlacement, false);
  assert.equal(store.records.persistEnabled, false);
  const book = new RecordBook({ persist: false });
  assert.equal(book.persistEnabled, false);
});
