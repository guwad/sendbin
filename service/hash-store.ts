import { FileStore } from "@tus/file-store";
import { createHash, type Hash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";

/** Hashes chunks as they arrive so a finished upload does not have to be read again. */
export class HashStore extends FileStore {
  private running = new Map<string, { hash: Hash; bytes: number }>();

  async write(...[readable, id, offset]: Parameters<FileStore["write"]>) {
    const known = this.running.get(id);
    this.running.delete(id);
    const state =
      offset === 0 ? { hash: createHash("sha256"), bytes: 0 }
        : known?.bytes === offset ? known : undefined;
    if (!state) return super.write(readable, id, offset);
    async function* tap() {
      for await (const part of readable) {
        state!.hash.update(part);
        state!.bytes += part.length;
        yield part;
      }
    }
    const end = await super.write(Readable.from(tap(), { objectMode: false }), id, offset);
    // A failed or partial write never gets here with matching counts, so finish() rereads the file.
    if (end === state.bytes) this.running.set(id, state);
    return end;
  }

  async remove(id: string) {
    this.running.delete(id);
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
