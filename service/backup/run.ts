import { NAME } from "../../app/brand";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGunzip, createGzip } from "node:zlib";
import { openBlob } from "../../app/blobs";
import { BucketError } from "../../app/bucket";
import { instanceDir, userDir } from "../../app/space";
import { storedBlobs } from "../../db/remote";
import { database } from "../../db/runtime";
import { user } from "../../db/schema";
import type { Place } from "./place";
import { hiddenName, open, seal, sealedSize } from "./seal";
import { dumpTables, loadTables, schemaLevel } from "./tables";

/**
 * files/      every stored file once, whichever backups it belongs to
 * snapshots/  one folder per backup, with the database and a list of its files
 */
type Manifest = {
  version: 1;
  level: number;
  secret: string;
  files: [library: string, blob: string, size: number][];
  settings: Record<string, string>;
};
export type Progress = { done: number; total: number; bytes: number };
export class RestoreError extends Error {}

const HASH = /^[a-f0-9]{64}$/;
const STAMP = /^\d{8}T\d{6}Z$/;
const nameOf = (library: string, blob: string) => library + "/" + blob;
const fileKey = (master: Buffer, name: string) => {
  const hidden = hiddenName(master, name);
  return "files/" + hidden.slice(0, 2) + "/" + hidden;
};

async function each<T>(list: T[], work: (item: T) => Promise<unknown>) {
  let next = 0;
  let failed = false;
  const lane = async () => {
    while (next < list.length && !failed)
      try {
        await work(list[next++]);
      } catch (error) {
        failed = true;
        throw error;
      }
  };
  const results = await Promise.allSettled([lane(), lane(), lane()]);
  for (const result of results) if (result.status === "rejected") throw result.reason;
}

async function read(place: Place, master: Buffer, key: string) {
  const source = await place.get(key);
  return source && open(master, key, source);
}
async function readManifest(place: Place, master: Buffer, stamp: string) {
  const source = await read(place, master, `snapshots/${stamp}/index`);
  if (!source) return undefined;
  const parts = [];
  for await (const part of source) parts.push(part);
  return JSON.parse(Buffer.concat(parts).toString()) as Manifest;
}
/** Finished backups, newest first. The list of files is written last, so half a backup never counts. */
export async function snapshots(place: Place) {
  const found: string[] = [];
  for await (const { key } of place.list("snapshots/")) {
    const [, stamp, part] = key.split("/");
    if (part === "index" && STAMP.test(stamp)) found.push(stamp);
  }
  return found.sort().reverse();
}
export const stampTime = (stamp: string) =>
  Date.parse(stamp.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, "$1-$2-$3T$4:$5:$6Z"));

/** Settings that are not in the database. */
function settingsFiles(libraries: string[]) {
  const found: Record<string, string> = {};
  for (const name of ["rules.json", "theme.json", "brand.json", "brand-logo.png", "embed-defaults.json", ...libraries.flatMap((dir) => [dir + "/embed.json", dir + "/theme.json", dir + "/avatar.webp"])])
    try {
      found[name] = fs.readFileSync(path.join(instanceDir(), name)).toString("base64");
    } catch {}
  return found;
}

export async function backUp(place: Place, master: Buffer, keep: number, progress: Progress) {
  const have = new Map<string, number>();
  for await (const { key, size } of place.list("files/")) have.set(key, size);
  const missing = new Set<string>();
  let added = 0;
  const copy = async () => {
    const rows = (await storedBlobs()).map(({ owner, blob, size }) => ({ library: path.basename(userDir(owner)), blob, size }));
    Object.assign(progress, { done: 0, total: rows.length });
    await each(rows, async ({ library, blob, size }) => {
      const name = nameOf(library, blob);
      const key = fileKey(master, name);
      if (have.get(key) !== sealedSize(size) && !missing.has(name)) {
        const source = size ? await openBlob(path.resolve(instanceDir(), library), blob) : new Response("").body!;
        if (!source) missing.add(name);
        else {
          const hash = createHash("sha256");
          let bytes = 0;
          const checked = async function* () {
            for await (const chunk of source as unknown as AsyncIterable<Uint8Array>) {
              hash.update(chunk);
              bytes += chunk.length;
              yield chunk;
            }
          };
          const saved = await place.put(key, seal(master, name, checked()), sealedSize(size)).then(() => true, (error) => {
            if (bytes !== size && !(error instanceof BucketError)) return false;
            throw error;
          });
          if (saved && hash.digest("hex") === blob) {
            have.set(key, sealedSize(size));
            added += size;
          } else {
            // Never replaces a good copy in an older backup, because that one would have been found above.
            missing.add(name);
            await place.remove(key);
          }
        }
      }
      progress.done++;
    });
    return rows;
  };

  const stamp = new Date().toISOString().replace(/[-:]|\.\d+/g, "");
  const tmp = path.join(instanceDir(), ".backup-" + randomUUID());
  const root = `snapshots/${stamp}/`;
  try {
    const before = await copy();
    await pipeline(Readable.from(dumpTables(), { objectMode: false }), createGzip(), fs.createWriteStream(tmp, { mode: 0o600 }));
    // Files that were added while the first round was running.
    const after = await copy();
    const size = (await fs.promises.stat(tmp)).size;
    await place.put(root + "data", seal(master, root + "data", fs.createReadStream(tmp)), sealedSize(size));
    const files = new Map([...before, ...after].map((row) => [nameOf(row.library, row.blob), row]));
    for (const name of missing) files.delete(name);
    // Everybody, because people without files have settings too.
    const people = await database().select({ id: user.id }).from(user);
    const manifest: Manifest = {
      version: 1,
      level: schemaLevel(),
      secret: process.env.BETTER_AUTH_SECRET!,
      files: [...files.values()].map((row) => [row.library, row.blob, row.size]),
      settings: settingsFiles(people.map(({ id }) => path.basename(userDir(id)))),
    };
    const body = Buffer.from(JSON.stringify(manifest));
    await place.put(root + "index", seal(master, root + "index", Readable.from([body])), sealedSize(body.length));
    await prune(place, master, keep, stamp);
    return {
      added,
      files: files.size,
      bytes: [...files.values()].reduce((sum, row) => sum + row.size, 0),
      // Only what is still in a library counts. The rest was deleted in the meantime.
      missing: after.filter((row) => missing.has(nameOf(row.library, row.blob))).length,
      snapshots: await snapshots(place),
    };
  } finally {
    await fs.promises.rm(tmp, { force: true });
  }
}

/** Removes old backups, then files that no remaining backup needs. */
async function prune(place: Place, master: Buffer, keep: number, latest: string) {
  const found = await snapshots(place);
  // A place that is away for a moment can look empty. Everything in it would count as old.
  if (!found.includes(latest)) throw Error("The new backup is not listed");
  const kept = new Set(found.slice(0, keep));
  const old: string[] = [];
  for await (const { key } of place.list("snapshots/")) if (!kept.has(key.split("/")[1])) old.push(key);
  if (!old.length) return;
  const needed = new Set<string>();
  for (const stamp of kept) {
    const manifest = await readManifest(place, master, stamp);
    if (!manifest) throw Error("A backup disappeared");
    for (const [library, blob] of manifest.files) needed.add(fileKey(master, nameOf(library, blob)));
  }
  // The list goes first, so a backup that is only partly removed is never offered.
  for (const key of old.sort().reverse()) await place.remove(key);
  const unused: string[] = [];
  for await (const { key } of place.list("files/")) if (!needed.has(key)) unused.push(key);
  await each(unused, (key) => place.remove(key));
}

/** Rebuilds an install without accounts from a backup. Safe to run again after an interruption. */
export async function restore(place: Place, master: Buffer, stamp: string, progress: Progress) {
  if (!STAMP.test(stamp)) throw new RestoreError("Choose a backup.");
  const manifest = await readManifest(place, master, stamp);
  if (!manifest) throw new RestoreError("That backup is not there any more.");
  if (manifest.version !== 1 || manifest.level > schemaLevel())
    throw new RestoreError(`This backup was made by a newer version. Update ${NAME} first.`);
  const root = path.resolve(instanceDir());
  await fs.promises.mkdir(root, { recursive: true });
  const files = manifest.files.filter(([library, blob]) => HASH.test(library) && HASH.test(blob));
  const wanted = files.filter(([library, blob]) => !fs.existsSync(path.join(root, library, blob)));
  const space = await fs.promises.statfs(root);
  const need = wanted.reduce((sum, [, , size]) => sum + size, 0) + 1073741824;
  if (space.bavail * space.bsize < need)
    throw new RestoreError(`This server needs ${Math.ceil(need / 1073741824)} GB of free space for this backup.`);
  Object.assign(progress, { done: files.length - wanted.length, total: files.length, bytes: 0 });

  await each(wanted, async ([library, blob]) => {
    const name = nameOf(library, blob);
    const source = await place.get(fileKey(master, name));
    if (!source) throw new RestoreError("A file is missing from this backup. Try an older one.");
    await fs.promises.mkdir(path.join(root, library), { recursive: true });
    const tmp = path.join(root, library, randomUUID() + ".part");
    const hash = createHash("sha256");
    try {
      await pipeline(
        Readable.from(open(master, name, source), { objectMode: false }),
        new Transform({
          transform(chunk, _, done) {
            hash.update(chunk);
            progress.bytes += chunk.length;
            done(null, chunk);
          },
        }),
        fs.createWriteStream(tmp),
      );
      if (hash.digest("hex") !== blob) throw new RestoreError("A file in this backup is damaged. Try an older one.");
      await fs.promises.rename(tmp, path.join(root, library, blob));
    } finally {
      await fs.promises.rm(tmp, { force: true });
    }
    progress.done++;
  });

  for (const [name, value] of Object.entries(manifest.settings)) {
    if (!/^(rules\.json|theme\.json|brand\.json|brand-logo\.png|embed-defaults\.json|[a-f0-9]{64}\/(embed\.json|theme\.json|avatar\.webp))$/.test(name)) continue;
    await fs.promises.mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await fs.promises.writeFile(path.join(root, name), Buffer.from(value, "base64"));
  }
  const data = await read(place, master, `snapshots/${stamp}/data`);
  if (!data) throw new RestoreError("That backup is not complete. Try an older one.");
  // Authenticator codes are locked with this secret. The start script prefers it over the new one.
  await fs.promises.writeFile(path.join(root, "auth-secret"), manifest.secret, { mode: 0o600 });
  try {
    const unzip = createGunzip();
    const feeding = pipeline(Readable.from(data, { objectMode: false }), unzip);
    await Promise.all([feeding, loadTables(unzip, manifest.level)]);
  } catch (error) {
    await fs.promises.rm(path.join(root, "auth-secret"), { force: true });
    throw error;
  }
}
