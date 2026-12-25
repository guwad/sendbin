import { eq } from "drizzle-orm"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { DatabaseSync } from "node:sqlite"
import { gzipSync } from "node:zlib"
import { legacyLink, listItems } from "../../db/items"
import { followLink } from "../../db/links"
import { database } from "../../db/runtime"
import { user } from "../../db/schema"
import { run } from "./main"
import { parseCsv } from "./plain"

/** Makes a small copy of each service. Column names come from their own schemas. */
export function fixtures(root: string) {
  const write = (name: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true })
    fs.writeFileSync(path.join(root, name), text)
    return path.join(root, name)
  }
  write("secret.txt", "outside every folder")

  const at = "2025-03-04T05:06:07.000Z"
  const file = (id: string, name: string, extra: object = {}) => ({
    id, name, createdAt: at, size: 1, type: "image/png", views: 0, favorite: false, userId: "z1", ...extra,
  })
  write("zipline/uploads/abc123.png", "zip one")
  write("zipline/uploads/locked.png", "zip locked")
  write("zipline/uploads/limited.png", "zip limited")
  write("zipline/uploads/page.html", "<script>alert(1)</script>")
  write("zipline/uploads/other.png", "somebody else")
  write("zipline/export.json", JSON.stringify({
    versions: { zipline: "4.8.4", node: "v24", export: "4" },
    data: {
      users: [{ id: "z1", createdAt: at, username: "Zed" }, { id: "z2", createdAt: at, username: "Yan" }],
      userQuotas: [{ userId: "z1", filesQuota: "BY_BYTES", maxBytes: "10485760", maxFiles: null }],
      userTags: [{ id: "t", name: "work", files: ["zf1"], userId: "z1" }],
      folders: [
        { id: "zd1", createdAt: at, name: "Shots", public: true, userId: "z1", parentId: null },
        { id: "zd2", createdAt: at, name: "Inner", public: false, userId: "z1", parentId: "zd1" },
      ],
      urls: [
        { id: "u1", createdAt: at, code: "Zz1", vanity: "zed", destination: "https://example.org/z", views: 4, enabled: true, userId: "z1" },
        { id: "u2", createdAt: at, code: "off", destination: "https://example.org/off", views: 0, enabled: false, userId: "z1" },
        { id: "u3", createdAt: at, code: "bad", destination: "javascript:alert(1)", views: 0, enabled: true, userId: "z1" },
      ],
      files: [
        file("zf1", "abc123.png", { originalName: "Holiday.png", favorite: true, folderId: "zd2" }),
        file("zf2", "locked.png", { password: "$argon2id$x" }),
        file("zf3", "limited.png", { maxViews: 5, views: 2 }),
        file("zf4", "gone.png"),
        file("zf5", "../../secret.txt"),
        file("zf6", "page.html", { type: "text/html" }),
        file("zf7", "other.png", { userId: "z2" }),
      ],
    },
  }))

  const sqlite = (name: string, statements: string[]) => {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true })
    const db = new DatabaseSync(path.join(root, name))
    for (const statement of statements) db.exec(statement)
    db.close()
  }
  write("xbb3/storage/aB1cd/hiRo7.png", "xbb three")
  write("xbb3/storage/aB1cd/hidden.txt", "xbb private")
  sqlite("xbb3/xbackbone.db", [
    "create table users (id integer primary key, email text, username text, password text, user_code text, active int, is_admin int, max_disk_quota int not null default -1)",
    "create table uploads (id integer primary key, user_id int, code text, filename text, storage_path text, published int default 1, timestamp text default current_timestamp)",
    "create table tags (id integer primary key, name text)",
    "create table uploads_tags (upload_id int, tag_id int)",
    "insert into users values (1, 'xavier@example.org', 'xavier', 'x', 'aB1cd', 1, 1, -1)",
    "insert into uploads values (1, 1, 'hiRo7', 'My shot.png', 'aB1cd/hiRo7.png', 1, '2024-01-02 03:04:05')",
    "insert into uploads values (2, 1, 'hidden', 'notes.txt', 'aB1cd/hidden.txt', 0, '2024-01-02 03:04:05')",
    "insert into uploads values (3, 1, 'escape', 'x.txt', '../../secret.txt', 1, '2024-01-02 03:04:05')",
    "insert into tags values (1, 'games')",
    "insert into uploads_tags values (1, 1)",
  ])

  // The same library as a mysqldump file, with the odd things such files contain
  write("xbb3/mysql.sql", [
    "-- MySQL dump 10.13  Distrib 8.0", "/*!40101 SET NAMES utf8mb4 */;", "DROP TABLE IF EXISTS `users`;",
    "CREATE TABLE `users` (\n  `id` int NOT NULL AUTO_INCREMENT,\n  `email` varchar(30) DEFAULT 'a,b);',\n  `username` varchar(30),\n  `password` text,\n  `user_code` varchar(5),\n  `active` tinyint(1),\n  `is_admin` tinyint(1),\n  `max_disk_quota` bigint DEFAULT '-1',\n  PRIMARY KEY (`id`),\n  UNIQUE KEY `email` (`email`)\n) ENGINE=InnoDB COMMENT='it''s; fine';",
    "LOCK TABLES `users` WRITE;", "INSERT INTO `users` VALUES (1,'mia@example.org','mia','x','mY5qL',1,1,-1);", "UNLOCK TABLES;",
    "CREATE TABLE `uploads` (`id` int, `user_id` int, `code` varchar(64), `filename` varchar(128), `storage_path` text, `published` tinyint(1), `timestamp` datetime DEFAULT CURRENT_TIMESTAMP, KEY `user_id` (`user_id`));",
    "INSERT INTO `uploads` (`id`, `user_id`, `code`, `filename`, `storage_path`, `published`, `timestamp`) VALUES",
    "(1,1,'sqlA','It\\'s (a; \\\"test\\\"), ok.png','aB1cd/hiRo7.png',1,'2024-01-02 03:04:05'),",
    "(2,1,'sqlB',_utf8mb4'two''s.txt','aB1cd/hidden.txt',0,'2024-01-02 03:04:05');",
    "CREATE TABLE `tags` (`id` int, `name` varchar(32));", "INSERT INTO `tags` VALUES (1,'from; mysql');",
    "CREATE TABLE `uploads_tags` (`upload_id` int, `tag_id` int);", "INSERT INTO `uploads_tags` VALUES (1,1);", "-- Dump completed",
  ].join("\n"))

  write("xbb4/storage/f00d", "xbb four")
  const packed = gzipSync("hello ".repeat(100)).toString("base64")
  sqlite("xbb4/database.sqlite", [
    "create table users (id integer primary key, name text, email text, quota int default -1)",
    "create table resources (id integer primary key, parent_id int, type text, user_id int, code text, name text, is_private int default 0, data text, extension text, filename text, size int, mime text, views int default 0, fingerprint text, password text, published_at text, expires_at text, created_at text, legacy_code text)",
    "insert into users values (1, 'Xena', 'xena@example.org', 5242880)",
    "insert into resources (id, type, user_id, code, name, created_at) values (1, 'DIRECTORY', 1, null, 'Art', '2026-01-01 00:00:00')",
    "insert into resources (id, parent_id, type, user_id, code, extension, filename, mime, fingerprint, created_at, legacy_code) values (2, 1, 'IMAGE', 1, 'qW4', 'png', 'four.png', 'image/png', 'f00d', '2026-01-01 00:00:00', 'oldOne')",
    `insert into resources (id, type, user_id, code, name, data, created_at) values (3, 'TEXT', 1, 'pAs', 'Paste', '${packed}', '2026-01-01 00:00:00')`,
    "insert into resources (id, type, user_id, code, data, views, created_at) values (4, 'LINK', 1, 'lNk', 'https://example.org/x', 9, '2026-01-01 00:00:00')",
    "insert into resources (id, type, user_id, code, name, data, is_private, created_at) values (5, 'TEXT', 1, 'prv', 'Private', 'quiet', 1, '2026-01-01 00:00:00')",
  ])

  write("chibi/uploads/Kd8s.mp3", "chibi song")
  write("chibi/uploads/bad1.png", "chibi quarantined")
  sqlite("chibi/local.db", [
    "create table users (id integer primary key, uuid text, username text)",
    "create table files (id integer primary key, user_id int, uuid text, identifier text, filename text, path text, created_at int)",
    "create table file_metadata (id integer primary key, file_id int, original_filename text, mime_type text, size int)",
    "create table folders (id integer primary key, user_id int, uuid text, name text, created_at int)",
    "create table files_to_folders (file_id int, folder_id int)",
    "create table tags (id integer primary key, user_id int, name text)",
    "create table files_to_tags (file_id int, tag_id int)",
    "create table quarantine_files (id integer primary key, file_id int)",
    "insert into users values (1, 'cu', 'chi')",
    "insert into files values (1, 1, 'c-1', 'Kd8s', 'Kd8s.mp3', 'uploads/Kd8s.mp3', 1750000000000)",
    "insert into files values (2, 1, 'c-2', 'bad1', 'bad1.png', 'uploads/bad1.png', 1750000000000)",
    "insert into file_metadata values (1, 1, 'Song.mp3', 'audio/mpeg', 10)",
    "insert into file_metadata values (2, 2, 'Bad.png', 'image/png', 10)",
    "insert into folders values (1, 1, 'f', 'Music', 1750000000000)",
    "insert into files_to_folders values (1, 1)",
    "insert into tags values (1, 1, 'loud')",
    "insert into files_to_tags values (1, 1)",
    "insert into quarantine_files values (1, 2)",
  ])

  write("plain/readme.txt", "top")
  write("plain/a/b/deep.jpg", "deep")
  write("links.csv", '﻿Keyword,URL,Title,Clicks\r\nyou,https://example.org/a,"A, ""quoted"" title",7\r\nhttps://s.example/two,https://example.org/b,,\r\nx,ftp://nope,,1\r\n')
  return root
}

export async function checkImports(root: string) {
  fixtures(root)
  const at = (name: string) => path.join(root, name)
  const lines: string[] = []
  const go = async (...args: string[]) => {
    lines.length = 0
    await run(args, (line) => lines.push(line))
    return lines.join("\n")
  }
  const of = async (email: string) => {
    const [row] = await database().select().from(user).where(eq(user.email, email))
    if (!row) return undefined
    const items = await listItems(row.id)
    return { row, items, named: (name: string) => items.find((item) => item.name === name)! }
  }
  assert.deepEqual(parseCsv('a,"b,""c""\nd",e\n\n1,2,3'), [["a", 'b,"c"\nd', "e"], ["1", "2", "3"]])

  const zipline = ["zipline", at("zipline/export.json"), at("zipline/uploads")]
  await assert.rejects(go("nonsense"), /Bring files/)
  await assert.rejects(go(...zipline, "--user", "nobody=a@example.org"), /no user called/)
  await assert.rejects(go(...zipline, "--user", "Zed=nope"), /Not an email/)
  assert.match(await go(...zipline, "--dry-run", "--user", "Zed=zed@example.org"), /Nothing was changed/)
  assert.equal(await of("zed@example.org"), undefined)
  const report = await go(...zipline, "--user", "zed=Zed@example.org")
  assert.match(report, /Yan: .*Left out/)
  assert.match(report, /Missing from the uploads folder: gone\.png/)
  assert.match(report, /Missing from the uploads folder: \.\.\/\.\.\/secret\.txt/)
  assert.match(report, /Set the password within 7 days: http.*\/invite\//)
  let zed = (await of("zed@example.org"))!
  assert.equal(zed.row.role, "user")
  assert.equal(zed.row.storageLimit, 10)
  assert.equal(zed.items.length, 6)
  const holiday = zed.named("Holiday.png")
  assert.deepEqual([holiday.parent, holiday.star, holiday.tags, holiday.time], ["zd2", true, ["work"], Date.parse("2025-03-04T05:06:07Z")])
  assert.equal(zed.named("Inner").parent, "zd1")
  assert.equal(zed.named("locked.png").share, undefined)
  assert.deepEqual([zed.named("limited.png").maxViews, zed.named("limited.png").views], [5, 2])
  assert.equal(zed.named("page.html").type, "application/octet-stream", "HTML is never shown as a page")
  assert.equal((await legacyLink("abc123.png"))?.token, holiday.share + ".png")
  assert.equal(await legacyLink("locked.png"), undefined)
  assert.equal(await legacyLink("other.png"), undefined)
  assert.equal(await followLink("zed"), "https://example.org/z")
  assert.equal(await followLink("off"), undefined)
  assert.equal(await followLink("bad"), undefined)
  assert.match(await go(...zipline, "--user", "Zed=zed@example.org"), /Added 0 files/)
  zed = (await of("zed@example.org"))!
  assert.equal(zed.items.length, 6)
  assert.equal(zed.named("Holiday.png").share, holiday.share)

  await go("xbackbone", at("xbb3/xbackbone.db"), at("xbb3/storage"), "--everyone")
  const xavier = (await of("xavier@example.org"))!
  assert.deepEqual(xavier.items.map((item) => item.name).sort(), ["My shot.png", "notes.txt"])
  assert.deepEqual([xavier.named("My shot.png").type, xavier.named("My shot.png").tags], ["image/png", ["games"]])
  assert.equal(xavier.named("My shot.png").time, Date.parse("2024-01-02T03:04:05Z"))
  assert.equal(xavier.named("notes.txt").share, undefined)
  for (const address of ["aB1cd/hiRo7", "aB1cd/hiRo7.png"])
    assert.equal((await legacyLink(address))?.token, xavier.named("My shot.png").share + ".png")
  assert.equal(await legacyLink("aB1cd/hidden"), undefined)

  await go("xbackbone", at("xbb3/mysql.sql"), at("xbb3/storage"), "--everyone")
  const mia = (await of("mia@example.org"))!
  assert.deepEqual(mia.items.map((item) => item.name).sort(), ["It's (a; \"test\"), ok.png", "two's.txt"])
  assert.deepEqual(mia.items.find((item) => item.share)!.tags, ["from; mysql"])
  assert.equal(mia.named("two's.txt").time, Date.parse("2024-01-02T03:04:05Z"))
  assert.ok(await legacyLink("mY5qL/sqlA"))

  await go("xbackbone", at("xbb4/database.sqlite"), at("xbb4/storage"), "--everyone")
  const xena = (await of("xena@example.org"))!
  assert.equal(xena.row.storageLimit, 5)
  assert.equal(xena.named("four.png").parent, "xbb4-1")
  assert.equal(xena.named("Paste.txt").size, 600)
  assert.equal(xena.named("Private.txt").share, undefined)
  for (const address of ["qW4", "qW4.png", "*/oldOne"])
    assert.equal((await legacyLink(address))?.token, xena.named("four.png").share + ".png")
  assert.equal(await followLink("lNk"), "https://example.org/x")

  assert.match(await go("chibisafe", at("chibi/local.db"), at("chibi/uploads"), "--user", "chi=chi@example.org"), /quarantined: Bad\.png/)
  const chi = (await of("chi@example.org"))!
  assert.equal(chi.items.length, 2)
  assert.deepEqual([chi.named("Song.mp3").parent, chi.named("Song.mp3").tags], ["chibi-1", ["loud"]])
  assert.deepEqual(await legacyLink("Kd8s.mp3"), { token: chi.named("Song.mp3").share + ".mp3", direct: true })

  await go("folder", at("plain"), "--to", "zed@example.org")
  zed = (await of("zed@example.org"))!
  const deep = zed.named("deep.jpg")
  const inner = zed.items.find((item) => item.id === deep.parent)!
  assert.deepEqual([inner.name, zed.items.find((item) => item.id === inner.parent)!.name, deep.share], ["b", "a", undefined])
  assert.match(await go("folder", at("plain"), "--to", "zed@example.org"), /Added 0 files/)

  const csv = await go("links", at("links.csv"), "--to", "zed@example.org")
  assert.match(csv, /2 short links/)
  assert.match(csv, /1 short links could not be used/)
  assert.equal(await followLink("you"), "https://example.org/a")
  assert.equal(await followLink("two"), "https://example.org/b")
  await assert.rejects(go("xbackbone", at("links.csv"), at("plain")), /not an SQLite database/)
  assert.ok(!JSON.stringify([zed.items, xavier.items]).includes("secret"))
  // Multi-node folder cycles in an import are broken instead of saved as a cycle
  const { importPerson } = await import("./core")
  await importPerson({
    name: "Cycle",
    folders: [
      { id: "cyc-0", name: "Inside", parent: "cyc-1", time: 1 },
      { id: "cyc-1", name: "One", parent: "cyc-2", time: 1 },
      { id: "cyc-2", name: "Two", parent: "cyc-1", time: 1 },
    ],
    files: [],
    links: [],
    notes: [],
  }, "zed@example.org", { log: () => {}, byOwner: true })
  zed = (await of("zed@example.org"))!
  const cyc1 = zed.items.find((item) => item.id === "cyc-1")!
  const cyc2 = zed.items.find((item) => item.id === "cyc-2")!
  assert.equal(zed.items.find((item) => item.id === "cyc-0")!.parent, "cyc-1", "Folders inside a cycle keep their place")
  assert.ok(cyc1.parent === "root" || cyc2.parent === "root", "Imported folder cycle is broken")
  console.log("Zipline, XBackBone 3 and 4, Chibisafe, folder and link imports passed")
}
