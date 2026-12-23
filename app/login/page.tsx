import { headers } from "next/headers"
import { redirect } from "next/navigation"
import { auth, identity, providers } from "../../db/runtime"
import { needsSetup } from "../../db/first-run"
import { policy } from "../api/library/storage"
import Login from "./login"
export const dynamic = "force-dynamic"
export default async function SignIn() {
  if (await identity(await headers())) redirect("/dashboard")
  if (await needsSetup()) redirect("/setup")
  return <Login signup={!!auth() && policy().signup !== "invite"} enabled={!!auth()} providers={Object.keys(providers())} />
}
