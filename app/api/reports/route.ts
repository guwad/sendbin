import { readJson } from "../../body";
import { closeReports, listReports } from "../../../db/reports";
import { eq } from "drizzle-orm";
import { database, identity } from "../../../db/runtime";
import { user } from "../../../db/schema";
import { toService } from "../../service-proxy";

async function administrator(req: Request) {
  const user = await identity(req.headers);
  return !user || user.demo ? 401 : user.admin ? user : 403;
}

export async function GET(req: Request) {
  const user = await administrator(req);
  if (typeof user === "number") return new Response(null, { status: user });
  const rows = await listReports();
  return Response.json(
    rows.map(({ role, ...row }) => ({ ...row, locked: role === "owner" && !user.owner })),
    { headers: { "cache-control": "private, no-store" } },
  );
}

export async function POST(req: Request) {
  const actor = await administrator(req);
  if (typeof actor === "number") return new Response(null, { status: actor });
  if (req.headers.get("x-host-ui") !== "1" || req.headers.get("origin") !== new URL(process.env.BETTER_AUTH_URL!).origin)
    return new Response(null, { status: 403 });
  const data = await readJson(req);
  if (data?.action !== "dismiss") return toService(req, "/api/reports", {}, JSON.stringify(data));
  if (typeof data.owner !== "string" || typeof data.item !== "string") return new Response(null, { status: 400 });
  const [target] = await database().select({ role: user.role }).from(user).where(eq(user.id, data.owner));
  if (target?.role === "owner" && !actor.owner) return new Response(null, { status: 409 });
  await closeReports(data.owner, data.item);
  return new Response(null, { status: 204 });
}
