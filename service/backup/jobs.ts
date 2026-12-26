import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { savePrivate } from "../../app/blobs";
import { BucketError, readBucket } from "../../app/bucket";
import { instanceDir } from "../../app/space";
import { needsSetup } from "../../db/first-run";
import { hasFolder, placeFor, type Destination } from "./place";
import { backUp, restore, RestoreError, snapshots, stampTime, type Progress } from "./run";
import { newRecoveryKey, readRecoveryKey, WrongKey } from "./seal";

type Settings = {
  destination: Destination;
  key: string;
  /** Days between backups. Zero turns them off. */
  every: number;
  keep: number;
  last?: { at: number; files: number; bytes: number; added: number; missing: number };
  tried?: number;
  error?: string;
  times?: number[];
};
const FILE = "backup.json";
/** How the last backup went, while that could not be saved. */
let unsaved: Partial<Settings> | undefined;
function settings(): Settings | undefined {
  try {
    return { ...JSON.parse(fs.readFileSync(path.join(instanceDir(), FILE), "utf8")), ...unsaved };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

let running: Progress | undefined;
let work: Promise<void> = Promise.resolve();
const readable = (error: unknown, otherwise: string) =>
  error instanceof BucketError || error instanceof WrongKey || error instanceof RestoreError ? error.message : otherwise;

function start() {
  const chosen = settings();
  if (running || !chosen) return;
  const progress: Progress = (running = { done: 0, total: 0, bytes: 0 });
  work = (async () => {
    let outcome: Partial<Settings>;
    try {
      const master = readRecoveryKey(chosen.key)!;
      const { snapshots: list, ...last } = await backUp(placeFor(chosen.destination, master), master, chosen.keep, progress);
      outcome = { last: { at: Date.now(), ...last }, error: undefined, times: list.map(stampTime) };
    } catch (error) {
      console.error("Backup failed:", (error as Error).message);
      outcome = { error: readable(error, "The backup did not finish. It will be tried again.") };
    }
    // Read again, because the settings may have been changed in the meantime.
    try {
      unsaved = { ...outcome, tried: Date.now() };
      const now = settings();
      if (now) savePrivate(FILE, now);
      unsaved = undefined;
    } catch (error) {
      // A full disk is a likely reason for both. It must not stop the whole server.
      console.error("Could not save how the backup went:", (error as Error).message);
    }
    running = undefined;
  })();
}

/** Starts a backup when one is due. A failed one is tried again after an hour. */
function check() {
  try {
    const chosen = settings();
    if (!chosen?.every || running) return;
    const due = (chosen.last?.at ?? 0) + chosen.every * 86400000 - 300000;
    if (Date.now() >= due && !(chosen.error && Date.now() < (chosen.tried ?? 0) + 3600000)) start();
  } catch (error) {
    // Nobody waits for this, so it would stop the whole server.
    console.error("Could not look for a due backup:", (error as Error).message);
  }
}
export function startBackups() {
  for (const name of fs.existsSync(instanceDir()) ? fs.readdirSync(instanceDir()) : [])
    if (name.startsWith(".backup-")) fs.rmSync(path.join(instanceDir(), name), { force: true });
  const first = setTimeout(check, 60000);
  const timer = setInterval(check, 600000);
  first.unref();
  timer.unref();
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}
export const backupsSettled = () => work;

export function describeBackups() {
  const chosen = settings();
  const folder = hasFolder();
  if (!chosen) return { ready: false, folder };
  const { key: _, tried: _tried, destination, ...rest } = chosen;
  const { secretAccessKey: _secret, ...bucket } = destination.kind === "bucket" ? destination.bucket : ({} as any);
  return {
    ready: true,
    folder,
    kind: destination.kind,
    bucket: destination.kind === "bucket" ? bucket : null,
    ...rest,
    running: running ?? null,
  };
}

const fail = (status: number, message: string) => ({ status, body: { message } as object });
const answer = (extra: object = {}) => ({ status: 200, body: { ...describeBackups(), ...extra } as object });

function destinationOf(data: Record<string, any>, before?: Destination): Destination | undefined {
  if (data.kind === "folder") return hasFolder() ? { kind: "folder" } : undefined;
  const old = before?.kind === "bucket" ? before.bucket.secretAccessKey : undefined;
  const bucket = readBucket({ ...data.bucket, secretAccessKey: data.bucket?.secretAccessKey || old });
  return bucket && { kind: "bucket", bucket };
}

export async function changeBackups(data: Record<string, any>) {
  const chosen = settings();
  if (data.action === "save") {
    const destination = destinationOf(data, chosen?.destination);
    if (!destination) return fail(400, data.kind === "folder" ? "The backup folder is not available." : "Fill in the address, bucket and both keys.");
    if (![0, 1, 7].includes(data.every) || ![3, 7, 14, 30].includes(data.keep)) return fail(400, "Check the schedule.");
    const key = chosen?.key ?? newRecoveryKey();
    try {
      await placeFor(destination, readRecoveryKey(key)!).test();
    } catch (error) {
      return fail(400, readable(error, "That place cannot be used for backups."));
    }
    const { error: _, ...now } = settings() ?? ({} as Partial<Settings>);
    savePrivate(FILE, { ...now, destination, key, every: data.every, keep: data.keep });
    unsaved = undefined;
    return answer(chosen ? {} : { key });
  }
  if (!chosen) return fail(400, "Choose where backups go first.");
  if (data.action === "run") {
    start();
    return answer();
  }
  if (data.action === "key") return answer({ key: chosen.key });
  return fail(400, "That is not possible right now.");
}

/** Restoring only works before there is an account, from the setup page. */
type Restoring = { id: string; progress: Progress; phase: "running" | "done" | "failed"; error?: string };
let restoring: Restoring | undefined;

export async function changeRestore(data: Record<string, any>, finished: () => void) {
  if (!(await needsSetup())) return fail(410, "This install already has accounts.");
  if (restoring?.phase === "running") return fail(409, "A backup is already being restored.");
  const master = readRecoveryKey(data.key);
  if (!master) return fail(400, "That is not a complete recovery key. It has eight groups of four characters.");
  const destination = destinationOf(data);
  if (!destination) return fail(400, data.kind === "folder" ? "The backup folder is not available." : "Fill in the address, bucket and both keys.");
  const place = placeFor(destination, master);
  if (data.action === "find") {
    try {
      const found = await snapshots(place);
      if (!found.length) return fail(404, "No backup was found there for this recovery key.");
      return { status: 200, body: { backups: found.map((stamp) => ({ stamp, at: stampTime(stamp) })) } as object };
    } catch (error) {
      return fail(400, readable(error, "Could not read the backups."));
    }
  }
  if (data.action !== "start" || typeof data.stamp !== "string") return fail(400, "Choose a backup.");
  const job: Restoring = (restoring = { id: randomUUID(), phase: "running", progress: { done: 0, total: 0, bytes: 0 } });
  void restore(place, master, data.stamp, job.progress).then(
    () => {
      job.phase = "done";
      finished();
    },
    (error) => {
      console.error("Restore failed:", (error as Error).message);
      job.phase = "failed";
      job.error = readable(error, "The backup could not be restored. Nothing was lost, so you can try again.");
    },
  );
  return { status: 200, body: { id: job.id } as object };
}
export function restoreProgress(id: string) {
  if (!restoring || restoring.id !== id) return undefined;
  const { phase, error, progress } = restoring;
  return { phase, error, ...progress };
}
