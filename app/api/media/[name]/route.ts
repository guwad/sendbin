import { deadLink } from "../../../dead-link";
import { oldAddress } from "../../../open-share";

/** Chibisafe served files here. */
export async function GET(req: Request, { params }: { params: Promise<{ name: string }> }) {
  return (await oldAddress(req, (await params).name)) ?? deadLink(req);
}
