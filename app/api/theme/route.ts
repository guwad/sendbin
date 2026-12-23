import { readJson } from "../../body";
import { isTheme } from "../../theme";
import { saveTheme } from "../../theme-store";
import { identity } from "../../../db/runtime";
import { withUser } from "../../space";

/** Saves somebody's colors. The ones everybody starts with belong to the branding. */
export async function PUT(req: Request) {
  const user = await identity(req.headers);
  if (!user) return new Response(null, { status: 401 });
  const home = process.env.BETTER_AUTH_URL ? new URL(process.env.BETTER_AUTH_URL).origin : "http://" + req.headers.get("host");
  if (req.headers.get("x-host-ui") !== "1" || req.headers.get("origin") !== home) return new Response(null, { status: 403 });
  const data = await readJson(req);
  if (!isTheme(data?.theme)) return new Response(null, { status: 400 });
  withUser(user.id, () => saveTheme(data.theme));
  return new Response(null, { status: 204 });
}
