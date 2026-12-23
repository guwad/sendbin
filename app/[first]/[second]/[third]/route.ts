import { deadLink } from "../../../dead-link";
import { oldAddress } from "../../../open-share";

/** XBackBone used /USER/CODE/raw.png and /USER/CODE/download. */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ first: string; second: string; third: string }> },
) {
  const { first, second, third } = await params;
  const kind = third === "download" ? "download" : /^raw(\.[a-z0-9]{1,12})?$/i.test(third) ? "raw" : null;
  const found =
    kind &&
    ((await oldAddress(req, first + "/" + second, kind)) ?? (await oldAddress(req, "*/" + second, kind)));
  return found || deadLink(req);
}
