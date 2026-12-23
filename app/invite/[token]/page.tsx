import type { Metadata } from "next";
import { headers } from "next/headers";
import { findLink } from "../../../db/invites";
import { identity } from "../../../db/runtime";
import Invite from "./invite";

export const dynamic = "force-dynamic";
// The address holds a one-time secret.
export const metadata: Metadata = { referrer: "no-referrer", robots: { index: false, follow: false } };

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const link =
    process.env.HOST_DATABASE_URL && /^[a-zA-Z0-9_-]{43}$/.test(token)
      ? await findLink(token)
      : null;
  const user = link && !link.reset ? await identity(await headers()) : null;
  return <Invite token={token} link={link} signedInAs={user?.name} />;
}
