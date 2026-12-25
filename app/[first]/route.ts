import { deadLink } from "../dead-link";
import { followLink } from "../../db/links";
import { oldAddress } from "../open-share";

/** Addresses from other services that lived at the top of the site. Everything else is a 404. */
export async function GET(req: Request, { params }: { params: Promise<{ first: string }> }) {
  const { first } = await params;
  const page = await oldAddress(req, first);
  if (page) return page;
  const destination = process.env.HOST_DATABASE_URL && (await followLink(first, req.method !== "HEAD"));
  return destination
    ? new Response(null, { status: 302, headers: { location: destination, "cache-control": "no-store" } })
    : deadLink(req);
}
