export function setupOutcome(record, price, candle) {
  if (!record || !Number.isFinite(price)) return null;
  const high = Number.isFinite(candle?.high) ? candle.high : price;
  const low = Number.isFinite(candle?.low) ? candle.low : price;
  if (record.direction === "long") {
    if (price <= record.stop || low <= record.stop) return "stop";
    if (price < record.invalidation || low < record.invalidation) return "invalidation";
    if (Number.isFinite(record.target) && (price >= record.target || high >= record.target)) return "target";
  } else if (record.direction === "short") {
    if (price >= record.stop || high >= record.stop) return "stop";
    if (price > record.invalidation || high > record.invalidation) return "invalidation";
    if (Number.isFinite(record.target) && (price <= record.target || low <= record.target)) return "target";
  }
  return null;
}
