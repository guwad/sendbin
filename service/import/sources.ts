import type { Person } from "./core"
import fs from "node:fs"
import path from "node:path"
import { readFolder, readLinks } from "./plain"
import { readChibisafe, readXBackBone } from "./sqlite"
import { readZipline } from "./zipline"

export type Service = "zipline" | "xbackbone" | "chibisafe" | "zip" | "folder" | "links"

/** What each service needs: an export or database file, a folder of files, or both. */
export const needs: Record<Service, { source: boolean; folder: boolean }> = {
  zipline: { source: true, folder: true },
  xbackbone: { source: true, folder: true },
  chibisafe: { source: true, folder: true },
  zip: { source: true, folder: false },
  folder: { source: false, folder: true },
  links: { source: true, folder: false },
}

export function readSource(service: Service, file: string, folder: string): Person[] {
  if (service === "zipline") return readZipline(file, folder)
  if (service === "xbackbone") return readXBackBone(file, folder)
  if (service === "chibisafe") return readChibisafe(file, folder)
  if (service === "links") return [readLinks(file)]
  // Host's own export keeps everything in a Files folder, beside a list of what was in it.
  const files = path.join(folder, "Files")
  const ours = service === "zip" && fs.existsSync(path.join(folder, "manifest.json")) && fs.existsSync(files)
  return [readFolder(ours ? files : folder)]
}
