import { SYMBOLS } from "../../../../public/engine/symbols.js";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  try {
    const { chartFeed, chartQuotes } = await import("../../../../server/chart-quotes.js");
    const chart = chartFeed();
    for (const symbol of SYMBOLS) {
      if (symbol.tvSymbol) await chart.subscribe(symbol.tvSymbol);
    }
    return Response.json({ quotes: chartQuotes() });
  } catch (error) {
    return Response.json(
      { error: error.message || "Chart quote unavailable", quotes: [] },
      { status: 502 },
    );
  }
}
