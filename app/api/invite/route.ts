import { readJson } from "../../body";
import { acceptLink } from "../../../db/invites";

export async function POST(req: Request) {
  if (!process.env.HOST_DATABASE_URL) return new Response(null, { status: 404 });
  if (
    req.headers.get("x-host-ui") !== "1" ||
    req.headers.get("origin") !== new URL(process.env.BETTER_AUTH_URL!).origin
  )
    return new Response(null, { status: 403 });
  const data = await readJson(req);
  const text = (value: unknown, max: number) =>
    value === undefined || (typeof value === "string" && !!value.trim() && value.length <= max);
  if (
    typeof data?.token !== "string" ||
    typeof data.password !== "string" ||
    data.password.length < 8 ||
    data.password.length > 128 ||
    !text(data.name, 60) ||
    !text(data.email, 254)
  )
    return new Response(null, { status: 400 });
  const result = await acceptLink(data.token, {
    name: data.name?.trim(),
    email: data.email?.trim(),
    password: data.password,
  });
  const headers = new Headers({ "cache-control": "no-store" });
  for (const cookie of result.headers?.getSetCookie() ?? [])
    headers.append("set-cookie", cookie);
  return new Response(null, { status: result.status, headers });
}
