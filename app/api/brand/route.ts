import sharp from "sharp";
import { readJson } from "../../body";
import { loadBrand, saveBrand } from "../../brand-store";
import { isSharedEmbed } from "../../embed";
import { saveSharedEmbed, sharedEmbed } from "../../preferences";
import { withUser } from "../../space";
import { isTheme } from "../../theme";
import { pickedTheme, saveSharedTheme, sharedTheme } from "../../theme-store";
import { record } from "../../../db/events";
import { database, forgetAuth, identity } from "../../../db/runtime";

/** Letters, numbers and signs from any language, but nothing invisible. */
const clean = (value: unknown, max: number) =>
  typeof value === "string" && value.trim().length <= max && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value.trim()) ? value.trim() : undefined;

const current = (user: string) => ({ ...loadBrand(), theme: sharedTheme(), embed: sharedEmbed(), ownColors: withUser(user, pickedTheme) });

export async function GET(req: Request) {
  const user = await identity(req.headers);
  if (!user) return new Response(null, { status: 401 });
  return user.admin ? Response.json(current(user.id)) : new Response(null, { status: 403 });
}
export async function PUT(req: Request) {
  const user = await identity(req.headers);
  if (!user) return new Response(null, { status: 401 });
  const home = process.env.BETTER_AUTH_URL ? new URL(process.env.BETTER_AUTH_URL).origin : "http://" + req.headers.get("host");
  if (!user.admin || req.headers.get("x-host-ui") !== "1" || req.headers.get("origin") !== home) return new Response(null, { status: 403 });
  const data = await readJson(req, 700000);
  const name = clean(data?.name, 40);
  const message = clean(data?.message, 160);
  if (name === undefined || message === undefined || (data.theme !== undefined && !isTheme(data.theme)) || (data.embed !== undefined && !isSharedEmbed(data.embed))) return new Response(null, { status: 400 });
  let logo: Buffer | null | undefined = data.logo === null ? null : undefined;
  if (typeof data.logo === "string") {
    const picture = data.logo.match(/^data:image\/(?:png|webp|jpeg);base64,([a-zA-Z0-9+/=]+)$/)?.[1];
    if (!picture) return new Response(null, { status: 400 });
    try {
      // Drawn again here, so only a plain picture is ever stored and served.
      logo = await sharp(Buffer.from(picture, "base64"), { limitInputPixels: 1024 * 1024 })
        .resize(256, 256, { fit: "contain", background: "#0000" })
        .png()
        .toBuffer();
    } catch {
      return new Response(null, { status: 400 });
    }
  }
  const saved = saveBrand(name, message, logo);
  if (data.theme) saveSharedTheme(data.theme);
  if (data.embed) saveSharedEmbed(data.embed);
  // Two-factor codes and passkeys carry the name too.
  forgetAuth();
  if (!user.demo) await record(database(), { user: user.id, kind: "brand", subject: saved.name });
  return Response.json(current(user.id));
}
