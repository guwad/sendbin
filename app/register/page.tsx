import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { policy } from "../api/library/storage";
import Invite from "../invite/[token]/invite";
import { needsSetup } from "../../db/first-run";
import { identity } from "../../db/runtime";

export const dynamic = "force-dynamic";

export default async function Page() {
  if (await identity(await headers())) redirect("/dashboard");
  if (await needsSetup()) redirect("/setup");
  const mode = process.env.HOST_DATABASE_URL ? policy().signup : "invite";
  if (mode === "invite") redirect("/login");
  return <Invite token="" link={{ reset: false, email: null }} open={mode} />;
}
