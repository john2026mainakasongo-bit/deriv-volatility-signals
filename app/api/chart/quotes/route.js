import { chartFeed, chartQuotes } from "../../../../server/chart-quotes.js";
import { SYMBOLS } from "../../../../public/engine/symbols.js";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const chart = chartFeed();
  for (const symbol of SYMBOLS) {
    if (symbol.tvSymbol) await chart.subscribe(symbol.tvSymbol);
  }
  return Response.json({ quotes: chartQuotes() });
}
