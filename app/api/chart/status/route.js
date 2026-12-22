import { chartStatus } from "../../../../server/chart-quotes.js";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export function GET() {
  return Response.json(chartStatus());
}
