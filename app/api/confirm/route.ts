import { readJson } from "../../body";
import { eq } from "drizzle-orm";
import { auth, database } from "../../../db/runtime";
import { session } from "../../../db/schema";

/** Wrong passwords per account, because this check does not go through the sign-in limit. */
const misses = new Map<string, { count: number; until: number }>();

/** Listing devices and adding passkeys needs a recent sign-in. The password makes an older one count again. */
export async function POST(req: Request) {
  const instance = auth();
  if (!instance) return new Response(null, { status: 404 });
  if (req.headers.get("x-host-ui") !== "1" || req.headers.get("origin") !== new URL(process.env.BETTER_AUTH_URL!).origin)
    return new Response(null, { status: 403 });
  const current = await instance.api.getSession({ headers: req.headers });
  if (!current || current.user.disabled) return new Response(null, { status: 401 });
  const data = await readJson(req);
  if (typeof data?.password !== "string" || !data.password || data.password.length > 128)
    return new Response(null, { status: 400 });
  const known = misses.get(current.user.id);
  const state = known && known.until > Date.now() ? known : { count: 0, until: Date.now() + 600000 };
  if (state.count >= 5) return new Response(null, { status: 429 });
  // Counted before checking, so many tries at once cannot slip past.
  state.count++;
  misses.set(current.user.id, state);
  try {
    await instance.api.verifyPassword({ headers: req.headers, body: { password: data.password } });
  } catch {
    return new Response(null, { status: 403 });
  }
  misses.delete(current.user.id);
  await database().update(session).set({ createdAt: new Date() }).where(eq(session.id, current.session.id));
  return new Response(null, { status: 204 });
}
