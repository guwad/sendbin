import {
  pgTable,
  text,
  timestamp,
  boolean,
  bigint,
  jsonb,
  unique,
  uniqueIndex,
  index,
  primaryKey,
  foreignKey,
} from "drizzle-orm/pg-core"
import { sql } from "drizzle-orm"
const dates = () => ({
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
})
const id = () => text("id").primaryKey()
export const user = pgTable("users", {
  id: id(),
  name: text().notNull(),
  email: text().unique().notNull(),
  emailVerified: boolean("email_verified").default(false).notNull(),
  image: text(),
  twoFactorEnabled: boolean("two_factor_enabled").default(false).notNull(),
  role: text().default("user").notNull(),
  disabled: boolean().default(false).notNull(),
  // Asked for an account and is waiting for an administrator. Always disabled as well.
  pending: boolean().default(false).notNull(),
  // Empty follows the default for members. Zero means unlimited.
  storageLimit: bigint("storage_limit_mib", { mode: "number" }),
  fileLimit: bigint("file_limit", { mode: "number" }),
  revision: bigint({ mode: "number" }).default(0).notNull(),
  ...dates(),
}, (t) => [uniqueIndex("single_owner").on(t.role).where(sql`${t.role} = 'owner'`)])
const userId = () =>
  text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" })
/** Single-use links. Without a user they create an account, with one they reset its password. */
export const invites = pgTable("invites", {
  id: id(),
  tokenHash: text("token_hash").unique().notNull(),
  userId: text("user_id").references(() => user.id, { onDelete: "cascade" }),
  role: text().default("user").notNull(),
  createdBy: text("created_by").references(() => user.id, { onDelete: "cascade" }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  ...dates(),
})
export const session = pgTable("sessions", {
  id: id(),
  userId: userId(),
  token: text().unique().notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  ...dates(),
}, (t) => [index("sessions_user").on(t.userId)])
export const account = pgTable(
  "accounts",
  {
    id: id(),
    userId: userId(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    password: text(),
    scope: text(),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at"),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at"),
    ...dates(),
  },
  (t) => [unique().on(t.providerId, t.accountId), index("accounts_user").on(t.userId)],
)
export const verification = pgTable("verification", {
  id: id(),
  identifier: text().notNull(),
  value: text().notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  ...dates(),
}, (t) => [index("verification_identifier").on(t.identifier)])
/** Every file and folder. "root" as the parent means the top of the library. */
export const items = pgTable(
  "items",
  {
    owner: text("owner_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    id: text().notNull(),
    parent: text().notNull(),
    name: text().notNull(),
    type: text().notNull(),
    size: bigint({ mode: "number" }).notNull(),
    time: bigint({ mode: "number" }).notNull(),
    star: boolean().default(false).notNull(),
    trash: boolean().default(false).notNull(),
    legacyPublic: boolean("legacy_public").default(false).notNull(),
    share: text().unique(),
    shareExpiresAt: bigint("share_expires_at", { mode: "number" }),
    maxViews: bigint("max_views", { mode: "number" }),
    views: bigint({ mode: "number" }),
    domain: text(),
    passwordHash: text("password_hash"),
    embedMode: text("embed_mode"),
    embed: jsonb(),
    tags: text().array(),
    blob: text(),
    // The library's revision when this row last changed.
    revision: bigint({ mode: "number" }).default(0).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.owner, t.id] }),
    index("items_changes").on(t.owner, t.revision),
    index("items_listing").on(t.owner, t.parent),
    index("items_blob").on(t.owner, t.blob),
  ],
)
/** Files that are gone, so open dashboards can drop them without loading the whole list again. */
export const removedItems = pgTable(
  "removed_items",
  {
    owner: text("owner_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    id: text().notNull(),
    revision: bigint({ mode: "number" }).notNull(),
    at: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.owner, t.id] }), index("removed_changes").on(t.owner, t.revision)],
)
/** What happened, for 90 days. Names are kept as text, so the log still makes sense after an account is gone. */
export const events = pgTable(
  "events",
  {
    id: bigint({ mode: "number" }).primaryKey().generatedByDefaultAsIdentity(),
    at: timestamp({ withTimezone: true }).defaultNow().notNull(),
    user: text("user_id").notNull(),
    userName: text("user_name").notNull(),
    actor: text("actor_id"),
    actorName: text("actor_name"),
    kind: text().notNull(),
    subject: text(),
    count: bigint({ mode: "number" }).default(1).notNull(),
    ip: text(),
    agent: text(),
  },
  (t) => [index("events_user").on(t.user, t.id), index("events_actor").on(t.actor, t.id), index("events_at").on(t.at)],
)
/** Complaints about shared files. They go away with the file. */
export const reports = pgTable(
  "reports",
  {
    id: text().primaryKey(),
    owner: text("owner_id").notNull(),
    item: text("item_id").notNull(),
    reason: text().notNull(),
    message: text(),
    at: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.owner, t.item], foreignColumns: [items.owner, items.id] }).onDelete("cascade"),
    index("reports_item").on(t.owner, t.item),
  ],
)
/** Short links. They share /s/ with files, so a code is never used for both. */
export const links = pgTable(
  "links",
  {
    code: text().primaryKey(),
    owner: text("owner_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    destination: text().notNull(),
    clicks: bigint({ mode: "number" }).default(0).notNull(),
    maxClicks: bigint("max_clicks", { mode: "number" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("links_owner").on(t.owner, t.createdAt)],
)
/** Addresses files had in Zipline, XBackBone or Chibisafe, so old links keep working after an import. */
export const legacyFiles = pgTable(
  "legacy_files",
  {
    name: text().primaryKey(),
    owner: text("owner_id").notNull(),
    item: text("item_id").notNull(),
    // The old address gave the file itself, not a page around it.
    direct: boolean().default(false).notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.owner, t.item], foreignColumns: [items.owner, items.id] }).onDelete("cascade"),
    index("legacy_files_item").on(t.owner, t.item),
  ],
)
import { integer } from "drizzle-orm/pg-core"
export const apikey = pgTable("apikey", {
  id: id(),
  configId: text().notNull(),
  name: text(),
  start: text(),
  referenceId: text()
    .references(() => user.id, { onDelete: "cascade" })
    .notNull(),
  prefix: text(),
  key: text().unique().notNull(),
  refillInterval: integer(),
  refillAmount: integer(),
  lastRefillAt: timestamp(),
  enabled: boolean(),
  rateLimitEnabled: boolean(),
  rateLimitTimeWindow: integer(),
  rateLimitMax: integer(),
  requestCount: integer(),
  remaining: integer(),
  lastRequest: timestamp(),
  expiresAt: timestamp(),
  permissions: text(),
  metadata: text(),
  ...dates(),
}, (t) => [index("apikey_owner").on(t.referenceId)])

export const passkey = pgTable("passkeys", {
  id: id(),
  name: text(),
  publicKey: text("public_key").notNull(),
  userId: userId(),
  credentialID: text("credential_id").unique().notNull(),
  counter: bigint({ mode: "number" }).notNull(),
  deviceType: text("device_type").notNull(),
  backedUp: boolean("backed_up").notNull(),
  transports: text(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  aaguid: text(),
}, (t) => [index("passkeys_user").on(t.userId)])

/**
 * Stored data that is in a bucket instead of on this disk. "moving" is on its way there,
 * "gone" is waiting to be removed from the bucket. The library is a folder name, not a user,
 * because these rows have to outlive a deleted account.
 */
export const remoteFiles = pgTable("remote_files", {
  library: text().notNull(),
  blob: text().notNull(),
  size: bigint({ mode: "number" }).notNull(),
  state: text().$type<"moving" | "stored" | "gone">().notNull(),
}, (t) => [primaryKey({ columns: [t.library, t.blob] }), index("remote_files_state").on(t.state)])

export const twoFactor = pgTable("two_factor", {
  id: id(),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  secret: text().notNull(),
  backupCodes: text("backup_codes").notNull(),
  verified: boolean().default(true).notNull(),
  failedVerificationCount: bigint("failed_verification_count", { mode: "number" }).default(0),
  lockedUntil: timestamp("locked_until", { withTimezone: true }),
}, (t) => [index("two_factor_user").on(t.userId)])
