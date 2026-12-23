import fs from "node:fs/promises";
import { logoFile } from "../brand-store";

export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  const picture = await fs.readFile(logoFile()).catch(() => null);
  if (!picture) return new Response(null, { status: 302, headers: { location: "/icon.svg", "cache-control": "no-store" } });
  const known = new URL(req.url).searchParams.has("v");
  return new Response(new Uint8Array(picture), {
    headers: {
      "content-type": "image/png",
      "x-content-type-options": "nosniff",
      "cache-control": known ? "public, max-age=31536000, immutable" : "public, max-age=300",
    },
  });
}
