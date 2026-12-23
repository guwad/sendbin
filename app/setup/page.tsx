import { redirect } from "next/navigation"
import { announceCode, needsSetup } from "../../db/first-run"
import Setup from "./setup"

export const dynamic = "force-dynamic"

export default async function Page() {
  if (!(await needsSetup())) redirect("/login")
  announceCode()
  return <Setup />
}
