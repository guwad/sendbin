import { readJson } from "../../body";
import { firstRun } from "../../../db/first-run";

export async function POST(req: Request) {
  if (!process.env.HOST_DATABASE_URL) return new Response(null, { status: 404 });
  if (
    req.headers.get("x-host-ui") !== "1" ||
    req.headers.get("origin") !== new URL(process.env.BETTER_AUTH_URL!).origin
  )
    return new Response(null, { status: 403 });
  const data = await readJson(req);
  const text = (value: unknown, max: number): value is string =>
    typeof value === "string" && !!value.trim() && value.length <= max;
  if (
    !text(data?.code, 40) ||
    !text(data.name, 60) ||
    !text(data.email, 254) ||
    !text(data.password, 128) ||
    data.password.length < 8
  )
    return new Response(null, { status: 400 });
  const result = await firstRun({
    code: data.code,
    name: data.name.trim(),
    email: data.email.trim(),
    password: data.password,
  });
  const headers = new Headers({ "cache-control": "no-store" });
  for (const cookie of result.headers?.getSetCookie() ?? [])
    headers.append("set-cookie", cookie);
  return new Response(null, { status: result.status, headers });
}
