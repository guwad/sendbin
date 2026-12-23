import { readJson } from "../../body";
import { codeAccepted, needsSetup } from "../../../db/first-run";
import { toService } from "../../service-proxy";

export const GET = (req: Request) => toService(req, "/api/restore");

/** Only someone with the setup code from the server log can fill a new install from a backup. */
export async function POST(req: Request) {
  if (!process.env.HOST_DATABASE_URL) return new Response(null, { status: 404 });
  if (
    req.headers.get("x-host-ui") !== "1" ||
    req.headers.get("origin") !== new URL(process.env.BETTER_AUTH_URL!).origin
  )
    return new Response(null, { status: 403 });
  if (!(await needsSetup())) return new Response(null, { status: 410 });
  const { code, ...data } = (await readJson(req)) ?? {};
  const pass = typeof code === "string" && code.length <= 40 ? codeAccepted(code) : undefined;
  if (!pass) return Response.json({ message: "That setup code is not right. Use the newest one in the log." }, { status: 403 });
  return toService(req, "/api/restore", { "x-host-setup": pass }, JSON.stringify(data));
}
