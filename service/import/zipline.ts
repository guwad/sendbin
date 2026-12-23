import { NAME } from "../../app/brand"
import fs from "node:fs"
import path from "node:path"
import { inside, type Person } from "./core"

type Dated = { id: string; createdAt: string }
type Export = {
  versions: { export: string }
  data: {
    users: (Dated & { username: string })[]
    userQuotas?: { userId?: string | null; maxBytes?: string | null; maxFiles?: number | null }[]
    userTags?: { name: string; files: string[]; userId: string }[]
    folders: (Dated & { name: string; public: boolean; userId: string; parentId?: string | null })[]
    urls: (Dated & {
      code: string
      vanity?: string | null
      destination: string
      views: number
      maxViews?: number | null
      password?: string | null
      enabled: boolean
      userId?: string | null
    })[]
    files: (Dated & {
      name: string
      originalName?: string | null
      type: string
      views: number
      maxViews?: number | null
      favorite: boolean
      password?: string | null
      deletesAt?: string | null
      userId: string | null
      folderId?: string | null
    })[]
  }
}

/** Zipline 4: the JSON from Server > Export, and the uploads folder. */
export function readZipline(file: string, uploads: string): Person[] {
  const bundle: Export = JSON.parse(fs.readFileSync(file, "utf8"))
  if (bundle.versions?.export !== "4")
    throw Error("This is not a Zipline 4 export. Update Zipline to version 4 and export again.")
  const { data } = bundle
  return data.users.map((person) => {
    const notes: string[] = []
    const tags = new Map<string, string[]>()
    for (const tag of data.userTags?.filter((row) => row.userId === person.id) ?? [])
      for (const id of tag.files) tags.set(id, [...(tags.get(id) ?? []), tag.name])

    let locked = 0
    const files = data.files
      .filter((row) => row.userId === person.id)
      .flatMap((row) => {
        const source = inside(uploads, row.name)
        if (!source) {
          notes.push("Missing from the uploads folder: " + row.name)
          return []
        }
        if (row.password) locked++
        const title = row.originalName?.trim()
        const same = title && path.extname(title).toLowerCase() === path.extname(row.name).toLowerCase()
        return [{
          id: row.id,
          source,
          name: same ? title : row.name,
          type: row.type,
          time: Date.parse(row.createdAt),
          shared: !row.password && !(row.maxViews && row.views >= row.maxViews),
          star: row.favorite,
          tags: tags.get(row.id),
          folder: row.folderId,
          views: row.views,
          maxViews: row.maxViews,
          expires: row.deletesAt ? Date.parse(row.deletesAt) : null,
          addresses: [row.name],
        }]
      })
    if (locked) notes.push(`${locked} password-protected files become private. Their passwords cannot be moved.`)

    const urls = data.urls.filter((row) => row.userId === person.id)
    const usable = urls.filter((row) => row.enabled && !row.password && !(row.maxViews && row.views >= row.maxViews))
    if (usable.length < urls.length)
      notes.push(`${urls.length - usable.length} short links are off, used up or password-protected and are left out`)
    const folders = data.folders.filter((row) => row.userId === person.id)
    const open = folders.filter((row) => row.public).length
    if (open) notes.push(`${open} folders were public. Share them again from ${NAME}.`)
    const quota = data.userQuotas?.find((row) => row.userId === person.id)
    return {
      name: person.username,
      storageMiB: Number(quota?.maxBytes) > 0 ? Math.ceil(Number(quota!.maxBytes) / 1048576) : null,
      fileLimit: quota?.maxFiles,
      folders: folders.map((row) => ({
        id: row.id, name: row.name, parent: row.parentId, time: Date.parse(row.createdAt),
      })),
      files,
      links: usable.flatMap((row) =>
        [...new Set([row.code, row.vanity].filter(Boolean) as string[])].map((code) => ({
          code, destination: row.destination, clicks: row.views, maxClicks: row.maxViews, time: Date.parse(row.createdAt),
        })),
      ),
      notes,
    }
  })
}
