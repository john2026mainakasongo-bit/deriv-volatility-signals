import { readChartQuery } from "../../../../server/chart-status.js";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request) {
  const query = readChartQuery(new URL(request.url).searchParams);
  if (query.error) {
    return Response.json({ error: query.error, candles: [] }, { status: query.status });
  }
  try {
    const { loadChartCandles } = await import("../../../../server/chart-quotes.js");
    const candles = await loadChartCandles(query.symbol, query.timeframe, query.count);
    if (!Array.isArray(candles) || !candles.length) {
      return Response.json(
        { error: "Chart quote unavailable", candles: [] },
        { status: 502 },
      );
    }
    return Response.json({ symbol: query.symbol, timeframe: query.timeframe, candles });
  } catch (error) {
    return Response.json(
      { error: error.message || "Chart quote unavailable", candles: [] },
      { status: 502 },
    );
  }
}
