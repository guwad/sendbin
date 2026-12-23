import fs from "node:fs"
import path from "node:path"
import { Transform } from "node:stream"
import { pipeline } from "node:stream/promises"
import yauzl, { type Entry, type ZipFile } from "yauzl"

/** Splits a relative path, or returns nothing if any part of it could lead somewhere else. */
export function safeParts(name: string) {
  const parts = name.split("/")
  if (!name || name.length > 1000 || parts.length > 30 || /[\\\0]/.test(name)) return
  if (parts.some((part) => !part || part === "." || part === ".." || Buffer.byteLength(part) > 255)) return
  return parts
}

/** Unpacks a ZIP into an empty folder. Stops once it holds more than the given room. */
export async function unzip(file: string, target: string, room: { bytes: number; files: number }) {
  const zip = await new Promise<ZipFile>((done, failed) =>
    yauzl.open(file, { lazyEntries: true, autoClose: false }, (error, opened) =>
      error ? failed(Error("That is not a ZIP file, or it is damaged.")) : done(opened),
    ),
  )
  let bytes = 0
  let files = 0
  let entries = 0
  try {
    fs.mkdirSync(target, { recursive: true })
    await new Promise<void>((done, failed) => {
      zip.on("error", () => failed(Error("The ZIP file is damaged.")))
      zip.on("end", done)
      zip.on("entry", (entry: Entry) => {
        unpack(entry).then(() => zip.readEntry(), failed)
      })
      zip.readEntry()
    })
  } finally {
    zip.close()
  }

  async function unpack(entry: Entry) {
    const parts = safeParts(entry.fileName.replace(/\/$/, ""))
    if (!parts) throw Error("The ZIP file contains an unsafe path.")
    // Links inside an archive are skipped, because they can point anywhere.
    if (((entry.externalFileAttributes >>> 16) & 0o170000) === 0o120000) return
    if (parts[0] === "__MACOSX") return
    const place = path.join(target, ...parts)
    if (++entries > 200000) throw Error("There are too many files and folders in it. Split it into smaller ones.")
    if (entry.fileName.endsWith("/")) {
      fs.mkdirSync(place, { recursive: true })
      return
    }
    if (++files > room.files) throw Error("There are more files in it than you have room for.")
    if (entry.isEncrypted()) throw Error("Password-protected ZIP files cannot be imported.")
    fs.mkdirSync(path.dirname(place), { recursive: true })
    const stream = await new Promise<NodeJS.ReadableStream>((ok, no) =>
      zip.openReadStream(entry, (error, opened) => (error ? no(Error("The ZIP file is damaged.")) : ok(opened))),
    )
    await pipeline(
      stream,
      // Counts what really comes out, because a ZIP can claim to be smaller than it is.
      new Transform({
        transform(chunk, _, next) {
          bytes += chunk.length
          next(bytes > room.bytes ? Error("It is larger than the space you have left.") : null, chunk)
        },
      }),
      fs.createWriteStream(place, { flags: "wx" }),
    )
    const time = entry.getLastModDate()
    if (Number.isFinite(time.getTime())) await fs.promises.utimes(place, time, time)
  }
}
