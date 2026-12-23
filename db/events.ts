import { and, desc, eq, inArray, lt, or, sql } from "drizzle-orm"
import type { PgDatabase } from "drizzle-orm/pg-core"
import { events, user } from "./schema"
import type * as schema from "./schema"

/** Kinds by the filter they appear under. */
export const KINDS = {
  security: ["signin", "signin-failed", "password", "passkey-add", "passkey-remove", "2fa-on", "2fa-off", "key-add", "key-remove", "joined", "asked"],
  files: ["upload", "trash", "restore", "delete", "share", "unshare", "import", "export", "link-add", "link-remove"],
  admin: ["brand", "invite", "approve", "signup", "role", "disable", "enable", "reset", "limits", "2fa-reset", "account-delete", "file-delete", "file-unshare", "rules", "storage", "backups"],
} as const
export type Kind = (typeof KINDS)[keyof typeof KINDS][number]
type Handle = PgDatabase<any, typeof schema>
type Event = {
  /** Whose account it is about. */
  user: string
  /** Who did it, when that is somebody else. */
  actor?: string
  kind: Kind
  subject?: string
  count?: number
  ip?: string | null
  agent?: string | null
}

const KEEP = 90 * 86400000
/** Repeats within ten minutes become one row, so a folder of uploads does not bury everything else. */
export async function record(db: Handle, event: Event) {
  try {
    const actor = event.actor && event.actor !== event.user ? event.actor : null
    const count = event.count ?? 1
    const subject = event.subject?.slice(0, 255) ?? null
    const [last] = await db.select().from(events).where(eq(events.user, event.user)).orderBy(desc(events.id)).limit(1)
    if (
      last && last.kind === event.kind && last.actor === actor && last.at.getTime() > Date.now() - 600000 &&
      (last.ip ?? null) === (event.ip ?? null) && !["signin", "role"].includes(event.kind)
    ) {
      await db.update(events)
        .set({ count: sql`${events.count} + ${count}`, subject, at: new Date() })
        .where(eq(events.id, last.id))
      return
    }
    const ids = [event.user, ...(actor ? [actor] : [])]
    const names = new Map((await db.select({ id: user.id, name: user.name }).from(user).where(inArray(user.id, ids))).map((row) => [row.id, row.name]))
    await db.insert(events).values({
      user: event.user, userName: names.get(event.user) ?? "", actor, actorName: actor ? names.get(actor) ?? "" : null,
      kind: event.kind, subject, count, ip: event.ip ?? null, agent: event.agent?.slice(0, 300) ?? null,
    })
  } catch (error) {
    // The log must never stop the thing it describes.
    console.error("Could not write to the activity log:", (error as Error).message)
  }
}

export async function listEvents(db: Handle, options: { user?: string; before?: number; group?: string }) {
  const kinds = Object.hasOwn(KINDS, options.group ?? "") ? KINDS[options.group as keyof typeof KINDS] : undefined
  const rows = await db.select().from(events)
    .where(and(
      options.user ? or(eq(events.user, options.user), eq(events.actor, options.user)) : undefined,
      options.before ? lt(events.id, options.before) : undefined,
      kinds && inArray(events.kind, [...kinds]),
    ))
    .orderBy(desc(events.id))
    .limit(50)
  return rows.map(({ user: about, actor, ip, agent, ...row }) => ({
    ...row,
    mine: about === options.user,
    // Where somebody signed in from is only shown to that person.
    ip: options.user === about && !actor ? ip : null,
    agent: options.user === about && !actor ? agent : null,
  }))
}

export async function clearOldEvents(db: Handle) {
  await db.delete(events).where(lt(events.at, new Date(Date.now() - KEEP)))
}
