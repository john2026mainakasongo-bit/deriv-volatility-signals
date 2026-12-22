import { loadChartCandles, readChartQuery } from "../../../../server/chart-quotes.js";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request) {
  const query = readChartQuery(new URL(request.url).searchParams);
  if (query.error) {
    return Response.json({ error: query.error, candles: [] }, { status: query.status });
  }
  try {
    const candles = await loadChartCandles(query.symbol, query.timeframe, query.count);
    return Response.json({ symbol: query.symbol, timeframe: query.timeframe, candles });
  } catch (error) {
    return Response.json(
      { error: error.message || "Chart quote unavailable", candles: [] },
      { status: 502 },
    );
  }
}
