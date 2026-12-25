import { readJson } from "../../body";
import { brandSlug } from "../../brand";
import { loadBrand } from "../../brand-store";
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { database, identity } from "../../../db/runtime";
import { inventory, policy } from "../library/storage";
import { instanceDir, settingsDir, withUser } from "../../space";
import { record } from "../../../db/events";
import { countReports } from "../../../db/reports";
import { user } from "../../../db/schema";
import { bucketFor } from "../../blobs";
import { remoteSizes } from "../../../db/remote";
import { allowedLinkDomains } from "../../../service/domains";
import pkg from "../../../package.json";

const headers = { "Cache-Control": "private, no-store" };
export async function GET(req: Request) {
  const owner = await identity(req.headers);
  if (!owner) return new Response(null, { status: 401 });
  // Everyone may export their own inventory. The rest covers the whole installation.
  if (new URL(req.url).searchParams.has("export"))
    return Response.json(
      { created: new Date(), items: await withUser(owner.id, inventory) },
      {
        headers: {
          ...headers,
          "Content-Disposition": `attachment; filename="${(loadBrand(), brandSlug())}-inventory.json"`,
        },
      },
    );
  if (!owner.admin) return new Response(null, { status: 403 });
  const people = owner.demo ? [{ id: owner.id }] : await database().select({ id: user.id }).from(user);
  const stored = await Promise.all(
    people.map(({ id }) =>
      withUser(id, async () => ({ dir: settingsDir(), items: await inventory() })),
    ),
  );
  if (new URL(req.url).searchParams.has("check")) {
    const issues: { name: string; reason: string }[] = [];
    let checked = 0;
    const bucket = bucketFor();
    for (const { dir, items } of stored) {
    const library = path.basename(dir);
    const moved = bucket ? await remoteSizes(library) : new Map<string, number>();
    const found = new Map<string, number>();
    if (bucket && moved.size)
      for await (const { key, size } of bucket.list("files/" + library + "/")) found.set(path.basename(key), size);
    for (const file of items) {
      if (!file.sha256) continue;
      checked++;
      if (moved.has(file.sha256) && found.get(file.sha256) === file.size) continue;
      const info = /^[a-f0-9]{64}$/.test(file.sha256)
        ? await fs
            .lstat(dir + "/" + file.sha256)
            .catch((e) => (e.code === "ENOENT" ? null : undefined))
        : undefined;
      if (!info?.isFile() || info.size !== file.size)
        issues.push({
          name: file.name,
          reason:
            info === null
              ? "Missing file"
              : !info?.isFile()
                ? "Cannot verify"
                : "Size mismatch",
        });
    }
    const entries = await fs.readdir(dir).catch((e) => {
      if (e.code === "ENOENT") return [];
      throw e;
    });
    for (const name of entries.filter((n) => /\.(part|comp)$/.test(n))) {
      const info = await fs.lstat(dir + "/" + name).catch(() => null);
      if (info?.isFile() && info.mtimeMs < Date.now() - 86400000)
        issues.push({ name, reason: "Partial upload idle for over 24 hours" });
    }
    }
    const transfers = process.env.HOST_TUS_DIR;
    if (transfers && !owner.demo) {
      const names = new Set(await fs.readdir(transfers));
      for (const name of names) {
        if (!names.has(name + ".json") || !/^[a-zA-Z0-9_-]+$/.test(name)) continue;
        const info = await fs.lstat(transfers + "/" + name).catch(() => null);
        if (info?.isFile() && info.mtimeMs < Date.now() - 86400000)
          issues.push({ name: "Resumable upload", reason: "Idle for over 24 hours (" + Math.ceil(info.size / 1048576) + " MiB)" });
      }
    }
    return Response.json(
      { checked, count: issues.length, issues: issues.slice(0, 100) },
      { headers },
    );
  }
  // Identical files are stored once per user, not once per installation.
  const items = stored.flatMap(({ dir, items }) =>
    items.map((item) => ({ ...item, key: dir + ":" + (item.sha256 || item.id) })),
  );
  const files = items.filter((i) => i.type !== "folder");
  const unique = new Map(files.map((f) => [f.key, f.size]));
  const active = new Set(files.filter(f => !f.trash).map(f => f.key));
  const trashOnly = [...unique].reduce((total, [hash, size]) =>
    active.has(hash) ? total : total + size, 0);
  const bytes = files.reduce((n, f) => n + f.size, 0);
  const disk = await fs.statfs(instanceDir()).catch(() => null);
  return Response.json(
    {
      version: pkg.version,
      demo: owner.demo,
      owner: owner.owner,
      domains: allowedLinkDomains(),
      rules: policy(),
      reports: owner.demo ? 0 : await countReports(),
      files: files.length,
      folders: items.length - files.length,
      trash: files.filter((f) => f.trash).length,
      empty: files.filter((f) => !f.size).length,
      links: files.filter((f) => f.linked).length,
      bytes,
      trashOnly,
      saved: bytes - [...unique.values()].reduce((n, v) => n + v, 0),
      disk: disk
        ? { total: disk.blocks * disk.bsize, free: disk.bavail * disk.bsize }
        : null,
    },
    { headers },
  );
}
export async function PUT(req: Request) {
  const user = await identity(req.headers);
  if (!user) return new Response(null, { status: 401 });
  if (!user.admin) return new Response(null, { status: 403 });
  if (
    req.headers.get("x-host-ui") !== "1" ||
    req.headers.get("origin") !==
      (process.env.BETTER_AUTH_URL
        ? new URL(process.env.BETTER_AUTH_URL).origin
        : "http://" + req.headers.get("host"))
  )
    return new Response(null, { status: 403 });
  const data = await readJson(req);
  if (
    !Number.isSafeInteger(data?.limit) ||
    data.limit < 0 ||
    data.limit > 100000000 ||
    ![0, 5, 25, 50, 90].includes(data.chunk) ||
    ![data.storage, data.files].every((n) => Number.isSafeInteger(n) && n >= 0 && n <= 1e9) ||
    typeof (data.reports ?? false) !== "boolean" ||
    !Array.isArray(data.blocked) ||
    data.blocked.length > 100 ||
    !data.blocked.every(
      (v: unknown) =>
        typeof v === "string" && /^[a-z0-9][a-z0-9_-]{0,24}$/.test(v),
    )
  )
    return new Response(null, { status: 400 });
  const file = instanceDir() + "/rules.json",
    tmp = file + "." + randomUUID();
  await fs.mkdir(instanceDir(), { recursive: true });
  await fs.writeFile(
    tmp,
    JSON.stringify({ signup: policy().signup, limit: data.limit, blocked: [...new Set(data.blocked)], chunk: data.chunk, storage: data.storage, files: data.files, reports: data.reports ?? false }),
  );
  await fs.rename(tmp, file);
  if (!user.demo) await record(database(), { user: user.id, kind: "rules" });
  return new Response(null, { status: 204 });
}
