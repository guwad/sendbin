import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import type { Person } from "./core"

const key = (relative: string) =>
  "folder-" + createHash("sha256").update(relative).digest("hex").slice(0, 32)

/** Any folder of files. Folders inside it are kept, and everything starts out private. */
export function readFolder(root: string): Person {
  const person: Person = { name: "", folders: [], files: [], links: [], notes: [] }
  const walk = (relative: string) => {
    for (const entry of fs.readdirSync(path.join(root, relative), { withFileTypes: true })) {
      const child = relative ? relative + "/" + entry.name : entry.name
      const parent = relative ? key(relative) : null
      if (entry.isDirectory()) {
        person.folders.push({
          id: key(child), name: entry.name, parent, time: Math.round(fs.statSync(path.join(root, child)).mtimeMs),
        })
        walk(child)
      } else if (entry.isFile()) {
        const info = fs.statSync(path.join(root, child))
        person.files.push({
          // Size and date too, so a different file with the same name is not skipped.
          id: key([child, info.size, Math.round(info.mtimeMs / 1000)].join("|")),
          source: path.join(root, child),
          name: entry.name,
          time: Math.round(info.mtimeMs),
          shared: false,
          folder: parent,
        })
      } else person.notes.push("Left out because it is not a normal file: " + child)
    }
  }
  walk("")
  return person
}

/** Splits CSV text, including quoted fields that contain commas, quotes or line breaks. */
export function parseCsv(text: string) {
  const rows: string[][] = [[]]
  let field = ""
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c !== '"') field += c
      else if (text[i + 1] === '"') field += text[++i]
      else quoted = false
    } else if (c === '"' && !field) quoted = true
    else if (c === "," || c === "\n") {
      rows.at(-1)!.push(field.trim())
      field = ""
      if (c === "\n") rows.push([])
    } else field += c
  }
  rows.at(-1)!.push(field.trim())
  return rows.filter((row) => row.some(Boolean))
}

const COLUMNS = {
  code: ["keyword", "code", "slug", "shortcode", "short code", "alias", "short url", "shorturl"],
  destination: ["url", "destination", "long url", "longurl", "original url", "target", "link"],
  clicks: ["clicks", "visits", "visit count", "views", "hits"],
}

/** Short links from a CSV with a heading row, such as an export from YOURLS or Shlink. */
export function readLinks(file: string): Person {
  if (fs.statSync(file).size > 5242880) throw Error("That list is larger than 5 MB. Split it into smaller ones.")
  const [heading = [], ...rows] = parseCsv(fs.readFileSync(file, "utf8").replace(/^﻿/, ""))
  const names = heading.map((name) => name.toLowerCase())
  const column = (kind: keyof typeof COLUMNS) =>
    COLUMNS[kind].map((name) => names.indexOf(name)).find((index) => index >= 0) ?? -1
  const [code, destination, clicks] = [column("code"), column("destination"), column("clicks")]
  if (code < 0 || destination < 0)
    throw Error("The first line needs a column called code (or keyword, slug) and one called url (or destination).")
  return {
    name: "",
    folders: [],
    files: [],
    links: rows.map((row) => ({
      // Some exports give the whole short address. Only its last part is the code.
      code: (row[code] ?? "").split(/[?#]/, 1)[0].split("/").filter(Boolean).pop() ?? "",
      destination: row[destination] ?? "",
      clicks: Math.max(0, Number.parseInt(row[clicks] ?? "", 10) || 0),
    })),
    notes: [],
  }
}
