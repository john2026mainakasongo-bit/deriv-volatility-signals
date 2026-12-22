import { closedCandles, median } from "./candles.js";

export const PARAMS = {
  swingWing: 2,
  atrPeriod: 14,
  rangeAtrMult: 0.25,
  zoneAtrMult: 0.3,
  extendAtrMult: 1.0,
  stopAtrMult: 0.1,
  spreadMedianMult: 2,
  expirySetupCandles: 6,
};

export const RISK_NOTES = [
  "Educational price-rule event, not advice, and not a prediction.",
  "Leveraged CFD: loss can exceed the planned stop if price jumps or the stop fills at the next available price.",
  "Spread means a new position starts negative.",
  "Derived Index entries fill on the next tick. A signal price is not a fill.",
  "Stop-out can close positions if margin level falls through Deriv’s threshold.",
  "Symbol conditions differ by account, entity, and country. Kenya MT5 availability is unconfirmed.",
  "Demo first if you are evaluating these rules.",
  "No win rate, profit projection, or probability label is attached to this event.",
];

export function atr(candles, period = PARAMS.atrPeriod) {
  if (!candles || candles.length < period + 1) return null;
  const ranges = [];
  for (let i = 1; i < candles.length; i += 1) {
    const candle = candles[i];
    const prev = candles[i - 1];
    ranges.push(
      Math.max(
        candle.high - candle.low,
        Math.abs(candle.high - prev.close),
        Math.abs(candle.low - prev.close),
      ),
    );
  }
  const window = ranges.slice(-period);
  return window.reduce((sum, value) => sum + value, 0) / period;
}

export function findSwings(candles, wing = PARAMS.swingWing) {
  const highs = [];
  const lows = [];
  if (!candles || candles.length < wing * 2 + 1) return { highs, lows };
  for (let i = wing; i < candles.length - wing; i += 1) {
    let isHigh = true;
    let isLow = true;
    for (let k = 1; k <= wing; k += 1) {
      if (!(candles[i].high > candles[i - k].high && candles[i].high > candles[i + k].high)) {
        isHigh = false;
      }
      if (!(candles[i].low < candles[i - k].low && candles[i].low < candles[i + k].low)) {
        isLow = false;
      }
    }
    if (isHigh) highs.push({ index: i, time: candles[i].time, price: candles[i].high });
    if (isLow) lows.push({ index: i, time: candles[i].time, price: candles[i].low });
  }
  return { highs, lows };
}

export function classifyBias(candles) {
  const swings = findSwings(candles);
  const value = atr(candles);
  const base = {
    swings,
    atr: value,
    lastHigh: swings.highs.at(-1) || null,
    prevHigh: swings.highs.at(-2) || null,
    lastLow: swings.lows.at(-1) || null,
    prevLow: swings.lows.at(-2) || null,
  };
  if (!value || swings.highs.length < 2 || swings.lows.length < 2) {
    return {
      ...base,
      state: "unclear",
      reason: "Not enough confirmed swing highs and swing lows on closed M15 candles.",
    };
  }
  const highGap = Math.abs(base.lastHigh.price - base.prevHigh.price);
  const lowGap = Math.abs(base.lastLow.price - base.prevLow.price);
  if (highGap <= PARAMS.rangeAtrMult * value && lowGap <= PARAMS.rangeAtrMult * value) {
    return { ...base, state: "range", reason: "Last two swing highs and swing lows sit inside the range tolerance." };
  }
  if (base.lastHigh.price > base.prevHigh.price && base.lastLow.price > base.prevLow.price) {
    return { ...base, state: "up", reason: "Latest confirmed swing high and swing low are both higher." };
  }
  if (base.lastHigh.price < base.prevHigh.price && base.lastLow.price < base.prevLow.price) {
    return { ...base, state: "down", reason: "Latest confirmed swing high and swing low are both lower." };
  }
  return {
    ...base,
    state: "unclear",
    reason: "M15 swing structure is neither a directional bias nor a range.",
  };
}

function candleRange(candle) {
  return Math.max(candle.high - candle.low, Number.EPSILON);
}

function upperHalf(candle) {
  return candle.close >= candle.low + candleRange(candle) / 2;
}

function lowerHalf(candle) {
  return candle.close <= candle.high - candleRange(candle) / 2;
}

function inZone(price, level, zone) {
  return price >= level - zone && price <= level + zone;
}

function stopBuffer(spread, triggerAtr) {
  const spreadPart = Number.isFinite(spread) ? spread : 0;
  const atrPart = Number.isFinite(triggerAtr) ? PARAMS.stopAtrMult * triggerAtr : 0;
  return Math.max(spreadPart, atrPart);
}

function spreadCheck(spread, spreadHistory) {
  if (!Number.isFinite(spread)) {
    return { pass: false, reason: "Current spread is not available.", median: null };
  }
  const med = median(spreadHistory || []);
  if (med == null || spreadHistory.length < 5) {
    return { pass: false, reason: "Spread median needs more samples before a cost check can pass.", median: med };
  }
  if (spread > PARAMS.spreadMedianMult * med) {
    return {
      pass: false,
      reason: `Spread ${spread} is more than ${PARAMS.spreadMedianMult}× the recent median ${med}.`,
      median: med,
    };
  }
  return { pass: true, reason: "Spread is inside the allowed multiple of the recent median.", median: med };
}

function pullbackSlice(setup, direction) {
  const swings = findSwings(setup);
  if (direction === "long") {
    const impulse = swings.highs.at(-1);
    if (!impulse) return null;
    return { impulse, candles: setup.slice(impulse.index + 1), swings };
  }
  const impulse = swings.lows.at(-1);
  if (!impulse) return null;
  return { impulse, candles: setup.slice(impulse.index + 1), swings };
}

function extremeCandle(candles, direction) {
  if (!candles.length) return null;
  return candles.reduce((best, candle) => {
    if (direction === "long") return candle.low < best.low ? candle : best;
    return candle.high > best.high ? candle : best;
  });
}

function planTypeA({ direction, setup, trigger, bias, price, spread }) {
  const setupAtr = atr(setup);
  const triggerAtr = atr(trigger);
  const pulled = pullbackSlice(setup, direction);
  if (!setupAtr || !triggerAtr || !pulled || !pulled.candles.length) {
    return { ready: false, scanning: true, reason: "Setup pullback is not yet readable on closed M5 candles." };
  }
  const triggerPullback = trigger.filter((candle) => candle.time >= pulled.impulse.time);
  const marked =
    direction === "long" ? pulled.swings.lows.at(-1) : pulled.swings.highs.at(-1);
  if (!marked) {
    return { ready: false, scanning: true, reason: "No confirmed setup swing to mark as the pullback level." };
  }
  const extreme = extremeCandle(pulled.candles, direction);
  const triggerExtreme = extremeCandle(triggerPullback.length ? triggerPullback : trigger, direction) || extreme;
  const closedThrough =
    direction === "long"
      ? pulled.candles.some((candle) => candle.close < marked.price)
      : pulled.candles.some((candle) => candle.close > marked.price);
  if (closedThrough) {
    return {
      ready: false,
      scanning: false,
      skip: true,
      reason: "Setup closed through the swing that would define the pullback.",
    };
  }

  const level = marked.price;
  const zone = PARAMS.zoneAtrMult * setupAtr;
  const extend = PARAMS.extendAtrMult * setupAtr;
  const beyond =
    direction === "long" ? price > level + extend : price < level - extend;
  if (beyond) {
    return {
      ready: false,
      scanning: false,
      skip: true,
      reason: "Price is extended more than 1.0 × ATR(14) beyond the marked level on M5.",
    };
  }

  const buffer = stopBuffer(spread, triggerAtr);
  const invalidation = direction === "long" ? Math.min(marked.price, extreme.low) : Math.max(marked.price, extreme.high);
  const stop = direction === "long"
    ? Math.min(extreme.low, invalidation) - buffer
    : Math.max(extreme.high, invalidation) + buffer;
  const target =
    direction === "long"
      ? (bias.lastHigh?.price ?? pulled.impulse.price)
      : (bias.lastLow?.price ?? pulled.impulse.price);
  const entry = price;
  const targetDistance = Math.abs(target - entry);
  const zoneHit = inZone(price, level, zone) || pulled.candles.some((candle) => inZone(candle.close, level, zone) || (direction === "long" ? candle.low <= level + zone : candle.high >= level - zone));

  const lastTrigger = trigger.at(-1);
  const triggerOk =
    lastTrigger &&
    inZone(lastTrigger.close, level, zone) &&
    (direction === "long"
      ?     lastTrigger.close > lastTrigger.open && lastTrigger.close > triggerExtreme.high
      : lastTrigger.close < lastTrigger.open && lastTrigger.close < triggerExtreme.low);

  return {
    ready: true,
    type: "A",
    typeLabel: "Type A pullback continuation",
    direction,
    level,
    zoneLow: level - zone,
    zoneHigh: level + zone,
    invalidation,
    stop,
    target,
    buffer,
    setupAtr,
    triggerAtr,
    entryArea: { low: level - zone, high: level + zone },
    pullbackExtreme: direction === "long" ? extreme.low : extreme.high,
    triggerRule:
      direction === "long"
        ? "A closed M1 candle closes up, above the high of the pullback’s lowest M1 candle, inside the location zone."
        : "A closed M1 candle closes down, below the low of the pullback’s highest M1 candle, inside the location zone.",
    inZone: zoneHit && inZone(price, level, zone),
    triggerOk: Boolean(triggerOk),
    triggerCandle: triggerOk ? lastTrigger : null,
    targetDistance,
    costDistanceOk: !Number.isFinite(spread) || targetDistance > spread + buffer,
    swings: pulled.swings,
  };
}

function rangeEdges(bias, setup) {
  const setupSwings = findSwings(setup);
  const highSource = bias.state === "range" ? bias : { lastHigh: setupSwings.highs.at(-1), prevHigh: setupSwings.highs.at(-2), lastLow: setupSwings.lows.at(-1), prevLow: setupSwings.lows.at(-2) };
  if (!highSource.lastHigh || !highSource.prevHigh || !highSource.lastLow || !highSource.prevLow) return null;
  return {
    high: Math.max(highSource.lastHigh.price, highSource.prevHigh.price),
    low: Math.min(highSource.lastLow.price, highSource.prevLow.price),
    setupSwings,
  };
}

function planTypeB({ setup, trigger, bias, price, spread }) {
  const setupAtr = atr(setup);
  const triggerAtr = atr(trigger);
  const edges = rangeEdges(bias, setup);
  if (!setupAtr || !triggerAtr || !edges) {
    return { ready: false, scanning: true, reason: "Range edges are not confirmed on closed candles." };
  }
  const lastBias = bias;
  const zone = PARAMS.zoneAtrMult * setupAtr;
  const mid = (edges.high + edges.low) / 2;
  const nearSupport = price <= edges.low + zone;
  const nearResistance = price >= edges.high - zone;
  if (!nearSupport && !nearResistance) {
    return {
      ready: false,
      scanning: true,
      reason: "Price is in the middle of the range, away from a marked edge.",
      range: edges,
    };
  }

  const direction = nearSupport && !nearResistance ? "long" : nearResistance && !nearSupport ? "short" : price <= mid ? "long" : "short";
  const level = direction === "long" ? edges.low : edges.high;
  const lastBiasClose = null;
  void lastBiasClose;
  void lastBias;

  const biasClosedThrough =
    direction === "long"
      ? bias.lastClose != null && bias.lastClose < edges.low
      : bias.lastClose != null && bias.lastClose > edges.high;
  if (biasClosedThrough) {
    return {
      ready: false,
      scanning: false,
      skip: true,
      reason: "Bias timeframe has already closed through the range edge.",
      range: edges,
    };
  }

  const lastTrigger = trigger.at(-1);
  const rejected =
    lastTrigger &&
    (direction === "long"
      ? lastTrigger.low <= edges.low && lastTrigger.close > edges.low && upperHalf(lastTrigger)
      : lastTrigger.high >= edges.high && lastTrigger.close < edges.high && lowerHalf(lastTrigger));

  const buffer = stopBuffer(spread, triggerAtr);
  const wick = lastTrigger ? (direction === "long" ? lastTrigger.low : lastTrigger.high) : direction === "long" ? edges.low : edges.high;
  const invalidation = level;
  const stop = direction === "long" ? Math.min(wick, edges.low) - buffer : Math.max(wick, edges.high) + buffer;
  const target = direction === "long" ? edges.high : edges.low;
  const targetDistance = Math.abs(target - price);

  return {
    ready: true,
    type: "B",
    typeLabel: "Type B range rejection",
    direction,
    level,
    zoneLow: level - zone,
    zoneHigh: level + zone,
    invalidation,
    stop,
    target,
    buffer,
    setupAtr,
    triggerAtr,
    entryArea: { low: level - zone, high: level + zone },
    range: edges,
    triggerRule:
      direction === "long"
        ? "A closed M1 candle trades at or through support and closes back above it, with the close in the upper half of that candle."
        : "A closed M1 candle trades at or through resistance and closes back below it, with the close in the lower half of that candle.",
    inZone: inZone(price, level, zone) || nearSupport || nearResistance,
    triggerOk: Boolean(rejected),
    triggerCandle: rejected ? lastTrigger : null,
    targetDistance,
    costDistanceOk: !Number.isFinite(spread) || targetDistance > spread + buffer,
    swings: edges.setupSwings,
  };
}

function setupClosedBeyond(setup, plan) {
  const last = setup.at(-1);
  if (!last || !plan) return false;
  return plan.direction === "long" ? last.close < plan.invalidation : last.close > plan.invalidation;
}

function stopHit(price, plan) {
  if (!plan || !Number.isFinite(price)) return false;
  return plan.direction === "long" ? price <= plan.stop : price >= plan.stop;
}

function priceThroughInvalidation(price, plan) {
  if (!plan || !Number.isFinite(price) || !Number.isFinite(plan.invalidation)) return false;
  return plan.direction === "long" ? price < plan.invalidation : price > plan.invalidation;
}

export function triggerCandleLeftLevel(plan) {
  const candle = plan?.triggerCandle;
  if (!candle || !Number.isFinite(plan.invalidation) || !Number.isFinite(plan.stop)) return false;
  if (plan.direction === "long") return candle.low < plan.invalidation || candle.low <= plan.stop;
  if (plan.direction === "short") return candle.high > plan.invalidation || candle.high >= plan.stop;
  return false;
}

export function orderPlanLevels(plan) {
  if (!plan || !Number.isFinite(plan.stop) || !Number.isFinite(plan.invalidation)) return plan;
  const buffer = Number.isFinite(plan.buffer) && plan.buffer > 0 ? plan.buffer : 0;
  if (plan.direction === "long" && plan.stop >= plan.invalidation) {
    plan.stop = plan.invalidation - (buffer || Math.abs(plan.invalidation) * 0.0001 || 0.01);
  } else if (plan.direction === "short" && plan.stop <= plan.invalidation) {
    plan.stop = plan.invalidation + (buffer || Math.abs(plan.invalidation) * 0.0001 || 0.01);
  }
  return plan;
}

export function clipEntryZone(plan) {
  if (!plan || !Number.isFinite(plan.zoneLow) || !Number.isFinite(plan.zoneHigh)) return plan;
  if (plan.direction === "long") {
    const floor = Math.max(
      Number.isFinite(plan.invalidation) ? plan.invalidation : Number.NEGATIVE_INFINITY,
      Number.isFinite(plan.stop) ? plan.stop : Number.NEGATIVE_INFINITY,
    );
    plan.zoneLow = Math.max(plan.zoneLow, floor);
  } else if (plan.direction === "short") {
    const ceiling = Math.min(
      Number.isFinite(plan.invalidation) ? plan.invalidation : Number.POSITIVE_INFINITY,
      Number.isFinite(plan.stop) ? plan.stop : Number.POSITIVE_INFINITY,
    );
    plan.zoneHigh = Math.min(plan.zoneHigh, ceiling);
  }
  if (plan.entryArea) plan.entryArea = { low: plan.zoneLow, high: plan.zoneHigh };
  return plan;
}

function heldTrigger(held, plan, price, spread, cost) {
  if (!plan?.ready || !plan.triggerOk || !plan.triggerCandle) return null;
  if (plan.direction !== held.direction || plan.type !== held.type) return null;
  if (!cost?.pass) return null;
  if (!Number.isFinite(held.zoneLow) || !Number.isFinite(held.zoneHigh)) return null;
  if (price < held.zoneLow || price > held.zoneHigh) return null;
  const close = plan.triggerCandle.close;
  if (!Number.isFinite(close) || close < held.zoneLow || close > held.zoneHigh) return null;
  const next = { ...held, triggerCandle: plan.triggerCandle, triggerOk: true };
  if (triggerCandleLeftLevel(next)) return null;
  if (!Number.isFinite(held.stop) || !Number.isFinite(held.invalidation) || !Number.isFinite(held.target)) return null;
  const distance = Math.abs(held.target - close);
  const buffer = Number.isFinite(held.buffer) ? held.buffer : 0;
  if (Number.isFinite(spread) && !(distance > spread + buffer)) return null;
  next.costDistanceOk = true;
  next.targetDistance = distance;
  return next;
}

function structureAgainst(candles, direction) {
  if (!direction || !candles || candles.length < 20) return null;
  const bias = classifyBias(candles);
  if (direction === "long" && bias.state === "down") return bias;
  if (direction === "short" && bias.state === "up") return bias;
  return null;
}

function h1Ready(h1) {
  return Array.isArray(h1) && h1.length >= 20;
}

export function trapAgainst(trap, direction) {
  if (!trap || !direction || trap.kind === "setup-failed") return null;
  if (direction === "long" && trap.side === "up") return trap;
  if (direction === "short" && trap.side === "down") return trap;
  return null;
}

function confirmationChecklist({ bias, plan, m5, h1, status, cost }) {
  const m5Against = structureAgainst(m5, plan?.direction);
  const h1Against = structureAgainst(h1, plan?.direction);
  const h1Loaded = h1Ready(h1);
  return [
    { id: "closed", pass: true, label: "Only closed candles count." },
    { id: "bias", pass: Boolean(bias?.state && bias.state !== "unclear"), label: bias?.state === "unclear" ? bias.reason : `M15 bias is ${bias?.state || "unread"}.` },
    {
      id: "m5",
      pass: Boolean(plan?.direction) && !m5Against,
      label: !plan?.direction ? "No setup direction to compare with M5." : m5Against ? "M5 structure points against this setup." : "M5 structure does not point against this setup.",
    },
    {
      id: "h1",
      pass: Boolean(plan?.direction) && h1Loaded && !h1Against,
      label: !plan?.direction ? "No setup direction to compare with H1." : !h1Loaded ? "H1 confirmation is not ready." : h1Against ? "H1 structure points against this setup." : "H1 structure does not point against this setup.",
    },
    { id: "cost", pass: Boolean(cost?.pass), label: cost?.reason || "Spread check is not ready." },
    { id: "zone", pass: Boolean(plan?.inZone || plan?.triggerOk), label: plan?.inZone || plan?.triggerOk ? "Price is in the location zone." : "Price is not in a location zone." },
    { id: "trigger", pass: Boolean(plan?.triggerOk), label: plan?.triggerOk ? "A closed M1 trigger has printed." : "The closed M1 trigger has not printed." },
    { id: "publish", pass: status === "watching" || status === "triggered", label: status === "triggered" ? "The closed-candle checklist passed." : status === "watching" ? "Watching only. The trigger has not closed." : "No entry is published." },
  ];
}

function confirmationBlock(plan, m5, h1, { requireH1 = false } = {}) {
  if (!plan?.direction) return null;
  if (structureAgainst(m5, plan.direction)) return "M5 structure points against this setup. No entry is published.";
  if (requireH1 && !h1Ready(h1)) return "H1 confirmation is not ready. No entry is published.";
  if (structureAgainst(h1, plan.direction)) return "H1 structure points against this setup. No entry is published.";
  return null;
}

function expiryReached(plan, setup, nowSec) {
  if (!plan?.enteredAt) return false;
  const elapsed = setup.filter((candle) => candle.time >= plan.enteredAt).length;
  if (elapsed >= PARAMS.expirySetupCandles) return true;
  if (plan.expiresAt && nowSec >= plan.expiresAt) return true;
  return false;
}

export function evaluateSymbol(input) {
  const nowSec = input.nowSec ?? Math.floor(Date.now() / 1000);
  const m1 = closedCandles(input.m1 || [], 60, nowSec);
  const m5 = closedCandles(input.m5 || [], 300, nowSec);
  const m15 = closedCandles(input.m15 || [], 900, nowSec);
  const h1 = closedCandles(input.h1 || [], 3600, nowSec);
  const price = Number.isFinite(input.price) ? input.price : m1.at(-1)?.close;
  const spread = input.spread;
  const spreadHistory = input.spreadHistory || [];
  const prior = input.prior || null;

  const chart = {
    m1,
    m5,
    m15,
    h1,
    forming: {
      m1: (input.m1 || []).at(-1) || null,
      m5: (input.m5 || []).at(-1) || null,
      m15: (input.m15 || []).at(-1) || null,
    },
  };

  if (m1.length < 20 || m5.length < 20 || m15.length < 20) {
    return result("skipped", "Not enough closed candles to mark structure.", { chart, price, bias: classifyBias(m15) });
  }

  const bias = classifyBias(m15);
  bias.lastClose = m15.at(-1)?.close ?? null;
  const cost = spreadCheck(spread, spreadHistory);

  if (prior && (prior.status === "watching" || prior.status === "triggered") && prior.plan) {
    if (setupClosedBeyond(m5, prior.plan) || priceThroughInvalidation(price, prior.plan) || stopHit(price, prior.plan)) {
      return result("invalidated", "Price traded through invalidation or the written stop.", {
        chart,
        price,
        bias,
        plan: orderPlanLevels({ ...prior.plan }),
        cost,
        id: prior.id,
      });
    }
    if (prior.status === "watching" && expiryReached(prior.plan, m5, nowSec)) {
      return result("expired", "Trigger did not close within 6 M5 candles after price entered the location zone.", {
        chart,
        price,
        bias,
        plan: orderPlanLevels({ ...prior.plan }),
        cost,
        id: prior.id,
      });
    }
    if (prior.status === "triggered") {
      return result("triggered", prior.reason || "Closed-candle trigger passed and the checklist passed.", {
        chart,
        price,
        bias,
        plan: orderPlanLevels({ ...prior.plan }),
        cost,
        id: prior.id,
      });
    }
  }

  let plan = { ready: false, skip: false };
  if (bias.state !== "unclear") {
    if (bias.state === "up" || bias.state === "down") {
      plan = planTypeA({
        direction: bias.state === "up" ? "long" : "short",
        setup: m5,
        trigger: m1,
        bias,
        price,
        spread,
      });
    } else {
      plan = planTypeB({ setup: m5, trigger: m1, bias, price, spread });
    }
    if (plan.ready) orderPlanLevels(plan);
  }

  if (prior?.status === "watching" && prior.plan) {
    const held = orderPlanLevels({ ...prior.plan });
    const trigger = heldTrigger(held, plan, price, spread, cost);
    if (trigger) {
      const blocked = confirmationBlock(trigger, m5, h1, { requireH1: true });
      if (blocked) {
        return result("skipped", blocked, { chart, price, bias, plan: trigger, cost, id: prior.id, m5, h1 });
      }
      return result("triggered", "Closed-candle trigger passed and the checklist passed.", {
        chart,
        price,
        bias,
        plan: trigger,
        cost,
        id: prior.id,
        m5,
        h1,
      });
    }
    const heldBlock = confirmationBlock(held, m5, h1);
    if (heldBlock) {
      return result("skipped", heldBlock, { chart, price, bias, plan: held, cost, id: prior.id, m5, h1 });
    }
    const inHeldZone = Number.isFinite(held.zoneLow) && Number.isFinite(held.zoneHigh)
      && price >= held.zoneLow && price <= held.zoneHigh;
    return result(
      "watching",
      inHeldZone
        ? "Price is in the location zone. The trigger candle has not closed."
        : "The written setup is still open. The trigger candle has not closed.",
      { chart, price, bias, plan: held, cost, id: prior.id },
    );
  }

  if (bias.state === "unclear") {
    return result("skipped", bias.reason, { chart, price, bias, cost });
  }

  if (plan.skip) {
    return result("skipped", plan.reason, { chart, price, bias, cost, plan });
  }
  if (prior && (prior.status === "expired" || prior.status === "invalidated")) {
    const zone = prior.plan?.zoneLow != null && prior.plan?.zoneHigh != null
      ? price >= prior.plan.zoneLow && price <= prior.plan.zoneHigh
      : Boolean(plan.inZone);
    if (zone || !plan.ready) {
      return result(prior.status, prior.reason || "Previous alert is finished.", {
        chart,
        price,
        bias,
        cost,
        plan: orderPlanLevels({ ...prior.plan }),
        id: prior.id,
      });
    }
  }

  if (!plan.ready) {
    return result("scanning", plan.reason, { chart, price, bias, cost, plan });
  }

  if (priceThroughInvalidation(price, plan)) {
    return result("skipped", "Price is already through invalidation.", {
      chart,
      price,
      bias,
      cost,
      plan,
    });
  }
  if (stopHit(price, plan)) {
    return result("skipped", "Price is already through the written stop.", {
      chart,
      price,
      bias,
      cost,
      plan,
    });
  }
  clipEntryZone(plan);
  if (plan.zoneLow > plan.zoneHigh) {
    return result("skipped", "The location zone does not stay on the valid side of invalidation.", {
      chart,
      price,
      bias,
      cost,
      plan,
    });
  }
  if (plan.triggerOk && triggerCandleLeftLevel(plan)) {
    return result("skipped", "The trigger candle already traded through invalidation or the written stop.", {
      chart,
      price,
      bias,
      cost,
      plan,
    });
  }
  if (plan.triggerOk && (price < plan.zoneLow || price > plan.zoneHigh)) {
    return result("skipped", "Price has already left the location zone.", {
      chart,
      price,
      bias,
      cost,
      plan,
    });
  }

  if (prior && (prior.status === "watching" || prior.status === "triggered") && prior.plan) {
    plan.enteredAt = prior.plan.enteredAt;
    plan.expiresAt = prior.plan.expiresAt;
    plan.id = prior.id;
  }

  const blocked = confirmationBlock(plan, m5, h1, { requireH1: true });
  if (blocked) {
    const waiting = blocked.startsWith("H1 confirmation is not ready");
    return result(waiting ? "scanning" : "skipped", blocked, { chart, price, bias, cost, plan, m5, h1 });
  }

  if (plan.triggerOk) {
    if (!cost.pass) {
      return result("skipped", cost.reason, { chart, price, bias, cost, plan });
    }
    if (!plan.costDistanceOk) {
      return result("skipped", "Distance to the first target is not greater than spread plus buffer.", {
        chart,
        price,
        bias,
        cost,
        plan,
      });
    }
    if (!Number.isFinite(plan.stop) || !Number.isFinite(plan.invalidation)) {
      return result("skipped", "Stop and invalidation could not be written.", { chart, price, bias, cost, plan });
    }
    return result("triggered", "Closed-candle trigger passed and the checklist passed.", {
      chart,
      price,
      bias,
      cost,
      plan,
      id: prior?.id,
    });
  }

  if (plan.inZone) {
    if (!plan.enteredAt) {
      plan.enteredAt = m5.at(-1)?.time ?? nowSec;
      plan.expiresAt = plan.enteredAt + PARAMS.expirySetupCandles * 300;
    }
    return result("watching", "Price is in the location zone. The trigger candle has not closed.", {
      chart,
      price,
      bias,
      cost,
      plan,
      id: prior?.id,
    });
  }

  return result("scanning", "Bias is clear. Price is not in a location zone.", { chart, price, bias, cost, plan });
}

function result(status, reason, extra) {
  const plan = extra.plan && extra.plan.ready !== false ? extra.plan : extra.plan?.ready ? extra.plan : extra.plan;
  return {
    status,
    reason,
    label: "price-rule event",
    bias: extra.bias || null,
    price: extra.price ?? null,
    plan: plan && (plan.level != null || plan.stop != null) ? plan : plan || null,
    cost: extra.cost || null,
    chart: extra.chart,
    checklist: confirmationChecklist({
      bias: extra.bias,
      plan,
      m5: extra.m5 || extra.chart?.m5,
      h1: extra.h1 || extra.chart?.h1,
      status,
      cost: extra.cost,
    }),
    id: extra.id || null,
    riskNotes: RISK_NOTES,
  };
}

export function publicSignal(evaluation, symbol, feed) {
  const plan = evaluation.plan;
  return {
    id: evaluation.id,
    symbol: symbol.name,
    family: symbol.family,
    feed: feed.kind,
    feedLabel: feed.label,
    status: evaluation.status,
    reason: evaluation.reason,
    label: "price-rule event",
    direction: plan?.direction || null,
    entryType: plan?.typeLabel || null,
    bias: evaluation.bias
      ? {
          state: evaluation.bias.state,
          reason: evaluation.bias.reason,
          atr: evaluation.bias.atr,
          lastHigh: evaluation.bias.lastHigh,
          prevHigh: evaluation.bias.prevHigh,
          lastLow: evaluation.bias.lastLow,
          prevLow: evaluation.bias.prevLow,
        }
      : null,
    locationZone: plan?.level != null ? { low: plan.zoneLow, high: plan.zoneHigh, level: plan.level } : null,
    triggerRule: plan?.triggerRule || null,
    checklist: evaluation.checklist || [],
    entryArea: plan?.entryArea || null,
    stop: plan?.stop ?? null,
    invalidation: plan?.invalidation ?? null,
    target: plan?.target ?? null,
    stopDistance: plan?.stop != null && evaluation.price != null ? Math.abs(evaluation.price - plan.stop) : null,
    volumeNote: `Volume must be calculated from the user’s risk cap. Published minimum size on the research date: ${symbol.minSize}.`,
    spread: evaluation.cost
      ? { value: feed.spread ?? null, median: evaluation.cost.median, passed: evaluation.cost.pass, reason: evaluation.cost.reason }
      : null,
    expiresAt: plan?.expiresAt || null,
    enteredAt: plan?.enteredAt || null,
    price: evaluation.price,
    riskNotes: RISK_NOTES,
    stopsLevelNote: "MT5 stops level was not read from a terminal. This platform does not place orders.",
  };
}
