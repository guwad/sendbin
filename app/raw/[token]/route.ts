import { oldAddress, openRaw } from "../../open-share";

export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return (await oldAddress(req, token, "raw")) ?? openRaw(req, token);
}
