import path from "node:path";
import { brandSlug } from "../../brand";
import { loadBrand } from "../../brand-store";
import { Readable } from "node:stream";
import { ZipFile } from "yazl";
import { record } from "../../../db/events";
import { database, identity } from "../../../db/runtime";
import { openBlob } from "../../blobs";
import { settingsDir, withUser } from "../../space";
import { inventory } from "../library/storage";

function safeName(value: string) {
  const name = value.normalize("NFC").replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").replace(/[. ]+$/, "") || "_";
  return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name) ? "_" + name : name;
}

export async function GET(req: Request) {
  const owner = await identity(req.headers);
  if (!owner || owner.demo) return new Response(null, { status: 401 });

  await record(database(), { user: owner.id, kind: "export" });
  return withUser(owner.id, archive);
}

async function archive() {
  // Files open later, while the ZIP streams.
  const dir = settingsDir();
  const items = await inventory();
  const children = new Map<string, typeof items>();
  for (const item of items) {
    if (item.trash) continue;
    const group = children.get(item.parent) ?? [];
    group.push(item);
    children.set(item.parent, group);
  }
  const zip = new ZipFile();
  const output = zip.outputStream as Readable;
  let current: Readable | undefined;
  zip.on("error", (err) => output.destroy(err));
  output.once("close", () => current?.destroy());
  const manifest = [];
  const queue = [{ id: "root", prefix: "Files/" }];
  while (queue.length) {
    const { id, prefix } = queue.pop()!;
    const used = new Set<string>();
    // Where numbering goes on, so thousands of files with one name do not start at 2 every time.
    const numbers = new Map<string, number>();
    for (const item of children.get(id) ?? []) {
      const name = safeName(item.name);
      const ext = path.extname(name);
      let entry = name;
      let number = numbers.get(name.toLowerCase()) ?? 2;
      for (; used.has(entry.toLowerCase()); number++) {
        entry = name.slice(0, name.length - ext.length) + " (" + number + ")" + ext;
      }
      numbers.set(name.toLowerCase(), number);
      used.add(entry.toLowerCase());
      const destination = prefix + entry;
      const mtime = new Date(item.time);
      if (item.type === "folder") {
        zip.addEmptyDirectory(destination, { mtime });
        queue.push({ id: item.id, prefix: destination + "/" });
      } else {
        const hash = item.sha256;
        if (!hash || !/^[a-f0-9]{64}$/.test(hash)) {
          output.destroy();
          return new Response("Missing file data", { status: 409 });
        }
        zip.addReadStreamLazy(destination, { mtime, compress: false, size: item.size }, (open) => {
          if (output.destroyed) return;
          void openBlob(dir, hash).then((found) => {
            if (!found) throw Error("Missing file data");
            current = Readable.fromWeb(found as Parameters<typeof Readable.fromWeb>[0]);
            if (output.destroyed) return void current.destroy();
            current.on("error", (err) => output.destroy(err));
            open(null, current);
          }).catch((err) => output.destroy(err));
        });
      }
      manifest.push({ ...item, path: destination });
    }
  }
  zip.addBuffer(Buffer.from(JSON.stringify(manifest, null, 2)), "manifest.json");
  zip.end();
  return new Response(Readable.toWeb(output) as ReadableStream, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${(loadBrand(), brandSlug())}-${new Date().toISOString().slice(0, 10)}.zip"`,
      "Cache-Control": "private, no-store",
    },
  });
}
