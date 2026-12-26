import { FileStore } from "@tus/file-store";
import { ERRORS } from "@tus/server";
import { createHash, type Hash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { diskFull } from "../app/api/library/storage";

/** How much of a refused chunk is still read, so the sender gets the reason and not a dead connection. */
const LEFTOVER = 128 * 1048576;

/** Hashes chunks as they arrive so a finished upload does not have to be read again. */
export class HashStore extends FileStore {
  private running = new Map<string, { hash: Hash; bytes: number }>();
  private onRemove?: (id: string) => void;
  private kept?: (id: string) => Promise<boolean>;

  constructor(options: ConstructorParameters<typeof FileStore>[0] & {
    onRemove?: (id: string) => void;
    /** Waits until a complete upload was dealt with and says whether it ended up in the library. */
    kept?: (id: string) => Promise<boolean>;
  }) {
    const { onRemove, kept, ...rest } = options;
    super(rest);
    this.onRemove = onRemove;
    this.kept = kept;
  }

  /** The sender takes a complete upload for a saved one. After a restart in between nobody would save it any more. */
  async getUpload(id: string) {
    const upload = await super.getUpload(id);
    if (!this.kept || upload.size === undefined || upload.offset < upload.size) return upload;
    // Saving starts right after the last byte, but not in the same moment.
    await new Promise((next) => setImmediate(next));
    if (await this.kept(id)) return upload;
    await this.remove(id).catch(() => {});
    throw ERRORS.FILE_NO_LONGER_EXISTS;
  }

  async write(...[readable, id, offset]: Parameters<FileStore["write"]>) {
    const known = this.running.get(id);
    this.running.delete(id);
    const state =
      offset === 0 ? { hash: createHash("sha256"), bytes: 0 }
        : known?.bytes === offset ? known : undefined;
    // Checked right away, because chunks can be smaller than the steps in between.
    let sinceCheck = 1048576;
    let full = false;
    async function* tap() {
      let skipped = 0;
      for await (const part of readable) {
        if (full) {
          skipped += part.length;
          if (skipped > LEFTOVER) break;
          continue;
        }
        sinceCheck += part.length;
        if (sinceCheck >= 1048576) {
          sinceCheck = 0;
          if (await diskFull(0)) {
            full = true;
            continue;
          }
        }
        if (state) {
          state.hash.update(part);
          state.bytes += part.length;
        }
        yield part;
      }
    }
    const end = await super.write(Readable.from(tap(), { objectMode: false }), id, offset);
    // Thrown here, because the store replaces errors from inside a write with one of its own.
    if (full) throw Object.assign(new Error("Disk full"), { status_code: 413, body: "disk-full" });
    // A failed or partial write never gets here with matching counts, so finish() rereads the file.
    if (state && end === state.bytes) this.running.set(id, state);
    return end;
  }

  async remove(id: string) {
    this.running.delete(id);
    this.onRemove?.(id);
    return super.remove(id);
  }

  async finish(id: string, size: number) {
    const file = path.join(this.directory, id);
    const state = this.running.get(id);
    this.running.delete(id);
    if ((await fs.promises.stat(file)).size !== size) throw Error("Incomplete upload");
    if (state?.bytes === size) return { path: file, hash: state.hash.digest("hex"), size };
    const hash = createHash("sha256");
    for await (const part of fs.createReadStream(file)) hash.update(part);
    return { path: file, hash: hash.digest("hex"), size };
  }
}
