import { sharePage } from "../../share-page"
import { withUser } from "../../space"
import { identity } from "../../../db/runtime"

import { notFound } from "next/navigation"
import { GET as library } from "../../api/library/route"
export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {

  const profile = await identity(req.headers)
  if (!profile) notFound()
  const r = await library(
    new Request("http://localhost/api/library", { headers: req.headers }),
  )
  if (!r.ok) notFound()
  const { id } = await params
  const f = (await r.json()).find((v: { id: string }) => v.id === id)
  if (!f || f.trash || f.type === "folder") notFound()
  return withUser(profile.id, () => sharePage(
    f,
    "/api/library?id=" + encodeURIComponent(id),
  ))
}
