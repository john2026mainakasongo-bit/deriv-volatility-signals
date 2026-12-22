import test from "node:test";
import assert from "node:assert/strict";
import { setupOutcome } from "../public/engine/outcomes.js";

test("a long setup records the first finished level", () => {
  const record = { direction: "long", stop: 90, invalidation: 95, target: 120 };
  assert.equal(setupOutcome(record, 94, { high: 96, low: 93 }), "invalidation");
  assert.equal(setupOutcome(record, 89, { high: 94, low: 89 }), "stop");
  assert.equal(setupOutcome(record, 121, { high: 121, low: 110 }), "target");
  assert.equal(setupOutcome(record, 100, { high: 102, low: 98 }), null);
});

test("a short setup records the first finished level", () => {
  const record = { direction: "short", stop: 110, invalidation: 105, target: 80 };
  assert.equal(setupOutcome(record, 106, { high: 107, low: 104 }), "invalidation");
  assert.equal(setupOutcome(record, 111, { high: 111, low: 106 }), "stop");
  assert.equal(setupOutcome(record, 79, { high: 90, low: 79 }), "target");
});
