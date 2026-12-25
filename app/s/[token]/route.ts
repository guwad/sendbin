import { followLink } from "../../../db/links";
import { openPage } from "../../open-share";

export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (process.env.HOST_DATABASE_URL && /^[^.]{1,200}$/.test(token)) {
    const destination = await followLink(token, req.method !== "HEAD");
    if (destination)
      return new Response(null, {
        status: 302,
        headers: { location: destination, "cache-control": "no-store" },
      });
  }
  return openPage(req, token);
}
