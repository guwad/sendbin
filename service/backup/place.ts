import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { BucketClient, BucketError, type Bucket } from "../../app/bucket";
import { hiddenName } from "./seal";

/** Where backups go. A folder can be another disk or a network drive. */
export type Destination = { kind: "folder" } | { kind: "bucket"; bucket: Bucket };
export type Place = {
  get(key: string): Promise<AsyncIterable<Uint8Array> | undefined>;
  put(key: string, source: AsyncIterable<Uint8Array>, size: number): Promise<unknown>;
  remove(key: string): Promise<unknown>;
  list(folder: string): AsyncIterable<{ key: string; size: number }>;
  test(): Promise<unknown>;
};

const shelf = () => process.env.HOST_BACKUP_DIR || "/backup";
export function hasFolder() {
  try {
    fs.accessSync(shelf(), fs.constants.W_OK);
    return fs.statSync(shelf()).isDirectory();
  } catch {
    return false;
  }
}

class Folder implements Place {
  constructor(private base: string) {}
  private at = (key: string) => path.join(shelf(), this.base, ...key.split("/"));
  async get(key: string) {
    return fs.existsSync(this.at(key)) ? fs.createReadStream(this.at(key)) : undefined;
  }
  async put(key: string, source: AsyncIterable<Uint8Array>, size: number) {
    const target = this.at(key);
    const tmp = target + "." + randomUUID() + ".part";
    await fs.promises.mkdir(path.dirname(target), { recursive: true });
    try {
      await pipeline(Readable.from(source, { objectMode: false }), fs.createWriteStream(tmp, { mode: 0o600 }));
      if ((await fs.promises.stat(tmp)).size !== size) throw Error("The file changed while it was being saved");
      await fs.promises.rename(tmp, target);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOSPC") throw new BucketError("The backup folder is full.");
      throw error;
    } finally {
      await fs.promises.rm(tmp, { force: true });
    }
  }
  async remove(key: string) {
    await fs.promises.rm(this.at(key), { force: true });
  }
  async *list(folder: string, inside = false): AsyncGenerator<{ key: string; size: number }> {
    const entries = await fs.promises.readdir(this.at(folder), { withFileTypes: true }).catch((error) => {
      // Anything else must not look like an empty folder, or cleaning up would remove backups that are still there.
      if (error.code === "ENOENT" && !inside) return [];
      throw error;
    });
    for (const entry of entries) {
      const key = folder + entry.name;
      if (entry.isDirectory()) yield* this.list(key + "/", true);
      else if (entry.name.endsWith(".part")) {
        // Left behind when a backup was interrupted. A newer one may still be written.
        const { mtimeMs } = await fs.promises.stat(this.at(key)).catch(() => ({ mtimeMs: Date.now() }));
        if (mtimeMs < Date.now() - 86400000) await this.remove(key);
      } else yield { key, size: (await fs.promises.stat(this.at(key))).size };
    }
  }
  async test() {
    if (!hasFolder()) throw new BucketError("The backup folder cannot be written to.");
  }
}

/** Each recovery key has its own folder, so installs that share a place never touch each other's backups. */
export function placeFor(to: Destination, master: Buffer): Place {
  const folder = "host-backup-" + hiddenName(master, "folder").slice(0, 16);
  return to.kind === "folder" ? new Folder(folder) : new BucketClient(to.bucket, folder + "/") as Place;
}
