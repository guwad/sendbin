import { readJson } from "../../body";
import { record } from "../../../db/events";
import { database, identity } from "../../../db/runtime";
import { listLinks, removeLink, shorten } from "../../../db/links";
import { resolveLinkOrigin } from "../../../service/domains";

const headers = { "cache-control": "private, no-store" };
const status = (code: number) => new Response(null, { status: code });

async function member(req: Request) {
  const user = await identity(req.headers);
  if (!user || user.demo) return status(401);
  if (
    req.method !== "GET" &&
    (req.headers.get("x-host-ui") !== "1" ||
      req.headers.get("origin") !== new URL(process.env.BETTER_AUTH_URL!).origin)
  )
    return status(403);
  return user;
}

export async function GET(req: Request) {
  const user = await member(req);
  if (user instanceof Response) return user;
  return Response.json(await listLinks(user.id), { headers });
}

export async function POST(req: Request) {
  const user = await member(req);
  if (user instanceof Response) return user;
  const data = (await readJson(req)) ?? {};
  const origin = resolveLinkOrigin(data.domain);
  if (!origin) return status(400);
  const code = await shorten({ owner: user.id, destination: data.destination, code: data.code, days: data.days });
  if (typeof code === "number") return status(code);
  await record(database(), { user: user.id, kind: "link-add", subject: code });
  return Response.json({ code, url: origin + "/s/" + code }, { headers });
}

export async function DELETE(req: Request) {
  const user = await member(req);
  if (user instanceof Response) return user;
  const code = new URL(req.url).searchParams.get("code") || "";
  const removed = await removeLink(user.id, code);
  if (removed) await record(database(), { user: user.id, kind: "link-remove", subject: code });
  return status(removed ? 204 : 404);
}
