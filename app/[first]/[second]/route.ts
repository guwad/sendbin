import { deadLink } from "../../dead-link";
import { oldAddress } from "../../open-share";

/** XBackBone used /USER/CODE, and later /download/CODE. */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ first: string; second: string }> },
) {
  const { first, second } = await params;
  const found =
    first === "download"
      ? await oldAddress(req, second, "download")
      : ((await oldAddress(req, first + "/" + second)) ?? (await oldAddress(req, "*/" + second)));
  return found ?? deadLink(req);
}
