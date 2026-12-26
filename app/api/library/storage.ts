import { suffix } from "../../reader-kind.ts";
import { currentUser, instanceDir, moveFile, settingsDir, withUser } from "../../space.ts";
import { bucketFor, openBlob, remoteKey } from "../../blobs.ts";
import { preferences } from "../../preferences.ts";
import { ownTheme } from "../../theme-store.ts";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { resolveLinkOrigin } from "../../../service/domains.ts";
import fs from "node:fs";
import { createHash, randomUUID, scrypt } from "node:crypto";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import path from "node:path";
import sharp from "sharp";

export const dynamic = "force-dynamic";
const dir = () => path.resolve(settingsDir());
// The local preview keeps its list in a JSON file. Real installs use the database.
const index = () => path.join(dir(), "index.json");
const stored = () => !!process.env.HOST_DATABASE_URL;
const db = () => import("../../../db/items.ts");
const remote = () => import("../../../db/remote.ts");
async function log(kind: import("../../../db/events.ts").Kind, subject: string, count = 1, actor?: string) {
  if (!stored() || !count) return;
  const [{ record }, { database }] = await Promise.all([import("../../../db/events.ts"), import("../../../db/runtime.ts")]);
  await record(database(), { user: currentUser(), actor, kind, subject, count });
}
import {
  generateSlug,
  type CompressionFormat,
  type EmbedMode,
  type NameFormat,
} from "../../upload-options.ts";

type EmbedOverride = {
  title?: string;
  description?: string;
  color?: string;
  media?: boolean;
};
export type Item = {
  id: string;
  name: string;
  parent: string;
  size: number;
  time: number;
  type: string;
  star?: boolean;
  trash?: boolean;
  legacyPublic?: boolean;
  share?: string;
  shareExpiresAt?: number;
  maxViews?: number;
  views?: number;
  domain?: string;
  passwordHash?: string;
  embedMode?: EmbedMode;
  embed?: EmbedOverride;
  tags?: string[];
  blob?: string;
};
export function policy(): {
  limit: number;
  blocked: string[];
  chunk: number;
  /** Defaults for members, in MiB and files. Zero means unlimited. */
  storage: number;
  files: number;
  /** Whether visitors can report shared files. */
  reports: boolean;
  /** Who can make an account: invited people, anybody after approval, or anybody. */
  signup: "invite" | "ask" | "open";
} {
  const file = path.join(instanceDir(), "rules.json");
  return {
    limit: 0,
    blocked: [],
    chunk: 25,
    storage: 0,
    files: 0,
    reports: false,
    signup: "invite",
    ...(fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {}),
  };
}
export function blocked(name: string, rules = policy()) {
  // Systems and browsers drop these at the end when they save a file, and "tool.exe." becomes "tool.exe" again.
  const saved = name.replace(/(?<![\s./\\])[\s./\\]+$/, "").toLowerCase();
  return rules.blocked.some((ext) => saved.endsWith("." + ext));
}
async function dashboardItems(items: Item[]) {
  const names = stored()
    ? await (await db()).legacyNames(currentUser())
    : new Map<string, string>();
  return items.map(({ passwordHash, blob, ...item }) => ({
    ...item,
    // Only tells the dashboard which files are identical. A part of the checksum is enough for that.
    blob: blob?.slice(0, 16),
    legacyName: item.legacyPublic && item.share && !passwordHash && !item.maxViews && !item.shareExpiresAt
      ? names.get(item.id) : undefined,
  }));
}

export type Limits = { bytes: number; files: number };
/** What a library holds, Trash included, because Trash still takes up space. */
export async function usage(): Promise<Limits> {
  if (stored())
    return (await (await db()).usageOf(currentUser())).get(currentUser()) ?? { files: 0, bytes: 0 };
  const files = (await read()).filter((item) => item.type !== "folder");
  const sizes = new Map(files.map((item) => [item.blob || item.id, item.size]));
  return { files: files.length, bytes: [...sizes.values()].reduce((sum, size) => sum + size, 0) };
}
/** Why another file does not fit, or nothing if it does. */
export function overLimit(limits: Limits | undefined, used: Limits, adding: number) {
  if (limits?.files && used.files + 1 > limits.files) return "file-limit";
  if (limits?.bytes && used.bytes + adding > limits.bytes) return "storage-limit";
}
/** Types a browser may show. Anything else, such as HTML, is only ever a download. */
export function safeType(mime: string) {
  return /^(image\/(png|jpeg|webp|gif|avif)|video\/(mp4|webm|ogg)|audio\/(mpeg|wav|x-wav|flac|x-flac|ogg|aac|mp4)|text\/plain|application\/pdf)$/.test(mime)
    ? mime
    : "application/octet-stream";
}
const full = (reason: string) => new Response(reason, { status: 413 });

/** Data an upload is using before it appears in the index. */
const arriving = new Map<string, number>();
function hold(file: string) {
  arriving.set(file, (arriving.get(file) ?? 0) + 1);
}
function release(file: string) {
  const uses = (arriving.get(file) ?? 1) - 1;
  if (uses) arriving.set(file, uses);
  else arriving.delete(file);
}
/** Deleted data that something was still reading. It goes as soon as that is done. */
const postponed = new Set<string>();
/** Changes to one library happen one at a time. Only the storage process makes them. */
const queues = new Map<string, Promise<unknown>>();
export async function exclusive<T>(work: () => Promise<T>): Promise<T> {
  const key = dir();
  const turn = (queues.get(key) ?? Promise.resolve()).then(work);
  const settled = turn.catch(() => {});
  queues.set(key, settled);
  try {
    return await turn;
  } finally {
    if (queues.get(key) === settled) queues.delete(key);
  }
}
async function inUse(blobs: string[]) {
  if (stored()) return (await db()).blobsInUse(currentUser(), blobs);
  return new Set((await read()).map((item) => item.blob));
}
/** Removes stored data that no file refers to any more. Call it inside exclusive(). */
async function discard(blobs: string[]) {
  const unique = [...new Set(blobs)].filter((blob) => /^[a-f0-9]{64}$/.test(blob));
  const kept = await inUse(unique);
  if (stored())
    await (await remote()).setGone(
      path.basename(dir()),
      unique.filter((blob) => !kept.has(blob) && !arriving.has(path.join(dir(), blob))),
    );
  for (const blob of unique) {
    const file = path.join(dir(), blob);
    if (kept.has(blob)) continue;
    if (arriving.has(file)) {
      postponed.add(file);
      continue;
    }
    for (const target of [file, ...[".webp", ".json"].map((end) => path.join(dir(), ".thumbs", blob + end))])
      try {
        fs.rmSync(target, { force: true });
      } catch (e) {
        console.error("Could not remove stored data", (e as NodeJS.ErrnoException).code);
      }
  }
}
/** Frees this disk after data was copied to the bucket, unless something is using it right now. */
export async function dropLocal(blob: string) {
  return exclusive(async () => {
    const file = path.join(dir(), blob);
    const row = await (await remote()).remoteRow(path.basename(dir()), blob);
    if (row?.state === "stored" && !arriving.has(file)) fs.rmSync(file, { force: true });
  });
}
/** Brings data back from the bucket and lets go of the copy there. */
export async function bringBack(blob: string, size: number) {
  const library = path.basename(dir());
  const file = path.join(dir(), blob);
  if (!fs.existsSync(file)) {
    const tmp = path.join(dir(), randomUUID() + ".part");
    try {
      await fetchTo(blob, tmp);
      if (fs.statSync(tmp).size !== size) throw Error("The stored file has the wrong size");
      await fs.promises.rename(tmp, file);
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  }
  await exclusive(async () => {
    await (await remote()).setGone(library, [blob]);
    // Deleted while it was on its way here.
    if (!(await inUse([blob])).has(blob)) await discard([blob]);
  });
}
/** Downloads data from the bucket and makes sure it is what its name says. */
async function fetchTo(blob: string, target: string) {
  const source = await bucketFor()?.get(remoteKey(dir(), blob));
  if (!source) throw Error("Missing file data");
  const hash = createHash("sha256");
  await pipeline(
    Readable.fromWeb(source as Parameters<typeof Readable.fromWeb>[0]),
    new Transform({
      transform(chunk, _, done) {
        hash.update(chunk);
        done(null, chunk);
      },
    }),
    fs.createWriteStream(target),
  );
  if (hash.digest("hex") !== blob) throw Error("The stored file is damaged");
}
/** Programs that make previews need a real file, and it must not disappear while they read it. */
async function withFile<T>(file: string, work: (file: string) => Promise<T>, fetchable: boolean): Promise<T> {
  hold(file);
  let copy = "";
  try {
    if (!fs.existsSync(file) && fetchable && /^[a-f0-9]{64}$/.test(path.basename(file))) {
      copy = path.join(dir(), randomUUID() + ".part");
      await fetchTo(path.basename(file), copy);
    }
    return await work(copy || file);
  } finally {
    if (copy) fs.rmSync(copy, { force: true });
    release(file);
    if (!arriving.has(file) && postponed.delete(file))
      await exclusive(() => discard([path.basename(file)])).catch((e) => console.error("Could not remove stored data", e.message));
  }
}
/** Rewrites part of a library. Only the rows that differ are saved. */
async function change(work: (items: Item[]) => Item[], load = read) {
  const before = await load();
  const original = new Map(before.map((item) => [item.id, JSON.stringify(item)]));
  const after = work(before);
  if (!stored()) {
    save(after);
    return after;
  }
  const kept = new Set(after.map((item) => item.id));
  await (await db()).applyChanges(
    currentUser(),
    after.filter((item) => original.get(item.id) !== JSON.stringify(item)),
    [...original.keys()].filter((id) => !kept.has(id)),
  );
  return after;
}

export async function inventory() {
  return (await read()).map(
    ({
      id,
      name,
      parent,
      size,
      time,
      type,
      trash,
      share,
      shareExpiresAt,
      views,
      maxViews,
      blob,
    }) => ({
      id,
      name,
      parent,
      size,
      time,
      type,
      trash: !!trash,
      linked: !!share,
      shareExpiresAt,
      views,
      maxViews,
      sha256: blob,
    }),
  );
}
async function read(): Promise<Item[]> {
  if (stored()) return (await db()).listItems(currentUser());
  if (fs.existsSync(index())) return JSON.parse(fs.readFileSync(index(), "utf8"));
  const now = Date.now();
  const data: Item[] = [
    "Screenshots",
    "Recordings",
    "Design",
    "Wallpapers",
  ].map((name, i) => ({
    id: "d" + i,
    name,
    parent: "root",
    time: now - i * 3600000,
    size: 0,
    type: "folder",
  }));
  for (const [i, id] of [
    29, 83, 250, 10, 367, 106, 191, 57, 103, 145, 76, 274, 292, 49,
  ].entries()) {
    const size = fs.statSync(
      path.join(process.cwd(), "public/samples/" + id + ".jpg"),
    ).size;
    data.push({
      id: String(id),
      name: "IMG_" + (4821 - i) + ".jpg",
      parent: i < 8 ? "root" : "d3",
      type: "image/jpeg",
      time: now - 60000 * (8 + i * i * 42),
      size,
      star: i === 1 || i === 4,
    });
  }
  save(data);
  return data;
}
async function shareTaken(token: string) {
  if (stored()) return (await db()).nameTaken(token);
  return (await read()).some((item) => item.share === token);
}
function save(items: Item[]) {
  fs.mkdirSync(dir(), { recursive: true });
  fs.writeFileSync(index() + ".tmp", JSON.stringify(items));
  fs.renameSync(index() + ".tmp", index());
}
function local(req: Request) {
  const host = req.headers.get("host") || "";
  return (
    /^(localhost|127\.0\.0\.1|host\.localhost|files\.localhost)(:\d+)?$/.test(
      host,
    ) &&
    (!req.headers.has("origin") ||
      new URL(req.headers.get("origin")!).host === host)
  );
}
function error(status = 400) {
  return new Response(null, { status });
}
const pending = new Map<string, Promise<void>>();
let posters = Promise.resolve();
let compressing: Promise<unknown> = Promise.resolve();
/** The space that has to stay free on this server, so the database never runs into a full disk. */
const RESERVE = 536870912;
async function diskFree() {
  const disk = await fs.promises.statfs(instanceDir()).catch(() => null);
  return disk ? disk.bavail * disk.bsize - RESERVE : Infinity;
}
export async function diskFull(adding: number) {
  return (await diskFree()) < adding;
}
function makeThumb(file: string, target: string, video: boolean) {
  const existing = pending.get(target);
  if (existing) return existing;
  async function render() {
    const tmp = target + "." + randomUUID() + ".webp";
    try {
      if (video) {
        await promisify(execFile)(
          "ffmpeg",
          [
            "-nostdin",
            "-loglevel",
            "error",
            "-protocol_whitelist",
            "file",
            "-format_whitelist",
            "mov,matroska,webm,ogg",
            "-threads",
            "2",
            "-i",
            file,
            "-frames:v",
            "1",
            "-vf",
            "scale=320:320:force_original_aspect_ratio=decrease",
            "-an",
            "-c:v",
            "libwebp",
            tmp,
          ],
          { windowsHide: true, timeout: 15000 },
        );
      } else
        await sharp(file)
          .rotate()
          .resize(320, 320, { fit: "inside", withoutEnlargement: true })
          .webp({ quality: 78 })
          .toFile(tmp);
      await fs.promises.rename(tmp, target);
    } finally {
      pending.delete(target);
      await fs.promises.rm(tmp, { force: true });
    }
  }
  const job = video ? posters.then(render) : render();
  if (video) posters = job.catch(() => {});
  pending.set(target, job);
  return job;
}
/** Creates missing previews for the current library. */
export async function preparePreviews() {
  const counts = { generated: 0, cached: 0, failed: 0 };
  if (!stored() && !fs.existsSync(index())) return counts;
  const items = await read();
  const byId = new Map(items.map(item => [item.id, item]));
  const seen = new Set<string>();
  const cache = path.join(dir(), ".thumbs");
  function active(item: Item) {
    const ancestors = new Set<string>();
    let current: Item | undefined = item;
    while (current && !current.trash && !ancestors.has(current.id)) {
      if (current.parent === "root") return true;
      ancestors.add(current.id);
      current = byId.get(current.parent);
    }
    return false;
  }
  for (const item of items) {
    const key = item.blob;
    if (!key || seen.has(key) || !/^(image|video)\//.test(item.type) || !active(item)) continue;
    seen.add(key);
    if (!/^[a-f0-9]{64}$/.test(key)) {
      counts.failed++;
      continue;
    }
    const target = path.join(cache, key + ".webp");
    if (fs.existsSync(target)) {
      counts.cached++;
      continue;
    }
    try {
      await fs.promises.mkdir(cache, { recursive: true });
      const video = item.type.startsWith("video/");
      await withFile(path.join(dir(), key), (file) => makeThumb(file, target, video), !video);
      counts.generated++;
    } catch {
      counts.failed++;
    }
  }
  return counts;
}

/** Makes everything that needs the whole file, before it leaves this disk. */
export async function prepareMove(blob: string, type: string) {
  const video = type.startsWith("video/");
  if (!video && !type.startsWith("image/")) return;
  await serveThumb(path.join(dir(), blob), blob, video).then((thumb) => thumb?.body?.cancel());
  if (video) await videoDimensions(blob);
}
async function serveThumb(file: string, key: string, video: boolean) {
  const thumbDir = path.join(dir(), ".thumbs");
  const thumbPath = path.join(thumbDir, `${key}.webp`);
  try {
    if (!fs.existsSync(thumbPath)) {
      fs.mkdirSync(thumbDir, { recursive: true });
      // Videos get theirs before they move to a bucket. Fetching a whole one just for this is too much.
      await withFile(file, (source) => makeThumb(source, thumbPath, video), !video);
    }
    const stat = fs.statSync(thumbPath);
    return new Response(
      Readable.toWeb(fs.createReadStream(thumbPath)) as ReadableStream,
      {
        status: 200,
        headers: {
          "Content-Type": "image/webp",
          "Content-Length": String(stat.size),
          // A file never changes, only its name does.
          "Cache-Control": "private, max-age=31536000, immutable",
          "X-Content-Type-Options": "nosniff",
        },
      },
    );
  } catch {
    return null;
  }
}

export async function GET(req: Request) {
  if (!local(req)) return error(403);
  const url = new URL(req.url),
    id = url.searchParams.get("id");
  if (!id) {
    const headers: Record<string, string> = { "Cache-Control": "no-store" };
    if (stored()) {
      // Read first, so a change made in between is picked up by the next check.
      const revision = String(await (await db()).revisionOf(currentUser()));
      headers["X-Host-Revision"] = revision;
      const known = url.searchParams.get("revision");
      if (known === revision) return new Response(null, { status: 204, headers });
      if (known) return delta(known);
    }
    return Response.json(await dashboardItems(await read()), { headers });
  }
  const f = stored()
    ? await (await db()).getItem(currentUser(), id)
    : (await read()).find((x) => x.id === id);
  if (!f || f.type === "folder" || f.trash) return error(404);
  if (url.searchParams.has("thumb") && /^(image|video)\//.test(f.type)) {
    const file = f.blob
      ? path.join(dir(), f.blob)
      : path.join(process.cwd(), "public/samples", f.id + ".jpg");
    const video = f.type.startsWith("video/");
    const thumb = await serveThumb(file, f.blob || f.id, video);
    if (video && !thumb) return error(404);
    if (thumb) return thumb;
  }
  return serve(req, f);
}
function derive(id: string, password: string) {
  return new Promise<string>((resolve, reject) =>
    scrypt(password, id, 32, (err, key) =>
      err ? reject(err) : resolve("scrypt:" + key.toString("hex")),
    ),
  );
}
export async function shared(req: Request, token: string) {
  const extension = suffix(token);
  if (extension) token = token.slice(0, -extension.length);
  if (!process.env.HOST_DATABASE_URL || !/^[a-zA-Z0-9_-]{2,64}$/.test(token))
    return error(404);
  const found = await (await db()).itemByShare(token);
  if (!found) return error(404);
  return withUser(found.owner, () => openLink(req, found.item, extension));
}
/** Wrong passwords per link and visitor. Without a visitor address everybody shares one count, so it is higher. */
const guesses = new Map<string, { misses: number; until: number }>();
/** Passwords that were right a moment ago, so playing a video does not check them for every piece. */
const proofs = new Map<string, string>();
let deriving = 0;
async function checkPassword(req: Request, file: Item, given: string): Promise<string | 401 | 429> {
  const visitor = req.headers.get("x-host-visitor") || "";
  const remembered = createHash("sha256").update(file.id + "\0" + file.passwordHash + "\0" + given).digest("hex");
  const known = proofs.get(remembered);
  if (known) return known;
  const key = file.id + "\0" + visitor;
  const now = Date.now();
  if (guesses.size > 10000) for (const [name, row] of guesses) if (row.until < now) guesses.delete(name);
  const old = guesses.get(key);
  const state = old && old.until > now ? old : { misses: 0, until: now + 600000 };
  if (state.misses >= (visitor ? 10 : 60) || deriving >= 3) return 429;
  // Counted before checking, so many tries at once cannot slip past.
  state.misses++;
  guesses.set(key, state);
  deriving++;
  let proof: string;
  try {
    proof = file.passwordHash!.startsWith("scrypt:")
      ? await derive(file.id, given)
      : createHash("sha256").update(file.id + ":" + given).digest("hex");
  } finally {
    deriving--;
  }
  if (proof !== file.passwordHash) return 401;
  state.misses--;
  if (proofs.size >= 500) proofs.delete(proofs.keys().next().value!);
  proofs.set(remembered, proof);
  return proof;
}
/**
 * Players ask for a video in many pieces. One visitor's pieces count as one view for a few hours, or a
 * link with a view limit would stop in the middle. Without a visitor address every request counts.
 */
const watching = new Map<string, number>();
const WATCH_TIME = 4 * 3600000;
function watchKey(req: Request, f: Item) {
  const visitor = req.headers.get("x-host-visitor");
  return visitor && /^(video|audio)\//.test(f.type) ? f.id + "\0" + f.share + "\0" + visitor : undefined;
}
const isWatching = (key?: string) => !!key && (watching.get(key) ?? 0) > Date.now();
function ended(f: Item, req?: Request) {
  return !!f.trash || (!!f.shareExpiresAt && Date.now() > f.shareExpiresAt) ||
    (!!f.maxViews && (f.views ?? 0) >= f.maxViews && !(req && isWatching(watchKey(req, f))));
}
async function openLink(req: Request, file: Item, extension: string) {
  if (ended(file, req)) return error(404);
  if (extension && (file.type === "folder" || suffix(file.name).toLowerCase() !== extension.toLowerCase())) return error(404);
  const { getItem } = await db();
  const owner = currentUser();
  let p = file.parent;
  const seen = new Set<string>();
  while (p !== "root") {
    const parent = seen.has(p) ? undefined : await getItem(owner, p);
    if (!parent || parent.trash) return error(404);
    seen.add(p);
    p = parent.parent;
  }
  if (!file.passwordHash) return serveLink(req, file);
  const pw = req.headers.get("x-host-password");
  if (!pw) return error(401);
  let decoded: string;
  try {
    decoded = decodeURIComponent(pw);
  } catch {
    return error(401);
  }
  const proof = await checkPassword(req, file, decoded);
  return typeof proof === "number" ? error(proof) : serveLink(req, file, proof);
}
async function serveLink(req: Request, f: Item, proof?: string) {
  const { countView, itemsIn } = await db();
  const owner = currentUser();
  if ((!f.blob && f.type !== "folder") || ended(f, req)) return error(404);
  const url = new URL(req.url);
  if (f.passwordHash && f.passwordHash !== proof) return error(401);
  if(f.type==="folder"){
    if(!url.searchParams.has("metadata")) return error(404);
    const children=(await itemsIn(owner, f.id)).filter(i=>i.share && !i.trash && !i.passwordHash && (!i.shareExpiresAt || i.shareExpiresAt>Date.now()) && (!i.maxViews || (i.views??0)<i.maxViews))
      .map(({name,type,size,share,maxViews})=>({name,type,size,share,limited:!!maxViews}));
    return Response.json({name:f.name,type:f.type,size:0,children,reports:policy().reports,theme:ownTheme(),view:preferences()})
  }
  const video = f.type.startsWith("video/") && f.blob;
  if (url.searchParams.has("poster")) {
    if (f.maxViews) return error(404);
    if (video) return videoPoster(video);
    if (!f.blob || !f.type.startsWith("image/")) return error(404);
    const image = await serveThumb(path.join(dir(), f.blob), f.blob, false);
    if (!image) return error(404);
    image.headers.set("Cache-Control", "private,no-store");
    return image;
  }
  if (url.searchParams.has("metadata")) {
    return Response.json({
      name: f.name,
      type: f.type,
      size: f.size,
      dimensions: video ? await videoDimensions(video) : undefined,
      embed: f.embed,
      embedMode: f.embedMode,
      shareExpiresAt: f.shareExpiresAt,
      limited: !!f.maxViews,
      reports: policy().reports,
      theme: ownTheme(),
      view: preferences(),
    });
  }
  if (!f.maxViews) return serve(req, f);
  // Asking about a file is not looking at it.
  const key = watchKey(req, f);
  if (req.method !== "HEAD" && !isWatching(key)) {
    if (!(await countView(owner, f.id))) return error(404);
    if (key) {
      if (watching.size > 10000) for (const [name, until] of watching) if (until < Date.now()) watching.delete(name);
      watching.set(key, Date.now() + WATCH_TIME);
    }
  }
  const counted = await serve(req, f);
  counted.headers.set("Cache-Control", "private,no-store");
  counted.headers.delete("ETag");
  return counted;
}
async function serve(req: Request, f: Item) {
  const url = new URL(req.url),
    id = f.id;
  const headers = new Headers({
    "Content-Type": f.type,
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": /^(video|audio)\//.test(f.type)
      ? "default-src 'none'; media-src 'self'; object-src 'none'"
      : "default-src 'none'; sandbox",
    "Accept-Ranges": "bytes",
    "Cache-Control": "private,no-cache",
  });
  if (url.searchParams.has("download") || f.type === "application/octet-stream")
    headers.set(
      "Content-Disposition",
      "attachment; filename*=UTF-8''" + encodeURIComponent(f.name),
    );
  // The same data always has the same tag, so a browser that has it only asks whether it is still allowed.
  if (f.blob) {
    const tag = '"' + f.blob.slice(0, 32) + '"';
    headers.set("ETag", tag);
    if (!f.maxViews && !req.headers.has("range") && req.headers.get("if-none-match")?.includes(tag))
      return new Response(null, { status: 304, headers });
  }
  if (!f.size) return new Response(null, { headers });
  const range = req.headers.get("range"),
    m = range?.match(/^bytes=(\d*)-(\d*)$/);
  const start = m
    ? m[1]
      ? Number(m[1])
      : Math.max(0, f.size - Number(m[2]))
    : 0;
  const end = m?.[1] && m[2] ? Math.min(Number(m[2]), f.size - 1) : f.size - 1;
  if (start > end || (range && !m))
    return new Response(null, {
      status: 416,
      headers: { "Content-Range": "bytes */" + f.size },
    });
  if (m)
    headers.set("Content-Range", "bytes " + start + "-" + end + "/" + f.size);
  headers.set("Content-Length", String(end - start + 1));
  if (req.method === "HEAD") return new Response(null, { status: m ? 206 : 200, headers });
  try {
    const body = f.blob
      ? await openBlob(dir(), f.blob, { start, end })
      : await openBlob(path.join(process.cwd(), "public/samples"), id + ".jpg", { start, end });
    if (!body) return error(404);
    return new Response(body, { status: m ? 206 : 200, headers });
  } catch (e) {
    console.error("Could not read stored data:", (e as Error).message);
    return error(502);
  }
}
export async function POST(
  req: Request,
  staged?: { path: string; hash: string; size: number },
  limits?: Limits,
) {
  if (!local(req) || req.headers.get("x-host-ui") !== "1") return error(403);
  const url = new URL(req.url),
    name = url.searchParams.get("name")?.trim(),
    parent = url.searchParams.get("parent") || "root";
  if (!name || name.length > 255 || (!req.body && !staged)) return error();
  fs.mkdirSync(dir(), { recursive: true });
  const rules = policy();
  if (blocked(name, rules)) return error(415);
  const limit = rules.limit * 1048576;
  if (limit && Number(req.headers.get("content-length")) > limit)
    return error(413);
  const used = limits?.bytes || limits?.files ? await usage() : { files: 0, bytes: 0 };
  const known = !!staged && (await inUse([staged.hash])).has(staged.hash);
  const declared = staged?.size ?? (Number(req.headers.get("content-length")) || 0);
  const reason = overLimit(limits, used, known ? 0 : declared);
  if (reason) return full(reason);
  let free = !staged ? await diskFree() : Infinity;
  if (!staged && declared > free) return full("disk-full");
  const room = limits?.bytes ? limits.bytes - used.bytes : Infinity;
  const held: string[] = [];
  const settle = () => {
    for (const blob of held.splice(0)) {
      release(path.join(dir(), blob));
      touched.push(blob);
    }
  };
  const touched: string[] = [];
  const prefs = path.join(dir(), "embed.json");
  const settings = fs.existsSync(prefs)
    ? JSON.parse(fs.readFileSync(prefs, "utf8"))
    : {};
  const domain = resolveLinkOrigin(url.searchParams.get("domain"));
  if (!domain) return error(400);
  const access = url.searchParams.get("visibility");
  const publish =
    process.env.HOST_DATABASE_URL &&
    access !== "private" &&
    (access === "public" || settings.publicUploads === true);
  const id = randomUUID(),
    tmp = path.join(dir(), id + ".part"),
    hash = createHash("sha256");
  let size = staged?.size ?? 0;
  let outOfDisk = false;
  try {
    if (staged) {
      if (limit && size > limit) return error(413);
      await moveFile(staged.path, tmp);
    } else {
      let sinceCheck = 0;
      await pipeline(
        Readable.fromWeb(req.body as Parameters<typeof Readable.fromWeb>[0]),
        new Transform({
          transform(buf, _, cb) {
            size += buf.length;
            sinceCheck += buf.length;
            if (limit && size > limit)
              return cb(new Error("Upload exceeds limit"));
            if (size > room) return cb(new Error("Storage limit reached"));
            if (sinceCheck > free || sinceCheck >= 1048576) {
              sinceCheck = 0;
              void diskFree().then((left) => {
                free = left;
                if (free < 0) {
                  outOfDisk = true;
                  return cb(new Error("Disk full"));
                }
                hash.update(buf);
                cb(null, buf);
              }, cb);
              return;
            }
            hash.update(buf);
            cb(null, buf);
          },
        }),
        fs.createWriteStream(tmp),
      );
    }
    const blob = staged?.hash ?? hash.digest("hex");
    const folderThere = async () => {
      // Only the deleted folder itself is marked, not the ones inside it.
      const seen = new Set<string>();
      for (let at = parent; at !== "root"; ) {
        const folder = stored()
          ? await (await db()).getItem(currentUser(), at)
          : (await read()).find((i) => i.id === at);
        if (folder?.type !== "folder" || folder.trash || seen.has(at)) return false;
        seen.add(at);
        at = folder.parent;
      }
      return true;
    };
    if (!(await folderThere())) return error();
    held.push(blob);
    hold(path.join(dir(), blob));
    if (!fs.existsSync(path.join(dir(), blob)))
      fs.renameSync(tmp, path.join(dir(), blob));
    const mime = (req.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    let type = safeType(mime);

    // Optional Sharp image compression (when compression 1..99 is requested)
    const wantedFormat = (url.searchParams.get("compressionFormat") || "default").toLowerCase();
    const compFormat = (wantedFormat === "jpeg" ? "jpg" : wantedFormat) as CompressionFormat;
    const compression = Number(
      url.searchParams.get("compression") ||
        (["jpg", "png", "webp", "avif"].includes(compFormat) ? 15 : 0),
    );
    let finalBlob = blob;
    let finalSize = size;
    let finalName = name;
    if (
      compression >= 1 &&
      compression <= 99 &&
      type.startsWith("image/") &&
      type !== "image/gif"
    ) {
      if (!["default", "jpg", "png", "webp", "avif"].includes(compFormat)) return error(400);
      const targetFmt = compFormat === "default" ? "jpg" : compFormat;
      const convertedName = finalName.replace(/\.[^.]+$/, "") + "." + targetFmt;
      if (blocked(convertedName, rules)) return error(415);
      try {
        const quality = Math.max(10, Math.min(95, 100 - compression));
        const compTmp = path.join(dir(), id + ".comp");
        // One at a time and not for gigantic pictures, because this needs a lot of memory.
        const work = compressing.then(async () => {
          const pipe = sharp(path.join(dir(), blob), { limitInputPixels: 64e6 }).rotate();
          if (targetFmt === "png") await pipe.png({ quality }).toFile(compTmp);
          else if (targetFmt === "webp") await pipe.webp({ quality }).toFile(compTmp);
          else if (targetFmt === "avif") await pipe.avif({ quality }).toFile(compTmp);
          else await pipe.jpeg({ quality, mozjpeg: true }).toFile(compTmp);
        });
        compressing = work.catch(() => {});
        await work;
        const digest = createHash("sha256");
        for await (const chunk of fs.createReadStream(compTmp))
          digest.update(chunk);
        finalBlob = digest.digest("hex");
        finalSize = fs.statSync(compTmp).size;
        held.push(finalBlob);
        hold(path.join(dir(), finalBlob));
        if (!fs.existsSync(path.join(dir(), finalBlob))) {
          fs.renameSync(compTmp, path.join(dir(), finalBlob));
        } else {
          fs.rmSync(compTmp, { force: true });
        }
        const mimeMap: Record<string, string> = {
          jpg: "image/jpeg",
          png: "image/png",
          webp: "image/webp",
          avif: "image/avif",
        };
        type = mimeMap[targetFmt] || type;
        finalName = convertedName;
      } catch {
        // fallback to uncompressed original if sharp fails
      }
    }

    let password: string;
    try {
      password = decodeURIComponent(req.headers.get("x-host-lock") || "");
    } catch {
      return error(400);
    }
    const passwordHash =
      publish && password ? await derive(id, password) : undefined;
    const customSlug = url.searchParams.get("slug")?.trim() || "";
    if (customSlug && !/^[a-zA-Z0-9_-]{2,64}$/.test(customSlug)) {
      return error(400);
    }
    if (publish && customSlug && (await shareTaken(customSlug))) {
      return new Response("slug-taken", { status: 409 });
    }
    const format = (url.searchParams.get("format") || "random") as NameFormat;
    const expiresMs = Number(url.searchParams.get("expires") || 0);
    const maxViewsRaw = Number(url.searchParams.get("maxViews") || 0);
    const maxViews =
      Number.isInteger(maxViewsRaw) && maxViewsRaw > 0
        ? maxViewsRaw
        : undefined;
    const embedMode =
      (url.searchParams.get("embedMode") ||
        (settings.enabled === false ? "none" : "default")) === "none"
        ? ("none" as EmbedMode)
        : undefined;

    let share: string | undefined = (publish && customSlug) || undefined;
    if (!share && publish) {
      let candidate = generateSlug(format, finalName);
      while (await shareTaken(candidate)) {
        candidate = generateSlug("random", finalName);
      }
      share = candidate;
    }
    if (format === "random") {
      const stem = share && !customSlug ? share : generateSlug("random", finalName);
      finalName = stem + path.extname(finalName);
      // Checked again, because the ending is taken from the name in another way here.
      if (blocked(finalName, rules)) return error(415);
    }
    const shareExpiresAt =
      share && Number.isFinite(expiresMs) && expiresMs > 0
        ? Date.now() + expiresMs
        : undefined;
    const item: Item = {
      id,
      name: finalName,
      ...(url.searchParams.get("favorite") === "1" ? { star: true } : {}),
      parent,
      size: finalSize,
      time: Date.now(),
      type,
      blob: finalBlob,
      share,
      domain,
      ...(shareExpiresAt ? { shareExpiresAt } : {}),
      ...(maxViews ? { maxViews, views: 0 } : {}),
      ...(passwordHash ? { passwordHash } : {}),
      ...(embedMode ? { embedMode } : {}),
    };
    const late = await exclusive(async () => {
      // Checked again here, so uploads running side by side cannot slip past together.
      const reason =
        (limits?.bytes || limits?.files) &&
        overLimit(limits, await usage(), (await inUse([finalBlob])).has(finalBlob) ? 0 : finalSize);
      if (reason) return full(reason);
      // The folder may have been deleted in the meantime. A file in it would never show up anywhere.
      if (!(await folderThere())) return error();
      try {
        if (stored()) await (await db()).applyChanges(currentUser(), [item]);
        else save([item, ...(await read())]);
      } catch (e) {
        // Somebody else took the link a moment ago.
        if (stored() && (await db()).isDuplicate(e)) return new Response("slug-taken", { status: 409 });
        throw e;
      }
      settle();
    });
    if (late) return late;
    await log("upload", finalName);
    return Response.json({ id, share, embedMode, extension: suffix(finalName) });
  } catch (e) {
    if (outOfDisk) return full("disk-full");
    if (limit && size > limit) return error(413);
    if (!staged && size > room) return full("storage-limit");
    throw e;
  } finally {
    fs.rmSync(tmp, { force: true });
    // Left behind when a picture could not be compressed.
    fs.rmSync(path.join(dir(), id + ".comp"), { force: true });
    settle();
    // Drops data nothing kept, such as a refused upload or the original of a compressed image.
    if (touched.length) await exclusive(() => discard(touched));
  }
}
/** Deletes one file for good, wherever it is. Used by administrators. */
export async function removeFile(id: string, actor?: string) {
  return exclusive(async () => {
    const item = await (await db()).getItem(currentUser(), id);
    if (!item || item.type === "folder") return false;
    await (await db()).applyChanges(currentUser(), [], [id]);
    if (item.blob) await discard([item.blob]);
    await log("file-delete", item.name, 1, actor);
    return true;
  });
}
/** Ends the public link of one file. Used by administrators after a report. */
export async function unshareFile(id: string, actor: string) {
  return exclusive(async () => {
    const item = await (await db()).getItem(currentUser(), id);
    if (!item?.share) return false;
    const { share: _share, legacyPublic: _public, shareExpiresAt: _expires, passwordHash: _password, ...rest } = item;
    await (await db()).applyChanges(currentUser(), [rest]);
    await log("file-unshare", item.name, 1, actor);
    return true;
  });
}
/** Only what changed since a revision the dashboard already has. */
async function delta(known: string) {
  const { revision, items, removed } = await (await db()).changesSince(currentUser(), Number(known) || 0);
  return Response.json(
    { items: await dashboardItems(items), removed },
    { headers: { "Cache-Control": "no-store", "X-Host-Revision": String(revision), "X-Host-Delta": "1" } },
  );
}
export async function PATCH(req: Request) {
  if (!local(req) || req.headers.get("x-host-ui") !== "1") return error(403);
  const { ids, action, value } = await req.json();
  if (ids !== undefined && !(Array.isArray(ids) && ids.every((id) => typeof id === "string"))) return error();
  const known = stored() ? new URL(req.url).searchParams.get("revision") : null;
  return exclusive(() => update(ids ?? [], action, value, known));
}
function cleanTags(value: unknown) {
  if (!Array.isArray(value)) return [];
  const tags = new Map<string, string>();
  for (const entry of value) {
    const tag = typeof entry === "string" ? entry.trim().slice(0, 40) : "";
    if (tag && !tags.has(tag.toLowerCase())) tags.set(tag.toLowerCase(), tag);
  }
  return [...tags.values()].slice(0, 20);
}
async function update(ids: string[], action: string, value: any, known: string | null) {
  let refused = 0;
  const rules = policy();
  const done = new Map<"trash" | "restore" | "delete" | "share" | "unshare", string[]>();
  const note = (kind: "trash" | "restore" | "delete" | "share" | "unshare", name: string) =>
    void (done.get(kind) ?? done.set(kind, []).get(kind)!).push(name);
  const dropped: string[] = [];
  const wanted = new Set(ids);
  const items = await change((items) => {
    if (action === "purge") {
      // Only things already in Trash, with everything inside a trashed folder.
      const gone = new Set(
        items.filter((i) => i.trash && (value === "all" || wanted.has(i.id))).map((i) => i.id),
      );
      for (let before = -1; before !== gone.size; ) {
        before = gone.size;
        for (const i of items) if (gone.has(i.parent)) gone.add(i.id);
      }
      done.set("delete", items.filter((i) => gone.has(i.id)).map((i) => i.name));
      dropped.push(...items.flatMap((i) => (gone.has(i.id) && i.blob ? [i.blob] : [])));
      return items.filter((i) => !gone.has(i.id));
    }
    const target = items.filter((i) => wanted.has(i.id));
    if (action === "folder" || action === "move") {
      let p = action === "folder" ? ids[0] : value;
      const seen = new Set<string>();
      while (p !== "root") {
        if (seen.has(p)) {
          refused = 400;
          return items;
        }
        seen.add(p);
        const folder = items.find(
          (i) => i.id === p && i.type === "folder" && !i.trash,
        );
        if (!folder || (action === "move" && target.includes(folder))) {
          refused = 400;
          return items;
        }
        p = folder.parent;
      }
    }
    if (
      ["folder", "rename"].includes(action) &&
      (typeof value !== "string" || !value.trim() || value.length > 255)
    ) {
      refused = 400;
      return items;
    }
    if (
      action === "rename" &&
      // A file that already had this ending from before the rule can still be renamed.
      target.some((i) => i.type !== "folder" &&
        blocked(value, { ...rules, blocked: rules.blocked.filter((ext) => !blocked(i.name, { ...rules, blocked: [ext] })) }))
    ) {
      refused = 415;
      return items;
    }
    if (action === "folder")
      items.unshift({
        id: randomUUID(),
        name: value.trim(),
        parent: ids[0],
        size: 0,
        type: "folder",
        time: Date.now(),
      });
    else
      for (const i of target) {
        if (
          action === "publish" &&
          (i.blob || i.type==="folder") &&
          stored() &&
          !i.trash
        ) {
          if (!i.share) {
            note("share", i.name);
            // A new link starts with all of its views.
            if (i.maxViews) i.views = 0;
          }
          i.share ??= randomUUID();
          if (typeof value === "number" && value > 0) {
            i.shareExpiresAt = Date.now() + value;
          } else if (value === null || value === 0) {
            delete i.shareExpiresAt;
          }
        }
        if (action === "revoke" || action === "trash") {
          if (action === "revoke" && i.share) note("unshare", i.name);
          delete i.legacyPublic;
          delete i.share;
          delete i.shareExpiresAt;
          delete i.passwordHash;
        }
        if (action === "embed") {
          if (!value || typeof value !== "object") {
            delete i.embed;
          } else {
            const next: EmbedOverride = {};
            if (typeof value.title === "string" && value.title.trim())
              next.title = value.title.trim().slice(0, 150);
            if (typeof value.description === "string" && value.description.trim())
              next.description = value.description.trim().slice(0, 300);
            if (
              typeof value.color === "string" &&
              /^#[a-f0-9]{6}$/i.test(value.color)
            )
              next.color = value.color;
            if (typeof value.media === "boolean") next.media = value.media;
            if (Object.keys(next).length) i.embed = next;
            else delete i.embed;
          }
        }
        if (action === "tags") {
          const tags = cleanTags(value);
          if (tags.length) i.tags = tags;
          else delete i.tags;
        }
        if (action === "rename") i.name = value.trim();
        if (action === "move") i.parent = value;
        if (action === "star") i.star = !i.star;
        if (action === "trash") {
          i.trash = !i.trash;
          note(i.trash ? "trash" : "restore", i.name);
        }
      }
    return items;
  }, stored() ? async () => (await db()).itemsFor(currentUser(), ids, action, value) : read);
  if (refused) return error(refused);
  if (dropped.length) await discard(dropped);
  for (const [kind, names] of done) await log(kind, names[0], names.length);
  return known ? delta(known) : Response.json(await dashboardItems(stored() ? await read() : items));
}
const dimensions = new Map<string, Promise<{width:number; height:number} | undefined>>();
export function videoDimensions(blob: string) {
  const file = path.join(dir(), blob);
  const cached = dimensions.get(file);
  if (cached) return cached;
  // Kept beside the preview, because the video itself may move to a bucket.
  const saved = path.join(dir(), ".thumbs", blob + ".json");
  try {
    return Promise.resolve(JSON.parse(fs.readFileSync(saved, "utf8")).size ?? undefined);
  } catch {}
  if (!fs.existsSync(file)) return Promise.resolve(undefined);
  const probe = withFile(file, () => promisify(execFile)("ffprobe", [
    "-v", "error", "-protocol_whitelist", "file", "-format_whitelist", "mov,matroska,webm,ogg",
    "-select_streams", "v:0", "-show_entries", "stream=width,height",
    "-of", "csv=p=0", file,
  ], {timeout:3000}), false).then(({stdout}) => {
    const [width,height] = stdout.trim().split(",").map(Number);
    const size = width > 0 && height > 0 ? {width,height} : undefined;
    fs.mkdirSync(path.dirname(saved), { recursive: true });
    fs.writeFileSync(saved, JSON.stringify({ size: size ?? null }));
    return size;
  }).catch(()=>undefined);
  if (dimensions.size >= 1024) dimensions.clear();
  dimensions.set(file,probe);
  return probe;
}

export async function videoPoster(blob: string) {
  const response = await serveThumb(path.join(dir(),blob),blob,true);
  if (!response) return error(404);
  response.headers.set("Cache-Control","private,no-store");
  return response;
}
