import { readJson } from "../../body";
import { register } from "../../../db/register";
import { policy } from "../library/storage";

/** New accounts per visitor and for everybody together within an hour. */
let hour = 0;
let total = 0;
const visitors = new Map<string, number>();

export async function POST(req: Request) {
  const mode = process.env.HOST_DATABASE_URL ? policy().signup : "invite";
  if (mode === "invite") return new Response(null, { status: 404 });
  if (req.headers.get("x-host-ui") !== "1" || req.headers.get("origin") !== new URL(process.env.BETTER_AUTH_URL!).origin)
    return new Response(null, { status: 403 });
  const data = await readJson(req);
  const text = (value: unknown, max: number): value is string => typeof value === "string" && !!value.trim() && value.length <= max;
  if (!text(data?.name, 60) || !text(data.email, 254) || !text(data.password, 128) || data.password.length < 8)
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
  if (total >= 60 || (visitor && mine > 5)) return new Response(null, { status: 429 });
  total++;
  visitors.set(visitor, mine);
  const result = await register({ name: data.name.trim(), email: data.email.trim(), password: data.password }, mode === "ask");
  const headers = new Headers({ "cache-control": "no-store" });
  for (const cookie of result.headers?.getSetCookie() ?? []) headers.append("set-cookie", cookie);
  return new Response(null, { status: result.status, headers });
}
