import { readJson } from "../../body";
import { and, asc, eq, gt, isNull } from "drizzle-orm";
import { auth, database, identity } from "../../../db/runtime";
import { createLink } from "../../../db/invites";
import { invites, twoFactor, user } from "../../../db/schema";
import { record, type Kind } from "../../../db/events";
import { limitsOf } from "../../../db/limits";
import { policy } from "../library/storage";
import { savePrivate } from "../../blobs";
import { searchItems, usageOf } from "../../../db/items";

const json = (body: unknown) =>
  Response.json(body, { headers: { "cache-control": "private, no-store" } });
const status = (code: number) => new Response(null, { status: code });

async function administrator(req: Request) {
  const actor = await identity(req.headers);
  if (!actor || actor.demo) return status(401);
  if (!actor.admin) return status(403);
  if (
    req.method !== "GET" &&
    (req.headers.get("x-host-ui") !== "1" ||
      req.headers.get("origin") !== new URL(process.env.BETTER_AUTH_URL!).origin)
  )
    return status(403);
  return actor;
}

/** Links an administrator handed out end with their access. */
const dropLinks = (id: string) =>
  database().delete(invites).where(and(eq(invites.createdBy, id), isNull(invites.usedAt)));

export async function GET(req: Request) {
  const actor = await administrator(req);
  if (actor instanceof Response) return actor;
  const query = new URL(req.url).searchParams;
  const viewed = query.get("files");
  const db = database();
  if (viewed) {
    const [target] = await db.select({ role: user.role }).from(user).where(eq(user.id, viewed));
    if (!target) return status(404);
    if (target.role === "owner" && viewed !== actor.id) return status(409);
    return json(await searchItems(viewed, (query.get("q") || "").trim().slice(0, 100)));
  }
  const people = await db.select().from(user).orderBy(asc(user.createdAt));
  const used = await usageOf();
  const pending = await db
    .select({ id: invites.id, role: invites.role, expiresAt: invites.expiresAt })
    .from(invites)
    .where(
      and(isNull(invites.userId), isNull(invites.usedAt), gt(invites.expiresAt, new Date())),
    )
    .orderBy(asc(invites.createdAt));
  return json({
    users: people.map((row) => ({
      id: row.id,
      name: row.name,
      email: row.email,
      admin: row.role !== "user",
      disabled: row.disabled,
      pending: row.pending,
      twoFactor: row.twoFactorEnabled,
      createdAt: row.createdAt,
      owner: row.role === "owner",
      storageLimit: row.storageLimit,
      fileLimit: row.fileLimit,
      limits: limitsOf(row),
      self: row.id === actor.id,
      ...(used.get(row.id) ?? { files: 0, bytes: 0 }),
    })),
    invites: pending,
    signup: policy().signup,
    unlimited: !policy().storage,
  });
}

export async function POST(req: Request) {
  const actor = await administrator(req);
  if (actor instanceof Response) return actor;
  const { action, id, role, days, value, storage, files } = (await readJson(req)) ?? {};
  const db = database();
  const note = (kind: Kind, subject?: string, about = actor.id) => record(db, { user: about, actor: actor.id, kind, subject });
  if (action === "invite") {
    if (!["user", "admin"].includes(role) || ![1, 7, 30].includes(days)) return status(400);
    await note("invite", role === "admin" ? "Administrator" : "Member");
    return json({ url: await createLink({ createdBy: actor.id, role, days }) });
  }
  if (action === "signup") {
    if (!["invite", "ask", "open"].includes(value)) return status(400);
    savePrivate("rules.json", { ...policy(), signup: value });
    await note("signup", { invite: "invited people", ask: "after approval", open: "everybody" }[value as "ask"]);
    return status(204);
  }
  if (typeof id !== "string") return status(400);
  if (action === "revoke") {
    await db.delete(invites).where(and(eq(invites.id, id), isNull(invites.usedAt)));
    return status(204);
  }
  // The original owner keeps the installation reachable, and nobody can lock themselves out.
  if (id === actor.id) return status(409);
  const [target] = await db.select({ role: user.role }).from(user).where(eq(user.id, id));
  if (!target) return status(404);
  if (target.role === "owner") return status(409);
  const { internalAdapter } = await auth()!.$context;
  if (action === "reset") {
    await note("reset", undefined, id);
    return json({ url: await createLink({ createdBy: actor.id, userId: id, days: 1 }) });
  }
  if (action === "role" && ["user", "admin"].includes(value)) {
    await db.update(user).set({ role: value }).where(eq(user.id, id));
    if (value === "user") await dropLinks(id);
    await note("role", value === "admin" ? "Administrator" : "Member", id);
    return status(204);
  }
  if (action === "disable" && typeof value === "boolean") {
    await db.update(user).set({ disabled: value, pending: false }).where(eq(user.id, id));
    if (value) {
      await internalAdapter.deleteUserSessions(id);
      await dropLinks(id);
    }
    await note(value ? "disable" : "enable", undefined, id);
    return status(204);
  }
  if (action === "approve") {
    await db.update(user).set({ disabled: false, pending: false }).where(and(eq(user.id, id), eq(user.pending, true)));
    await note("approve", undefined, id);
    return status(204);
  }
  if (action === "limits") {
    const valid = (n: unknown) =>
      n === null || (Number.isSafeInteger(n) && (n as number) >= 0 && (n as number) <= 1e9);
    if (!valid(storage) || !valid(files)) return status(400);
    await db.update(user).set({ storageLimit: storage, fileLimit: files }).where(eq(user.id, id));
    await note("limits", undefined, id);
    return status(204);
  }
  if (action === "twoFactor") {
    await db.transaction(async (tx) => {
      await tx.delete(twoFactor).where(eq(twoFactor.userId, id));
      await tx.update(user).set({ twoFactorEnabled: false }).where(eq(user.id, id));
    });
    await note("2fa-reset", undefined, id);
    return status(204);
  }
  return status(400);
}

export async function DELETE(req: Request) {
  const actor = await administrator(req);
  if (actor instanceof Response) return actor;
  const query = new URL(req.url).searchParams;
  const id = query.get("id");
  if (!id) return status(400);
  const file = query.get("file");
  const result = await fetch("http://127.0.0.1:3483/api/users/" + encodeURIComponent(id) + (file ? "/files/" + encodeURIComponent(file) : ""), {
    method: "DELETE",
    headers: {
      cookie: req.headers.get("cookie") || "",
      origin: req.headers.get("origin")!,
      "x-host-ui": "1",
    },
  });
  return status(result.status);
}
