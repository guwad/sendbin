import { readJson } from "../../body";
import sharp from "sharp";
import { identity } from "../../../db/runtime";
import fs from "node:fs";
import { withUser } from "../../space";
import { preferences, savePreferences, settingsDir, sharedEmbed, standardSite } from "../../preferences";
import { sharedTheme } from "../../theme-store";
export async function GET(req: Request) {
  const user = await identity(req.headers);
  if (!user) return new Response(null, { status: 401 });
  // "standard" is what resetting a section goes back to.
  return Response.json({ ...withUser(user.id, preferences), standard: { ...sharedEmbed(), site: standardSite(), theme: sharedTheme() } });
}
export async function PUT(req: Request) {
  const user = await identity(req.headers);
  if (!user) return new Response(null, { status: 401 });
  return withUser(user.id, () => update(req));
}
async function update(req: Request) {
  if (
    req.headers.get("x-host-ui") !== "1" ||
    (process.env.BETTER_AUTH_URL
      ? req.headers.get("origin") !==
        new URL(process.env.BETTER_AUTH_URL).origin
      : !/^https?:\/\/(host\.localhost|localhost|127\.0\.0\.1)(:\d+)?$/.test(
          req.headers.get("origin") || "",
        ) || new URL(req.headers.get("origin")!).host !== req.headers.get("host"))
  )
    return new Response(null, { status: 403 });
  const {
    avatar,
    site,
    title,
    description,
    color,
    media,
    enabled = true,
    showMime = false,
    previewText = true,
    viewCaption = "",
    captionAlign = "left",
    publicUploads,
  } = (await readJson(req, 400000)) ?? {};
  if (
    (publicUploads !== undefined && typeof publicUploads !== "boolean") ||
    typeof showMime !== "boolean" ||
    typeof previewText !== "boolean" ||
    typeof viewCaption !== "string" || viewCaption.length > 240 ||
    !["left", "center", "right"].includes(captionAlign) ||
    typeof enabled !== "boolean" ||
    typeof site !== "string" ||
    site.length > 50 ||
    typeof title !== "string" ||
    !title.trim() ||
    title.length > 150 ||
    typeof description !== "string" ||
    description.length > 300 ||
    typeof color !== "string" ||
    !/^#[a-f0-9]{6}$/i.test(color) ||
    typeof media !== "boolean"
  )
    return new Response(null, { status: 400 });
  fs.mkdirSync(settingsDir(), { recursive: true });
  const avatarPath = settingsDir() + "/avatar.webp";
  if (avatar === null) fs.rmSync(avatarPath, { force: true });
  else if (avatar !== undefined) {
    if (
      typeof avatar !== "string" ||
      avatar.length > 300000 ||
      !avatar.startsWith("data:image/webp;base64,")
    )
      return new Response(null, { status: 400 });
    try {
      const image = sharp(Buffer.from(avatar.split(",")[1], "base64"), {
        limitInputPixels: 512 * 512,
      });
      if ((await image.metadata()).format !== "webp")
        return new Response(null, { status: 400 });
      await image
        .resize(192, 192)
        .webp({ quality: 90 })
        .toFile(avatarPath + ".tmp");
      fs.renameSync(avatarPath + ".tmp", avatarPath);
    } catch {
      return new Response(null, { status: 400 });
    }
  }
  savePreferences({
    site, title, description, color, media, enabled,
    showMime, previewText, viewCaption, captionAlign,
    publicUploads,
  });
  return GET(req);
}
