import { closedCandles } from "./candles.js";
import { atr, findSwings } from "./engine.js";
import { TIMEFRAMES, secondsOf } from "./timeframes.js";

export const ENGINE_LABEL = "deterministic rules engine";
export const ENGINE_NOTE =
  "No external model key is configured. Continuous analysis uses closed-candle price rules only. This is educational, not financial advice, and not a forecast.";

const RANGE_ATR = 0.25;

function structureState(candles, label) {
  const swings = findSwings(candles);
  const value = atr(candles);
  const base = {
    label,
    atr: value,
    lastHigh: swings.highs.at(-1) || null,
    prevHigh: swings.highs.at(-2) || null,
    lastLow: swings.lows.at(-1) || null,
    prevLow: swings.lows.at(-2) || null,
    lastClose: candles.at(-1)?.close ?? null,
    candleCount: candles.length,
  };
  if (!value || swings.highs.length < 2 || swings.lows.length < 2) {
    return {
      ...base,
      state: "insufficient",
      reason: `${label} does not yet have two confirmed swing highs and two swing lows on closed candles.`,
    };
  }
  const highGap = Math.abs(base.lastHigh.price - base.prevHigh.price);
  const lowGap = Math.abs(base.lastLow.price - base.prevLow.price);
  if (highGap <= RANGE_ATR * value && lowGap <= RANGE_ATR * value) {
    return { ...base, state: "range", reason: `${label} last two swing highs and swing lows sit inside the range tolerance.` };
  }
  if (base.lastHigh.price > base.prevHigh.price && base.lastLow.price > base.prevLow.price) {
    return { ...base, state: "up", reason: `${label} latest confirmed swing high and swing low are both higher.` };
  }
  if (base.lastHigh.price < base.prevHigh.price && base.lastLow.price < base.prevLow.price) {
    return { ...base, state: "down", reason: `${label} latest confirmed swing high and swing low are both lower.` };
  }
  return { ...base, state: "unclear", reason: `${label} swing structure is neither directional nor a range.` };
}

function candleRange(candle) {
  return Math.max(candle.high - candle.low, Number.EPSILON);
}

function upperWickShare(candle) {
  return (candle.high - Math.max(candle.open, candle.close)) / candleRange(candle);
}

function lowerWickShare(candle) {
  return (Math.min(candle.open, candle.close) - candle.low) / candleRange(candle);
}

function detectFailedBreak(candles, structure) {
  if (!candles.length) return null;
  const recent = candles.slice(-10);
  const highs = [structure?.prevHigh, structure?.lastHigh].filter(Boolean);
  const lows = [structure?.prevLow, structure?.lastLow].filter(Boolean);
  for (const swing of highs) {
    for (let i = 0; i < recent.length - 1; i += 1) {
      const candle = recent[i];
      if (candle.time <= swing.time) continue;
      const later = recent.slice(i + 1);
      const broke = candle.close > swing.price;
      const returned = later.find((item) => item.close < swing.price);
      if (broke && returned && candles.at(-1).close < swing.price) {
        return {
          kind: "failed-break",
          side: "up",
          time: returned.time,
          price: swing.price,
          reason: "A closed candle broke above a marked swing high, then a later close returned back through that level.",
        };
      }
    }
  }
  for (const swing of lows) {
    for (let i = 0; i < recent.length - 1; i += 1) {
      const candle = recent[i];
      if (candle.time <= swing.time) continue;
      const later = recent.slice(i + 1);
      const broke = candle.close < swing.price;
      const returned = later.find((item) => item.close > swing.price);
      if (broke && returned && candles.at(-1).close > swing.price) {
        return {
          kind: "failed-break",
          side: "down",
          time: returned.time,
          price: swing.price,
          reason: "A closed candle broke below a marked swing low, then a later close returned back through that level.",
        };
      }
    }
  }
  return null;
}

function detectWickRejection(candles) {
  const candle = candles.at(-1);
  const prior = candles.at(-2);
  if (!candle || !prior) return null;
  if (upperWickShare(candle) >= 0.62 && candle.close <= candle.low + candleRange(candle) / 2 && candle.high > prior.high) {
    return {
      kind: "wick-rejection",
      side: "up",
      time: candle.time,
      price: candle.high,
      reason: "The last closed candle left a long upper wick beyond the prior high and closed back in the lower half of its range.",
    };
  }
  if (lowerWickShare(candle) >= 0.62 && candle.close >= candle.high - candleRange(candle) / 2 && candle.low < prior.low) {
    return {
      kind: "wick-rejection",
      side: "down",
      time: candle.time,
      price: candle.low,
      reason: "The last closed candle left a long lower wick beyond the prior low and closed back in the upper half of its range.",
    };
  }
  return null;
}

function detectReverseThroughIdea(candles, structure, plan) {
  if (candles.length < 6) return null;
  const value = structure?.atr || atr(candles);
  if (!value) return null;
  const window = candles.slice(-6);
  const start = window[0].close;
  const peak = Math.max(...window.map((candle) => candle.high));
  const trough = Math.min(...window.map((candle) => candle.low));
  const last = window.at(-1);
  if (peak - start >= 1.0 * value && last.close < start) {
    return {
      kind: "reverse-through-idea",
      side: "up",
      time: last.time,
      price: last.close,
      reason: "Price pushed higher, then a later close reversed back through the start of that move.",
    };
  }
  if (start - trough >= 1.0 * value && last.close > start) {
    return {
      kind: "reverse-through-idea",
      side: "down",
      time: last.time,
      price: last.close,
      reason: "Price pushed lower, then a later close reversed back through the start of that move.",
    };
  }
  if (plan?.level != null && plan.direction === "long" && window.some((candle) => candle.close > plan.level) && last.close < plan.level) {
    return {
      kind: "reverse-through-idea",
      side: "up",
      time: last.time,
      price: last.close,
      reason: "Price traded through the marked idea level, then closed back through it.",
    };
  }
  if (plan?.level != null && plan.direction === "short" && window.some((candle) => candle.close < plan.level) && last.close > plan.level) {
    return {
      kind: "reverse-through-idea",
      side: "down",
      time: last.time,
      price: last.close,
      reason: "Price traded through the marked idea level, then closed back through it.",
    };
  }
  return null;
}

function detectFailedSetup(evaluation, prior) {
  if (evaluation?.status === "invalidated" && prior && (prior.status === "watching" || prior.status === "triggered")) {
    return {
      kind: "setup-failed",
      side: prior.plan?.direction || null,
      time: null,
      price: evaluation.price,
      reason: "A setup that looked valid was later invalidated by price trading through invalidation or the written stop.",
    };
  }
  if (evaluation?.status === "expired" && prior?.status === "watching") {
    return {
      kind: "setup-failed",
      side: prior.plan?.direction || null,
      time: null,
      price: evaluation.price,
      reason: "A watching setup that looked valid expired before the trigger candle closed.",
    };
  }
  return null;
}

export function detectTraps({ series, nowSec, evaluation, prior }) {
  const flags = [];
  const m5 = closedCandles(series.m5 || [], 300, nowSec);
  const m1 = closedCandles(series.m1 || [], 60, nowSec);
  const structure = structureState(m5, "M5");
  const failed = detectFailedBreak(m5, structure);
  const wick = detectWickRejection(m1) || detectWickRejection(m5);
  const reverse = detectReverseThroughIdea(m5, structure, evaluation?.plan);
  const setupFailed = detectFailedSetup(evaluation, prior);
  for (const flag of [failed, wick, reverse, setupFailed]) {
    if (flag) flags.push(flag);
  }
  return flags;
}

function progressTowardTarget(plan, price) {
  if (!plan || !Number.isFinite(price) || !Number.isFinite(plan.target)) return null;
  const entry = Number.isFinite(plan.triggerCandle?.close) ? plan.triggerCandle.close : plan.level;
  if (!Number.isFinite(entry)) return null;
  const span = plan.target - entry;
  if (!span) return 0;
  return (price - entry) / span;
}

export function measureFollowThrough({ evaluation, series, nowSec, price }) {
  if (evaluation?.status !== "triggered" || !evaluation.plan) {
    return { state: "none", reason: "No published entry is open.", progress: null };
  }
  const plan = evaluation.plan;
  const triggerTime = plan.triggerCandle?.time || plan.enteredAt || 0;
  const m1 = closedCandles(series.m1 || [], 60, nowSec).filter((candle) => candle.time >= triggerTime);
  const progress = progressTowardTarget(plan, price);
  const against = m1.filter((candle) => (plan.direction === "long" ? candle.close < candle.open : candle.close > candle.open));
  const last = m1.at(-1);
  const retrace =
    last && Number.isFinite(plan.triggerCandle?.close)
      ? plan.direction === "long"
        ? last.close < plan.triggerCandle.close
        : last.close > plan.triggerCandle.close
      : false;
  const weakAgainst = m1.length >= 3 && against.length >= Math.ceil(m1.length * 0.6);
  const weakProgress = m1.length >= 4 && Number.isFinite(progress) && progress < 0.15;
  const weakRetrace = m1.length >= 2 && retrace && Number.isFinite(progress) && progress < 0.25;
  if (weakAgainst || weakProgress || weakRetrace) {
    const reasons = [];
    if (weakAgainst) reasons.push("Most closed M1 candles after the entry closed against the idea.");
    if (weakProgress) reasons.push("Price has not followed through toward the written target.");
    if (weakRetrace) reasons.push("Price has moved back through the published entry.");
    return {
      state: "weak",
      reason: reasons.join(" "),
      progress,
      candlesAfter: m1.length,
      time: last?.time || null,
    };
  }
  if (Number.isFinite(progress) && progress >= 0.35) {
    return {
      state: "holding",
      reason: "Price has moved toward the written target after the published entry. This is not a forecast.",
      progress,
      candlesAfter: m1.length,
      time: last?.time || null,
    };
  }
  return {
    state: m1.length ? "early" : "none",
    reason: m1.length
      ? "Follow-through is still early. The published stop and invalidation remain the written exit."
      : "The trigger candle has closed. Later closed candles have not printed yet.",
    progress,
    candlesAfter: m1.length,
    time: last?.time || null,
  };
}

function agreementOf(timeframes, direction, biasState) {
  const readable = timeframes.filter((item) => item.state !== "insufficient");
  if (!readable.length) {
    return { state: "insufficient", agree: [], conflict: [], mixed: [], reason: "Not enough closed candles to compare timeframes." };
  }
  const want = direction === "long" ? "up" : direction === "short" ? "down" : biasState === "up" ? "up" : biasState === "down" ? "down" : biasState;
  const agree = [];
  const conflict = [];
  const mixed = [];
  for (const item of readable) {
    if (want === "range") {
      if (item.state === "range") agree.push(item.id);
      else if (item.state === "up" || item.state === "down") conflict.push(item.id);
      else mixed.push(item.id);
      continue;
    }
    if (item.state === want) agree.push(item.id);
    else if ((want === "up" && item.state === "down") || (want === "down" && item.state === "up")) conflict.push(item.id);
    else mixed.push(item.id);
  }
  let state = "mixed";
  if (conflict.length && agree.length) state = "conflict";
  else if (conflict.length && !agree.length) state = "conflict";
  else if (agree.length && !conflict.length && !mixed.length) state = "agree";
  else if (agree.length && !conflict.length) state = "partial";
  const reason =
    state === "agree"
      ? "Readable timeframes share the same structure."
      : state === "conflict"
        ? "At least one readable timeframe points the other way. A new entry still needs M5 and H1 not to point against the setup."
        : "Timeframes do not fully agree. A pullback can disagree with the bias. A new entry still needs the closed-candle checklist.";
  return { state, agree, conflict, mixed, reference: want || null, reason };
}

function extraNotes({ series, nowSec, evaluation, price }) {
  const notes = [];
  const m5 = closedCandles(series.m5 || [], 300, nowSec);
  const m1 = closedCandles(series.m1 || [], 60, nowSec);
  const setupAtr = atr(m5);
  const recent = atr(m5.slice(-20));
  const prior = atr(m5.slice(-40, -20));
  if (recent && prior) {
    const ratio = recent / prior;
    if (ratio >= 1.25) notes.push({ id: "atr-expansion", text: "Recent M5 range is wider than the prior window. The written stop still uses the existing ATR buffer." });
    else if (ratio <= 0.8) notes.push({ id: "atr-compression", text: "Recent M5 range is quieter than the prior window. Closed-candle confirmation is still required." });
  }
  if (evaluation?.plan?.level != null && setupAtr && Number.isFinite(price)) {
    const distance = Math.abs(price - evaluation.plan.level) / setupAtr;
    notes.push({
      id: "location-distance",
      text: `Price is ${distance.toFixed(2)} × M5 ATR from the marked level. A watching setup stays open until trigger, timeout, invalidation, or the written stop.`,
    });
  }
  const last = m1.at(-1);
  if (last) {
    const body = Math.abs(last.close - last.open) / candleRange(last);
    notes.push({
      id: "trigger-body",
      text: `Last closed M1 body is ${(body * 100).toFixed(0)}% of its range. An unfinished candle still cannot confirm a trigger.`,
    });
  }
  if (evaluation?.cost && !evaluation.cost.pass) {
    notes.push({ id: "spread", text: evaluation.cost.reason });
  }
  notes.push({
    id: "breakout-skip",
    text: "A close beyond a level is not an entry. Breakouts stay skipped. A later retest still needs the existing Type A or Type B rules.",
  });
  return notes;
}

export function strategyOf(evaluation) {
  if (evaluation?.plan?.type === "A") return "type-a";
  if (evaluation?.plan?.type === "B" || evaluation?.bias?.state === "range") return "type-b";
  return "structure";
}

export function analyzeSymbol(input) {
  const nowSec = input.nowSec ?? Math.floor(Date.now() / 1000);
  const series = input.series || {};
  const evaluation = input.evaluation || null;
  const price = Number.isFinite(input.price) ? input.price : series.m1?.at(-1)?.close;
  const timeframes = TIMEFRAMES.map((tf) => {
    const closed = closedCandles(series[tf.id] || [], tf.seconds, nowSec);
    const structure = structureState(closed, tf.label);
    return {
      id: tf.id,
      label: tf.label,
      role: tf.role || null,
      state: structure.state,
      reason: structure.reason,
      atr: structure.atr,
      candleCount: structure.candleCount,
      lastClose: structure.lastClose,
    };
  });
  const m15 = timeframes.find((item) => item.id === "m15");
  const direction = evaluation?.plan?.direction || null;
  const agreement = agreementOf(timeframes, direction, m15?.state);
  const traps = detectTraps({ series, nowSec, evaluation, prior: input.prior });
  const followThrough = measureFollowThrough({ evaluation, series, nowSec, price });
  const notes = extraNotes({ series, nowSec, evaluation, price });
  const reasons = [
    agreement.reason,
    ...traps.map((flag) => flag.reason),
    followThrough.state === "weak" ? followThrough.reason : null,
    evaluation?.reason || null,
  ].filter(Boolean);
  return {
    engine: ENGINE_LABEL,
    model: null,
    trained: false,
    label: ENGINE_NOTE,
    updatedAt: Date.now(),
    nowSec,
    price,
    timeframes,
    agreement,
    traps,
    trap: traps[0] || null,
    followThrough,
    notes,
    decision: evaluation?.status || "scanning",
    strategy: strategyOf(evaluation),
    reasons,
    educational: "Educational price-rule analysis. Not financial advice. Not a forecast.",
  };
}

export function closedSeriesMap(series, nowSec) {
  const out = {};
  for (const tf of TIMEFRAMES) {
    out[tf.id] = closedCandles(series[tf.id] || [], secondsOf(tf.id), nowSec);
  }
  return out;
}
