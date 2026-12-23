import { deadLink } from "../../dead-link";
import { oldAddress } from "../../open-share";

export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  return (await oldAddress(req, (await params).token)) ?? deadLink(req);
}
