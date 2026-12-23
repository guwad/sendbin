import { listEvents } from "../../../db/events";
import { database, identity } from "../../../db/runtime";

export async function GET(req: Request) {
  const user = await identity(req.headers);
  if (!user || user.demo) return new Response(null, { status: 401 });
  const query = new URL(req.url).searchParams;
  const everyone = query.get("scope") === "everyone";
  if (everyone && !user.admin) return new Response(null, { status: 403 });
  const rows = await listEvents(database(), {
    user: everyone ? undefined : user.id,
    before: Number(query.get("before")) || undefined,
    group: query.get("group") ?? undefined,
  });
  return Response.json(rows, { headers: { "cache-control": "private, no-store" } });
}
