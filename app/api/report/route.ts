import { readJson } from "../../body";
import { REASONS, report } from "../../../db/reports";
import { policy } from "../library/storage";

/** Reports per visitor and for everybody together within an hour. */
let hour = 0;
let total = 0;
const visitors = new Map<string, number>();

export async function POST(req: Request) {
  if (!process.env.HOST_DATABASE_URL || !policy().reports) return new Response(null, { status: 404 });
  // JSON cannot be sent by a form on another site without the browser asking first.
  if (!req.headers.get("content-type")?.startsWith("application/json")) return new Response(null, { status: 400 });
  const data = await readJson(req);
  if (
    typeof data?.token !== "string" || !/^[a-zA-Z0-9_-]{2,64}(\.[a-zA-Z0-9]{1,12})?$/.test(data.token) ||
    !REASONS.includes(data.reason) || typeof (data.message ?? "") !== "string" || (data.message ?? "").length > 1000
  )
    return new Response(null, { status: 400 });
  const now = Math.floor(Date.now() / 3600000);
  if (now !== hour) {
    hour = now;
    total = 0;
    visitors.clear();
  }
  const header = process.env.HOST_IP_HEADER;
  const visitor = (header && req.headers.get(header)) || "";
  const mine = (visitors.get(visitor) ?? 0) + 1;
  if (total >= 200 || (visitor && mine > 5)) return new Response(null, { status: 429 });
  if (visitor) visitors.set(visitor, mine);
  const saved = await report(data.token, data.reason, (data.message ?? "").trim());
  if (saved) total++;
  return new Response(null, { status: saved ? 204 : 404 });
}
