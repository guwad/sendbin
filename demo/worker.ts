import { deadLink } from "../app/dead-link";
import { isSharedEmbed, SHARED } from "../app/embed";
import { sharePage } from "../app/share-page";
import { isTheme } from "../app/theme";
import { generateSlug } from "../app/upload-options";
import { ownTheme, preferences, sharedTheme, standardSite } from "./stand-ins";
import { fresh, state, use, type Item } from "./state";

// The whole server of the demo. It runs in the visitor's browser and answers the dashboard's requests there.
declare const VERSION: string;
declare const SIZES: Record<string, number>;
const worker = self as any;
const DAY = 86400000;
/** Somebody who comes back after this long starts over. */
const STALE = 2 * 3600000;

// The browser may stop this script at any moment, so every change is saved right away.
let opened: Promise<IDBDatabase> | undefined;
const store = () => (opened ??= new Promise((done, failed) => {
  const request = indexedDB.open("sendbin-demo", 1);
  request.onupgradeneeded = () => request.result.createObjectStore("kept");
  request.onsuccess = () => done(request.result);
  request.onerror = () => failed(request.error);
}));
async function kept<T>(mode: IDBTransactionMode, work: (rows: IDBObjectStore) => IDBRequest<T>) {
  const change = (await store()).transaction("kept", mode);
  return new Promise<T>((done, failed) => {
    const request = work(change.objectStore("kept"));
    change.oncomplete = () => done(request.result);
    change.onerror = change.onabort = () => failed(change.error);
  });
}
function save() {
  state.at = Date.now();
  return kept("readwrite", (rows) => rows.put({ version: VERSION, state }, "state"));
}
async function reset() {
  await kept("readwrite", (rows) => rows.clear());
  use(fresh(SIZES));
  await save();
}
let loading: Promise<void> | undefined;
const ready = () => (loading ??= (async () => {
  const found = await kept("readonly", (rows) => rows.get("state"));
  if (found?.version === VERSION && Date.now() - found.state.at < STALE) use(found.state);
  else await reset();
})().catch(() => use(fresh(SIZES))));
/** One change at a time, like on the real thing. */
let line: Promise<unknown> = Promise.resolve();
function inLine<T>(work: () => Promise<T>): Promise<T> {
  const turn = line.then(work);
  line = turn.catch(() => {});
  return turn;
}

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
const code = (status: number, text: string | null = null) => new Response(text, { status });
/** For what a demo cannot do. The page tells people. */
async function off(message = "That is switched off in the demo.") {
  for (const page of await worker.clients.matchAll({ type: "window" })) page.postMessage(message);
  return json({ message }, 400);
}
function note(kind: string, subject: string | null = null, count = 1, userName = "You") {
  const mine = userName === "You";
  const id = Math.max(Date.now(), (state.events[0]?.id ?? 0) + 1);
  state.events.unshift({ id, at: new Date().toISOString(), userName, actorName: mine ? null : "You", kind, subject, count, mine, ip: null, agent: null });
  state.events.length = Math.min(state.events.length, 200);
}

async function serve(req: Request, item: Item, download: boolean) {
  const data = await (await fetch("/demo-files/" + item.sample)).blob();
  const headers: Record<string, string> = {
    "content-type": item.type,
    "x-content-type-options": "nosniff",
    "accept-ranges": "bytes",
    "cache-control": "no-store",
    "content-security-policy": /^(video|audio)\//.test(item.type) ? "default-src 'none'; media-src 'self'" : "default-src 'none'; sandbox",
  };
  if (download || item.type === "application/octet-stream")
    headers["content-disposition"] = "attachment; filename*=UTF-8''" + encodeURIComponent(item.name);
  const [, from, to] = req.headers.get("range")?.match(/^bytes=(\d*)-(\d*)$/) ?? [];
  if (!from && !to) return new Response(data, { headers });
  const start = from ? Number(from) : Math.max(0, data.size - Number(to));
  const end = from && to ? Math.min(Number(to), data.size - 1) : data.size - 1;
  if (start > end) return new Response(null, { status: 416, headers: { "content-range": "bytes */" + data.size } });
  return new Response(data.slice(start, end + 1), {
    status: 206,
    headers: { ...headers, "content-range": `bytes ${start}-${end}/${data.size}`, "content-length": String(end - start + 1) },
  });
}
const thumb = (item: Item) => fetch("/demo-files/thumbs/" + item.sample + ".webp");

const listed = () => state.items.map(({ sample, ...item }) => ({ ...item, blob: sample }));
/** Adds everything that is in these folders. */
function inside(ids: Set<string>) {
  for (let before = -1; before !== ids.size; ) {
    before = ids.size;
    for (const item of state.items) if (ids.has(item.parent)) ids.add(item.id);
  }
  return ids;
}
const remove = (ids: Set<string>) => void (state.items = state.items.filter((item) => !ids.has(item.id)));
async function change(req: Request) {
  const { ids = [], action, value } = await req.json() as { ids?: string[]; action: string; value?: any };
  const target = state.items.filter((item) => ids.includes(item.id));
  const named = typeof value === "string" ? value.trim().slice(0, 255) : "";
  if (action === "purge") {
    const gone = inside(new Set(state.items.filter((item) => item.trash && (value === "all" || ids.includes(item.id))).map((item) => item.id)));
    if (gone.size) note("delete", state.items.find((item) => gone.has(item.id))!.name, gone.size);
    remove(gone);
  } else if (action === "folder") {
    if (!named) return code(400);
    state.items.unshift({ id: crypto.randomUUID(), name: named, parent: ids[0] ?? "root", type: "folder", size: 0, time: Date.now() });
  } else {
    if (action === "rename" && !named) return code(400);
    const place = state.items.find((item) => item.id === value);
    if (action === "move" && value !== "root" && (place?.type !== "folder" || inside(new Set(ids)).has(value))) return code(400);
    for (const item of target) {
      if (action === "publish" && !item.trash) {
        if (!item.share) {
          note("share", item.name);
          item.views = 0;
        }
        item.share ??= generateSlug("random", item.name);
        if (typeof value === "number" && value > 0) item.shareExpiresAt = Date.now() + value;
        else if (value === null || value === 0) delete item.shareExpiresAt;
      }
      if (action === "revoke" || action === "trash") {
        delete item.share;
        delete item.shareExpiresAt;
      }
      if (action === "trash") {
        item.trash = !item.trash;
        note(item.trash ? "trash" : "restore", item.name);
      }
      if (action === "rename") item.name = named;
      if (action === "move") item.parent = value;
      if (action === "star") item.star = !item.star;
      if (action === "tags" && Array.isArray(value))
        item.tags = [...new Set(value.map((tag) => String(tag).trim().slice(0, 40)).filter(Boolean))].slice(0, 20);
      if (action === "embed") item.embed = value && typeof value === "object" ? value : undefined;
    }
  }
  await save();
  return json(listed());
}
function usage() {
  const files = state.items.filter((item) => item.type !== "folder");
  return { files: files.length, bytes: files.reduce((sum, item) => sum + item.size, 0) };
}
const invite = () => location.origin + "/invite/demo-" + generateSlug("random", "x");
async function users(req: Request, query: URLSearchParams) {
  if (req.method === "GET") {
    const viewed = query.get("files");
    if (viewed && viewed !== "you") return json([]);
    if (viewed) {
      const wanted = (query.get("q") ?? "").toLowerCase();
      return json(state.items.filter((item) => item.type !== "folder" && item.name.toLowerCase().includes(wanted))
        .map(({ id, name, size, time, trash, share }) => ({ id, name, size, time, trash: !!trash, shared: !!share })));
    }
    return json({
      users: state.people.map(({ role, days, ...row }) => ({
        ...row, admin: role !== "user", owner: role === "owner", self: row.id === "you", createdAt: new Date(state.at - days * DAY).toISOString(),
        limits: { bytes: (row.storageLimit ?? state.rules.storage) * 1048576, files: row.fileLimit ?? state.rules.files },
        ...(row.id === "you" ? usage() : {}),
      })),
      invites: state.invites, signup: state.rules.signup, unlimited: !state.rules.storage,
    });
  }
  if (req.method === "DELETE") {
    const person = state.people.find((row) => row.id === query.get("id"));
    const file = query.get("file");
    if (file) remove(new Set([file]));
    else if (person && person.role !== "owner") {
      state.people = state.people.filter((row) => row !== person);
      note("account-delete", person.name);
    }
    await save();
    return code(204);
  }
  const { action, id, role, days, value, storage, files } = await req.json();
  const person = state.people.find((row) => row.id === id);
  let answer = code(204);
  if (action === "invite") {
    state.invites.push({ id: crypto.randomUUID(), role, expiresAt: new Date(Date.now() + days * DAY).toISOString() });
    note("invite", role === "admin" ? "Administrator" : "Member");
    answer = json({ url: invite() });
  } else if (action === "signup") {
    state.rules.signup = value;
    note("signup", { invite: "invited people", ask: "after approval", open: "everybody" }[value as "ask"]);
  } else if (action === "revoke") state.invites = state.invites.filter((row) => row.id !== id);
  else if (!person || person.role === "owner") return code(409);
  else if (action === "reset") {
    note("reset", null, 1, person.name);
    answer = json({ url: invite() });
  } else if (action === "role") {
    person.role = value;
    note("role", value === "admin" ? "Administrator" : "Member", 1, person.name);
  } else if (action === "disable") {
    person.disabled = value;
    person.pending = false;
    note(value ? "disable" : "enable", null, 1, person.name);
  } else if (action === "approve") {
    person.disabled = person.pending = false;
    note("approve", null, 1, person.name);
  } else if (action === "limits") {
    person.storageLimit = storage;
    person.fileLimit = files;
    note("limits", null, 1, person.name);
  } else if (action === "twoFactor") {
    person.twoFactor = false;
    note("2fa-reset", null, 1, person.name);
  }
  await save();
  return answer;
}
async function admin(req: Request, query: URLSearchParams) {
  if (req.method === "PUT") {
    state.rules = { ...state.rules, ...(await req.json()), signup: state.rules.signup };
    note("rules");
    await save();
    return code(204);
  }
  const files = state.items.filter((item) => item.type !== "folder");
  const trash = files.filter((item) => item.trash);
  if (query.has("check")) return json({ checked: files.length, count: 0, issues: [] });
  if (query.has("export"))
    return new Response(JSON.stringify({ items: listed() }, null, 2), {
      headers: { "content-type": "application/json", "content-disposition": 'attachment; filename="sendbin-demo.json"' },
    });
  return json({
    version: "demo", demo: false, owner: true, domains: [location.host], rules: state.rules, reports: state.reports.length,
    ...usage(), folders: state.items.length - files.length, trash: trash.length, empty: 0, links: files.filter((item) => item.share).length,
    saved: 0, trashOnly: trash.reduce((sum, item) => sum + item.size, 0), disk: { total: 500e9, free: 312e9 },
  });
}
const branding = () => ({
  name: state.brand.name || "Sendbin", message: state.brand.message, logo: state.brand.logo, theme: sharedTheme(), embed: state.embed, ownColors: !!state.own,
});
async function brand(req: Request) {
  if (req.method === "PUT") {
    const data = await req.json();
    if ((data.theme && !isTheme(data.theme)) || (data.embed && !isSharedEmbed(data.embed))) return code(400);
    if (data.logo) {
      const picture = await (await fetch(data.logo)).blob();
      await kept("readwrite", (rows) => rows.put(picture, "logo"));
      state.brand.logo = String(Date.now());
    } else if (data.logo === null) state.brand.logo = "";
    state.brand.name = data.name === "Sendbin" ? "" : String(data.name ?? "").slice(0, 40);
    state.brand.message = String(data.message ?? "").slice(0, 160);
    if (data.theme) state.theme = data.theme;
    if (data.embed) state.embed = Object.fromEntries(SHARED.map((key) => [key, data.embed[key]])) as typeof state.embed;
    note("brand", branding().name);
    await save();
  }
  return json(branding());
}
async function links(req: Request, query: URLSearchParams) {
  if (req.method === "GET") return json(state.links);
  if (req.method === "DELETE") {
    state.links = state.links.filter((row) => row.code !== query.get("code"));
    note("link-remove", query.get("code"));
    await save();
    return code(204);
  }
  const { destination, code: wanted, days } = await req.json();
  const ending = wanted?.trim() || generateSlug("random", "x");
  if (!URL.canParse(destination) || !/^https?:/i.test(destination) || !/^[\w-]{2,64}$/.test(ending)) return code(400);
  if (state.links.some((row) => row.code === ending) || state.items.some((item) => item.share === ending)) return code(409);
  state.links.unshift({
    code: ending, destination, clicks: 0, createdAt: new Date().toISOString(), expiresAt: days ? new Date(Date.now() + days * DAY).toISOString() : null,
  });
  note("link-add", ending);
  await save();
  return json({ code: ending, url: location.origin + "/s/" + ending });
}
const backups = (more = {}) => json({
  ready: true, folder: true, kind: "folder", bucket: null, every: state.backup.every, keep: state.backup.keep, running: null,
  last: { at: state.backup.last, added: 0, missing: 0, ...usage() }, times: [0, 1, 2, 3].map((n) => state.backup.last - n * DAY), ...more,
});

async function api(req: Request, path: string, query: URLSearchParams): Promise<Response> {
  const get = req.method === "GET";
  switch (path) {
    case "start":
      return json({
        brand: branding(), theme: ownTheme(), raw: !preferences().enabled, reports: state.reports.length, avatar: state.avatar,
        waiting: state.people.filter((row) => row.pending).length,
      });
    case "again":
      await reset();
      return code(204);
    case "library": {
      if (req.method === "PATCH") return change(req);
      if (req.method === "POST") return off("Uploading is switched off in the demo.");
      if (!query.has("id")) return json(listed());
      const item = state.items.find((row) => row.id === query.get("id"));
      if (!item || item.type === "folder") return code(404);
      return query.has("thumb") ? thumb(item) : serve(req, item, query.has("download"));
    }
    case "admin": return admin(req, query);
    case "users": return users(req, query);
    case "brand": return brand(req);
    case "links": return links(req, query);
    case "theme": {
      const { theme } = await req.json();
      if (!isTheme(theme)) return code(400);
      const shared = sharedTheme();
      state.own = theme.accent === shared.accent && theme.background === shared.background ? undefined : theme;
      await save();
      return code(204);
    }
    case "embeds": {
      if (!get) {
        const { avatar, standard: _, ...prefs } = await req.json();
        if (avatar !== undefined) state.avatar = avatar || "";
        state.prefs = { ...prefs, site: prefs.site === standardSite() ? "" : prefs.site };
        await save();
      }
      return json({ ...preferences(), standard: { ...state.embed, site: standardSite(), theme: sharedTheme() } });
    }
    case "activity": {
      const before = Number(query.get("before") || Infinity);
      return json(state.events.filter((row) => (query.get("scope") !== "mine" || row.mine) && row.id < before));
    }
    case "reports": {
      if (get) return json(state.reports);
      const { item, action } = await req.json();
      const found = state.items.find((row) => row.id === item);
      if (action === "link" && found) delete found.share;
      if (action === "delete") remove(new Set([item]));
      state.reports = state.reports.filter((row) => row.item !== item);
      await save();
      return code(204);
    }
    case "report": return code(204);
    case "sharex": return get ? json([]) : off();
    case "storage": return get ? json({ target: "disk", bucket: null, moved: { files: 0, bytes: 0 }, total: usage(), busy: false }) : off();
    case "import": return get ? json({ phase: "idle", done: 0, total: 0, results: [], shelf: { files: [], folders: [] } }) : off();
    case "backups": {
      if (get) return backups();
      const { action, kind, every, keep } = await req.json();
      if (action === "key") return backups({ key: "ONLY-A-DEMO-KEY" });
      if (action === "save" && kind === "bucket") return off();
      if (action === "save") Object.assign(state.backup, { every, keep });
      if (action === "run") state.backup.last = Date.now();
      await save();
      return backups();
    }
    // The dashboard then tries the ordinary way, which explains it.
    case "tus": return code(404);
  }
  const device = { id: "here", token: "here", userAgent: navigator.userAgent, createdAt: new Date(state.at).toISOString() };
  if (path === "auth/get-session") return json({ user: { id: "you", name: "You", twoFactorEnabled: false }, session: device });
  if (path === "auth/list-accounts") return json([{ providerId: "credential" }]);
  if (path === "auth/list-sessions") return json([device]);
  if (path === "auth/passkey/list-user-passkeys") return json([]);
  if (path === "auth/sign-out") {
    await reset();
    return json({ success: true });
  }
  return off();
}

async function shared(req: Request, kind: string, address: string, query: URLSearchParams): Promise<Response> {
  const token = decodeURIComponent(address).replace(/\.[a-z0-9]{1,12}$/i, "");
  const link = kind === "s" && state.links.find((row) => row.code === token);
  if (link) {
    link.clicks++;
    await save();
    return Response.redirect(link.destination, 302);
  }
  const item = state.items.find((row) => row.share === token);
  if (!item || item.trash || (item.shareExpiresAt && item.shareExpiresAt < Date.now()) || (item.maxViews && (item.views ?? 0) >= item.maxViews))
    return deadLink(req);
  if (query.has("poster")) return thumb(item);
  const page = location.origin + "/s/" + token;
  if (item.type === "folder") {
    const children = state.items.filter((row) => row.parent === item.id && row.share && !row.trash)
      .map(({ name, type, size, share, maxViews }) => ({ name, type, size, share: share!, limited: !!maxViews }));
    return sharePage({ ...item, children }, page, preferences(), { theme: ownTheme() });
  }
  if (kind === "raw" || query.has("raw") || query.has("download")) {
    // The later pieces of a video belong to the same view.
    if (item.maxViews && !/^bytes=[1-9]/.test(req.headers.get("range") ?? "")) {
      item.views = (item.views ?? 0) + 1;
      await save();
    }
    return serve(req, item, query.has("download"));
  }
  return sharePage(item, page + "?raw", preferences(), { page, theme: ownTheme(), token: state.rules.reports ? token : undefined });
}

worker.addEventListener("install", () => worker.skipWaiting());
worker.addEventListener("activate", (event: any) => event.waitUntil(worker.clients.claim()));
worker.addEventListener("fetch", (event: any) => {
  const req: Request = event.request;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  const [, area, ...rest] = url.pathname.split("/");
  const answer = (work: () => Promise<Response>) =>
    event.respondWith(ready().then(work).catch((error: unknown) => {
      console.error(error);
      return code(500);
    }));
  const work = () => api(req, rest.join("/"), url.searchParams);
  if (area === "api") return answer(req.method === "GET" ? work : () => inLine(work));
  if (["s", "raw", "u"].includes(area) && rest[0]) return answer(() => shared(req, area === "u" ? "s" : area, rest[0], url.searchParams));
  if (area === "brand-logo")
    return answer(async () => {
      const picture: Blob | undefined = await kept("readonly", (rows) => rows.get("logo"));
      return picture ? new Response(picture) : fetch("/icon.svg");
    });
  if (["login", "invite", "register", "setup"].includes(area) && req.mode === "navigate") event.respondWith(Response.redirect("/", 302));
});
