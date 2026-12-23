import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";

/** Which user's library the current work belongs to. */
type Space = { user: string; dir: string };
const key = Symbol.for("host.space");
const store = globalThis as unknown as Record<symbol, AsyncLocalStorage<Space>>;
const spaces = (store[key] ??= new AsyncLocalStorage<Space>());

/** Moves a file, copying it when the target is on another disk. */
export async function moveFile(from: string, to: string) {
  try {
    await fs.rename(from, to);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EXDEV") throw error;
    await fs.copyFile(from, to);
    await fs.rm(from, { force: true });
  }
}

/** Files shared by the whole installation, such as upload rules. */
export function instanceDir() {
  return process.env.HOST_DATABASE_URL ? ".private-library" : ".library";
}

export function userDir(user: string) {
  if (!user) throw Error("Missing library user");
  return process.env.HOST_DATABASE_URL
    ? instanceDir() + "/" + createHash("sha256").update(user).digest("hex")
    : instanceDir();
}

export function withUser<T>(user: string, work: () => T): T {
  return spaces.run({ user, dir: userDir(user) }, work);
}

/** Libraries of deleted accounts. An upload still running must not bring one back. */
const closed = new Set<string>();
export function closeLibrary(dir: string, value = true) {
  if (value) closed.add(dir);
  else closed.delete(dir);
}

/** Throws rather than guessing, so a missing user can never open somebody else's files. */
export function settingsDir() {
  if (!process.env.HOST_DATABASE_URL) return instanceDir();
  const space = spaces.getStore();
  if (!space) throw Error("No library selected");
  if (closed.has(space.dir)) throw Error("Library is closed");
  return space.dir;
}

export function currentUser() {
  const user = spaces.getStore()?.user;
  if (!user) throw Error("No library user selected");
  return user;
}
