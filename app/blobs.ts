import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { BucketClient, type Bucket } from "./bucket.ts";
import { instanceDir } from "./space.ts";

/** Where stored data belongs. Without this file everything stays on this disk. */
export type StorageSettings = { target: "bucket" | "disk"; bucket: Bucket; prefix: string };

const file = () => path.join(instanceDir(), "storage.json");
export function storageSettings(): StorageSettings | undefined {
  try {
    return JSON.parse(fs.readFileSync(file(), "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}
/** Holds a secret key, so only Host's own account can read it. */
export function savePrivate(name: string, value: object | null) {
  const target = path.join(instanceDir(), name);
  if (!value) return fs.rmSync(target, { force: true });
  fs.mkdirSync(instanceDir(), { recursive: true });
  fs.writeFileSync(target + ".tmp", JSON.stringify(value), { mode: 0o600 });
  fs.renameSync(target + ".tmp", target);
}
export const saveStorage = (settings: StorageSettings | null) => savePrivate("storage.json", settings);

export function bucketFor(settings = storageSettings()) {
  return settings && new BucketClient(settings.bucket, settings.prefix);
}
/** A library folder and a checksum name the same data on disk and in the bucket. */
export const remoteKey = (dir: string, blob: string) => "files/" + path.basename(dir) + "/" + blob;

/** Opens stored data wherever it is. This disk first, because new uploads start here. */
export async function openBlob(
  dir: string,
  blob: string,
  range?: { start: number; end: number },
): Promise<ReadableStream<Uint8Array> | undefined> {
  try {
    const handle = await fs.promises.open(path.join(dir, blob));
    return Readable.toWeb(handle.createReadStream(range)) as ReadableStream<Uint8Array>;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  if (!/^[a-f0-9]{64}$/.test(blob)) return undefined;
  return bucketFor()?.get(remoteKey(dir, blob), range);
}
