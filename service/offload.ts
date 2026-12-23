import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { bringBack, dropLocal, prepareMove } from "../app/api/library/storage";
import { bucketFor, remoteKey, saveStorage, storageSettings } from "../app/blobs";
import { BucketClient, BucketError, readBucket } from "../app/bucket";
import { instanceDir, userDir, withUser } from "../app/space";
import * as remote from "../db/remote";
import { database } from "../db/runtime";
import { user } from "../db/schema";

/**
 * Uploads always finish on this disk and move to the bucket afterwards. Uploading keeps working
 * when the bucket cannot be reached, and a file is only removed here once the bucket has it.
 */
const state = { busy: false, again: false, error: "", failed: 0 };
let current: Promise<void> = Promise.resolve();
let closed = false;

/** Data that no longer matches its checksum. It stays here rather than spreading the damage. */
const damaged = new Set<string>();
async function intact(file: string, blob: string) {
  const hash = createHash("sha256");
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest("hex") === blob;
}

/** Runs work side by side. Returns false when it stopped because nothing got through. */
async function each<T>(list: T[], work: (item: T) => Promise<unknown>) {
  let next = 0;
  let row = 0;
  let stuck = false;
  const lane = async () => {
    while (next < list.length && !closed && !stuck) {
      const item = list[next++];
      try {
        await work(item);
        row = 0;
      } catch (error) {
        state.failed++;
        state.error = error instanceof BucketError ? error.message : "Some files could not be moved.";
        console.error("Could not move stored data:", (error as Error).message);
        if (++row >= 5) stuck = true;
      }
    }
  };
  await Promise.all([lane(), lane(), lane()]);
  return !stuck;
}

async function send(owner: string, blob: string, type: string) {
  const dir = path.resolve(userDir(owner));
  const library = path.basename(dir);
  const file = path.join(dir, blob);
  const size = (await fs.promises.stat(file).catch(() => null))?.size;
  // Somebody may have switched back to this disk in the meantime.
  if (!size || damaged.has(file) || storageSettings()?.target !== "bucket") return;
  const client = bucketFor()!;
  const key = remoteKey(dir, blob);
  const row = await remote.remoteRow(library, blob);
  if (row?.state === "gone") return;
  if (row?.state !== "stored" || (await client.size(key)) !== size) {
    if (!(await intact(file, blob))) {
      damaged.add(file);
      throw new BucketError("A damaged file was left on this server. Run the storage check to find it.");
    }
    await withUser(owner, () => prepareMove(blob, type));
    await remote.setMoving(library, blob, size);
    await client.put(key, fs.createReadStream(file), size);
    if (!(await remote.setStored(library, blob))) return;
  }
  await withUser(owner, () => dropLocal(blob));
}

async function pass() {
  const settings = storageSettings();
  if (!settings) return;
  const client = bucketFor(settings)!;
  const people = await database().select({ id: user.id }).from(user);
  const owners = new Map(people.map(({ id }) => [path.basename(userDir(id)), id]));

  // Moves that a restart interrupted. They start over while the file is still here.
  for (const row of await remote.rowsIn("moving"))
    if (!fs.existsSync(path.join(instanceDir(), row.library, row.blob)))
      await remote.setGone(row.library, [row.blob]);

  await each(await remote.rowsIn("gone"), async ({ library, blob }) => {
    await client.remove("files/" + library + "/" + blob);
    await remote.forget(library, blob);
  });

  if (settings.target === "bucket") {
    for (const [library, owner] of owners) {
      const names = (await fs.promises.readdir(path.join(instanceDir(), library)).catch(() => []))
        .filter((name) => /^[a-f0-9]{64}$/.test(name));
      for (let i = 0; i < names.length && !closed; i += 500) {
        const types = await remote.blobTypes(owner, names.slice(i, i + 500));
        if (!(await each([...types], ([blob, type]) => send(owner, blob, type)))) return;
      }
    }
    return;
  }
  await each(await remote.rowsIn("stored"), async ({ library, blob, size }) => {
    if (storageSettings()?.target !== "disk") return;
    const owner = owners.get(library);
    if (!owner) return remote.setGone(library, [blob]);
    const disk = await fs.promises.statfs(instanceDir());
    if (disk.bavail * disk.bsize < size + 1073741824)
      throw new BucketError("There is not enough free space on this server.");
    await fs.promises.mkdir(userDir(owner), { recursive: true });
    await withUser(owner, () => bringBack(blob, size));
  });
}

/** Moves whatever is not where it belongs. Runs one at a time. */
export function moveFiles() {
  state.again = true;
  if (state.busy) return current;
  state.busy = true;
  current = (async () => {
    while (state.again && !closed) {
      state.again = false;
      state.failed = 0;
      const before = state.error;
      state.error = "";
      try {
        await pass();
      } catch (error) {
        state.error = before || "Some files could not be moved.";
        console.error("Could not move stored data:", (error as Error).message);
      }
    }
  })().finally(() => { state.busy = false; });
  return current;
}

export function startMoving() {
  closed = false;
  const timer = setInterval(() => { if (storageSettings()) void moveFiles(); }, 20000);
  timer.unref();
  if (storageSettings()) void moveFiles();
  return async () => {
    closed = true;
    clearInterval(timer);
    await current;
  };
}

export async function describeStorage() {
  const settings = storageSettings();
  const [there, all] = [await remote.remoteTotals(), await remote.storedBlobs()];
  const { secretAccessKey: _, ...bucket } = settings?.bucket ?? ({} as Partial<import("../app/bucket").Bucket>);
  return {
    target: settings?.target ?? "disk",
    bucket: settings ? bucket : null,
    moved: there,
    total: { files: all.length, bytes: all.reduce((sum, row) => sum + row.size, 0) },
    busy: state.busy,
    error: state.error,
  };
}

const fail = (status: number, message: string) => ({ status, body: { message } as object });

export async function changeStorage(data: Record<string, any>) {
  const settings = storageSettings();
  const there = await remote.remoteTotals();
  if (data.action === "connect") {
    // The secret is never sent to the browser, so an empty one means it stays the same.
    const bucket = readBucket({ ...data.bucket, secretAccessKey: data.bucket?.secretAccessKey || settings?.bucket.secretAccessKey });
    if (!bucket) return fail(400, "Fill in the address, bucket and both keys.");
    const same = settings && settings.bucket.endpoint === bucket.endpoint && settings.bucket.bucket === bucket.bucket;
    if (settings && !same && there.files)
      return fail(409, "Move your files back to this server before you use another bucket.");
    // Its own folder, so several installs can share a bucket without touching each other's files.
    const prefix = same ? settings.prefix : "host-" + randomBytes(6).toString("hex") + "/";
    try {
      await new BucketClient(bucket, prefix).test();
    } catch (error) {
      if (!(error instanceof BucketError)) throw error;
      return fail(400, error.message);
    }
    saveStorage({ target: "bucket", bucket, prefix });
  } else if (data.action === "disk" && settings) {
    const disk = await fs.promises.statfs(instanceDir());
    if (disk.bavail * disk.bsize < there.bytes + 1073741824)
      return fail(409, "There is not enough free space on this server for all of the files.");
    saveStorage({ ...settings, target: "disk" });
  } else if (data.action === "forget" && settings?.target === "disk") {
    if (there.files || (await remote.rowsIn("gone", 1)).length) return fail(409, "Some files are still in the bucket.");
    saveStorage(null);
  } else return fail(400, "That is not possible right now.");
  void moveFiles();
  return { status: 200, body: (await describeStorage()) as object };
}
