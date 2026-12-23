import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { removeFile, unshareFile } from "../app/api/library/storage";
import { closeLibrary, instanceDir, userDir, withUser } from "../app/space";
import { database } from "../db/runtime";
import { record } from "../db/events";
import { setGone } from "../db/remote";
import { closeReports } from "../db/reports";
import * as schema from "../db/schema";

const DELETED = ".deleted-";

/** Finishes removals that a restart interrupted. */
export function clearDeleted() {
  if (!process.env.HOST_DATABASE_URL || !fs.existsSync(instanceDir())) return;
  for (const name of fs.readdirSync(instanceDir()))
    if (name.startsWith(DELETED))
      void fs.promises
        .rm(path.join(instanceDir(), name), { recursive: true, force: true })
        .catch((error) => console.error("Could not clear a deleted library", error.code));
}

/** Deletes one file from somebody else's library. Returns an HTTP status. */
export async function removeUserFile(id: string, file: string, actor: string) {
  if (id === actor) return 409;
  const [target] = await database()
    .select({ role: schema.user.role })
    .from(schema.user)
    .where(eq(schema.user.id, id));
  if (!target) return 404;
  if (target.role === "owner") return 409;
  return (await withUser(id, () => removeFile(file, actor))) ? 204 : 404;
}

/** Acts on a reported file. The owner's own files are up to the owner. */
export async function settleReport(id: string, file: string, actor: { id: string; owner: boolean }, action: "link" | "delete") {
  const [target] = await database()
    .select({ role: schema.user.role })
    .from(schema.user)
    .where(eq(schema.user.id, id));
  if (!target) return 404;
  if (target.role === "owner" && !actor.owner) return 409;
  const done = await withUser(id, () => (action === "delete" ? removeFile(file, actor.id) : unshareFile(file, actor.id)));
  if (action === "link") await closeReports(id, file);
  return done ? 204 : 404;
}

/** Deletes an account with every file it owns. Returns an HTTP status. */
export async function removeAccount(id: string, actor: string, uploads: string) {
  if (id === actor) return 409;
  const db = database();
  const [target] = await db
    .select({ role: schema.user.role, name: schema.user.name })
    .from(schema.user)
    .where(eq(schema.user.id, id));
  if (!target) return 404;
  if (target.role === "owner") return 409;

  const dir = userDir(id);
  const trash = path.join(instanceDir(), DELETED + randomUUID());
  closeLibrary(dir);
  const stored = fs.existsSync(dir);
  try {
    if (stored) fs.renameSync(dir, trash);
    await db.delete(schema.user).where(eq(schema.user.id, id));
    await setGone(path.basename(dir));
    await record(db, { user: actor, kind: "account-delete", subject: target.name });
  } catch (error) {
    if (stored && fs.existsSync(trash)) fs.renameSync(trash, dir);
    closeLibrary(dir, false);
    throw error;
  }
  for (const name of await fs.promises.readdir(uploads)) {
    if (!name.endsWith(".json")) continue;
    const info = path.join(uploads, name);
    const upload = await fs.promises
      .readFile(info, "utf8")
      .then(JSON.parse)
      .catch(() => null);
    if (upload?.metadata?.owner !== id) continue;
    await fs.promises.rm(info.slice(0, -5), { force: true });
    await fs.promises.rm(info, { force: true });
  }
  await fs.promises
    .rm(trash, { recursive: true, force: true })
    .catch((error) => console.error("Could not clear a deleted library", error.code));
  return 204;
}
