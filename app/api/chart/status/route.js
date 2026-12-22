import { chartStatus } from "../../../../server/chart-status.js";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export function GET() {
  try {
    return Response.json(chartStatus(), {
      headers: { "cache-control": "no-store" },
    });
  } catch (error) {
    return Response.json(
      {
        ok: false,
        alertsOnly: true,
        orderPlacement: false,
        chartQuotes: false,
        error: error.message || "Chart quote status unavailable",
      },
      { status: 500, headers: { "cache-control": "no-store" } },
    );
  }
}
