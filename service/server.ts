import multipart from "@fastify/multipart";
import { HashStore } from "./hash-store";
import { skipRest, webBody } from "./web-body";
import { Server as TusServer, type Upload } from "@tus/server";
import { database, identity, keyUser } from "../db/runtime";
import { currentUser, instanceDir, withUser } from "../app/space";
import { clearDeleted, removeAccount, removeUserFile, settleReport } from "./accounts";
import { clearOldEvents, record } from "../db/events";
import { clearRemoved } from "../db/items";
import { limitsFor } from "../db/limits";
import { setupPass } from "../db/first-run";
import { changeBackups, changeRestore, describeBackups, restoreProgress } from "./backup/jobs";
import { changeStorage, describeStorage } from "./offload";
import { act, clearStaging, describe, expireImports, receive, refusal, unreserve, type Scope } from "./import/jobs";
import { AsyncLocalStorage } from "node:async_hooks";
import Fastify, { type FastifyError, type FastifyReply, type FastifyRequest } from "fastify";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import * as storage from "../app/api/library/storage";
import { resolveLinkOrigin } from "./domains";

async function readJson(stream: AsyncIterable<Buffer>) {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of stream) {
    bytes += chunk.length;
    if (bytes > 1048576) return undefined;
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString()) ?? {};
  } catch {
    return undefined;
  }
}

/** Errors we did not write ourselves can contain database queries and paths on the server. */
function hideError(error: FastifyError, _req: FastifyRequest, reply: FastifyReply) {
  const status = error.statusCode ?? 500;
  if (status < 500) return reply.code(status).send({ message: error.message });
  // The outer message of a failed query lists its values, such as names and password hashes.
  console.error("Request failed:", (error.cause as Error | undefined)?.message ?? error.message);
  return reply.code(status).send({ message: "Something went wrong" });
}

type Saved = { share?: string; id: string; embedMode?: string; extension: string };
/** The address an uploader shows after a file is saved. */
const linkFor = ({ share, id, embedMode, extension }: Saved, origin: string) =>
  new URL(
    share ? (embedMode === "none" ? "/raw/" : "/s/") + share + extension : "/share/" + id,
    share ? origin : process.env.BETTER_AUTH_URL!,
  ).href;

/**
 * Shared files on an address of their own. Nothing else is served here, so a harmful file
 * is never on the same site as anybody's sign-in.
 */
export function createFilesServer() {
  const server = Fastify({ logger: false });
  server.setErrorHandler(hideError);
  server.options("/raw/:token", async (_req, reply) =>
    reply
      .code(204)
      .headers({
        "access-control-allow-origin": "*",
        "access-control-allow-methods": "GET, HEAD, OPTIONS",
        "access-control-allow-headers": "Range, If-None-Match",
        "access-control-max-age": "86400",
      })
      .send(),
  );
  server.route<{ Params: { token: string }; Querystring: { download?: string } }>({
    url: "/raw/:token",
    method: ["GET", "HEAD"],
    async handler(req, reply) {
      const download = req.query.download !== undefined;
      const range = req.headers.range;
      const ipHeader = process.env.HOST_IP_HEADER?.toLowerCase();
      const rawVisitor = ipHeader && req.headers[ipHeader];
      const visitor = typeof rawVisitor === "string" ? rawVisitor.slice(0, 100) : "";
      const r = await storage.shared(
        new Request("http://localhost/" + (download ? "?download" : ""), {
          method: req.method,
          headers: {
            ...(range ? { range } : {}),
            ...(visitor ? { "x-host-visitor": visitor } : {}),
            "if-none-match": String(req.headers["if-none-match"] || ""),
          },
        }),
        req.params.token,
      );
      // Links with a password stay on the main address, where the browser asks for it.
      if (r.status === 401) return reply.code(404).send();
      reply.code(r.status);
      r.headers.forEach((v, k) => reply.header(k, v));
      if (!download && /^(image|audio|video)\/|^text\/plain/.test(r.headers.get("content-type") || ""))
        reply.removeHeader("content-disposition");
      reply.headers({
        "access-control-allow-origin": "*",
        "access-control-expose-headers": "Content-Range, Content-Length",
        "cross-origin-resource-policy": "cross-origin",
        "referrer-policy": "no-referrer",
      });
      return reply.send(r.body ? Readable.fromWeb(r.body as Parameters<typeof Readable.fromWeb>[0]) : null);
    },
  });
  return server;
}

/** After a restore the whole app starts again, so nothing keeps working with the old secret. */
export function createServer({ restart = () => {} }: { restart?: () => void } = {}) {
  const server = Fastify({ logger: false });
  server.setErrorHandler(hideError);
  const users = new WeakMap<object, string>();
  /** Runs a request inside the library of the user it was authenticated as. */
  const asUser = <T>(req: { raw: object }, work: () => T) =>
    withUser(users.get(req.raw) ?? "", work);
  server.removeAllContentTypeParsers();
  server.addContentTypeParser("*", (_req, stream, done) => done(null, stream));
  server.route<{ Params: { token: string } }>({
    url: "/public/:token",
    // Named here, because the HEAD route Fastify adds by itself fails on an empty answer.
    method: ["GET", "HEAD"],
    async handler(req, reply) {
      const r = await storage.shared(
        new Request("http://localhost" + req.raw.url, {
          method: req.method,
          headers: {
            "x-host-password": String(req.headers["x-host-password"] || ""),
            "x-host-visitor": String(req.headers["x-host-visitor"] || ""),
            "if-none-match": String(req.headers["if-none-match"] || ""),
            ...(req.headers.range ? { range: req.headers.range } : {}),
          },
        }),
        req.params.token,
      );
      reply.code(r.status);
      r.headers.forEach((v, k) => reply.header(k, v));
      return reply.send(
        r.body
          ? Readable.fromWeb(r.body as Parameters<typeof Readable.fromWeb>[0])
          : null,
      );
    },
  });
  server.route({
    url: "/api/library",
    method: ["GET", "POST", "PATCH"],
    exposeHeadRoute: false,
    async onRequest(req, reply) {
      const user =
        process.env.HOST_DATABASE_URL &&
        (await identity(new Headers({ cookie: req.headers.cookie || "" })));
      if (!user) return reply.code(401).send();
      users.set(req.raw, user.id);
    },
    async handler(req, reply) {
      const method = req.method as "GET" | "POST" | "PATCH";
      const headers = new Headers({ host: "localhost" });
      for (const key of [
        "content-type",
        "content-length",
        "origin",
        "x-host-lock",
        "x-host-ui",
        "range",
      ]) {
        const value = req.headers[key];
        if (typeof value === "string") headers.set(key, value);
      }
      if (headers.has("origin")) {
        if (
          headers.get("origin") !== new URL(process.env.BETTER_AUTH_URL!).origin
        )
          return reply.code(403).send();
        headers.delete("origin");
      }
      let body: BodyInit | undefined;
      if (method === "PATCH") {
        let bytes = 0;
        const chunks: Buffer[] = [];
        for await (const chunk of req.raw) {
          bytes += chunk.length;
          if (bytes > 1024 * 1024) return reply.code(413).send();
          chunks.push(chunk);
        }
        body = Buffer.concat(chunks);
      } else if (method === "POST")
        body = webBody(req.raw);
      const request = new Request("http://localhost" + req.raw.url, {
        method,
        headers,
        body,
        duplex: "half",
      } as RequestInit);
      const limits = method === "POST" ? await limitsFor(users.get(req.raw)!) : undefined;
      const result = await asUser(req, () =>
        method === "POST"
          ? storage.POST(request, undefined, limits).finally(() => skipRest(req.raw))
          : storage[method](request),
      );
      reply.code(result.status);
      result.headers.forEach((v, k) => reply.header(k, v));
      return reply.send(
        result.body
          ? Readable.fromWeb(
              result.body as Parameters<typeof Readable.fromWeb>[0],
            )
          : null,
      );
    },
  });
  server.register(async (uploads) => {
    await uploads.register(multipart, {
      limits: { files: 1, fields: 0, fileSize: Number.MAX_SAFE_INTEGER },
    });
    uploads.post(
      "/api/upload",
      {
        onRequest: async (req, reply) => {
          const user = await keyUser(req.headers.authorization);
          if (!user) return reply.code(401).send();
          users.set(req.raw, user);
        },
      },
      async (req, reply) => {
        const part = await req.file();
        if (!part || !part.filename) return reply.code(400).send();
        const reqUrl = new URL("http://localhost" + req.url);
        const linkOrigin = resolveLinkOrigin(reqUrl.searchParams.get("domain"));
        if (!linkOrigin) {
          part.file.resume();
          return reply.code(400).send({ error: "Unverified link domain" });
        }
        const url = new URL("http://localhost/api/library");
        url.searchParams.set("name", part.filename);
        for (const k of [
          "visibility",
          "format",
          "expires",
          "maxViews",
          "compression",
          "compressionFormat",
          "embedMode",
          "parent",
          "slug",
          "domain",
        ]) {
          const v = reqUrl.searchParams.get(k);
          if (v) url.searchParams.set(k, v);
        }
        const limits = await limitsFor(users.get(req.raw)!);
        const result = await asUser(req, () => storage.POST(
          new Request(url, {
            method: "POST",
            headers: {
              host: "localhost",
              "x-host-ui": "1",
              "content-type": part.mimetype,
              "x-host-lock": String(req.headers["x-host-lock"] || ""),
            },
            body: webBody(part.file),
            duplex: "half",
          } as RequestInit),
          undefined,
          limits,
        ).finally(() => skipRest(req.raw)));
        if (!result.ok) return reply.code(result.status).send(await result.text());
        const saved: Saved = await result.json();
        return { url: linkFor(saved, linkOrigin), public: !!saved.share };
      },
    );
  });

  // Resumable tus uploads (/api/tus and /api/tus/*)
  const tusDir =
    process.env.HOST_TUS_DIR || path.join(os.tmpdir(), "host-tus");
  fs.mkdirSync(tusDir, { recursive: true });
  const reserved = new Map<string, { owner: string; size: number }>();
  const activeCreate = new AsyncLocalStorage<string[]>();
  const uploadOwner = (meta?: Record<string, string | null>) => meta?.owner || "";
  /** Complete uploads that are being saved, and the last ones that were, for senders that lost the answer. */
  const saving = new Map<string, Promise<void>>();
  const saved = new Map<string, { owner: string; size: number; headers: Record<string, string> }>();
  async function remember(upload: Upload, work: () => Promise<{ headers?: Record<string, string> }>) {
    const result = work();
    saving.set(upload.id, result.then(() => {}, () => {}));
    try {
      const { headers = {} } = await result;
      if (saved.size >= 1000) saved.delete(saved.keys().next().value!);
      saved.set(upload.id, { owner: uploadOwner(upload.metadata), size: upload.size!, headers });
      return { headers };
    } finally {
      saving.delete(upload.id);
    }
  }
  const tusStore = new HashStore({
    directory: tusDir,
    async kept(id) {
      await saving.get(id);
      return saved.has(id);
    },
    onRemove: (id) => {
      const entry = reserved.get(id);
      reserved.delete(id);
      if (entry) unreserve(entry.owner, id);
    },
  });
  const unfinished = async () => {
    const found = [];
    for (const name of await fs.promises.readdir(tusDir)) {
      if (!name.endsWith(".json")) continue;
      const id = name.slice(0, -5);
      const info = await tusStore.configstore.get(id).catch(() => undefined);
      const file = await fs.promises.stat(path.join(tusDir, id)).catch(() => undefined);
      if (info && file)
        found.push({
          id,
          owner: uploadOwner(info.metadata),
          size: info.size ?? 0,
          touched: file.mtimeMs,
        });
    }
    return found;
  };
  // Abandoned uploads count towards a person's limit, so they are cleared after three idle days.
  const sweep = async () => {
    expireImports();
    if (process.env.HOST_DATABASE_URL) {
      await clearOldEvents(database());
      await clearRemoved();
    }
    for (const upload of await unfinished())
      if (upload.touched < Date.now() - 3 * 86400000) {
        unreserve(upload.owner, upload.id);
        await tusStore.remove(upload.id);
      }
    // Half-written files that a restart left in a library. Nothing refers to them, and no limit counts them.
    for (const library of await fs.promises.readdir(instanceDir()).catch(() => [])) {
      if (!/^[a-f0-9]{64}$/.test(library)) continue;
      const folder = path.join(instanceDir(), library);
      for (const name of (await fs.promises.readdir(folder).catch(() => [])).filter((n) => /\.(part|comp)$/.test(n))) {
        const info = await fs.promises.stat(path.join(folder, name)).catch(() => undefined);
        if (info && info.mtimeMs < Date.now() - 86400000) await fs.promises.rm(path.join(folder, name), { force: true });
      }
    }
  };
  const sweeper = setInterval(() => void sweep().catch(() => {}), 3600000);
  sweeper.unref();
  server.addHook("onClose", async () => clearInterval(sweeper));
  void sweep().catch(() => {});
  const tus = new TusServer({
    path: "/api/tus",
    datastore: tusStore,
    maxSize: async (req, id) => {
      const limit = storage.policy().limit * 1048576;
      if (!limit) return Number.MAX_SAFE_INTEGER;
      if (
        req.headers
          .get("upload-metadata")
          ?.split(",")
          .some((entry) => entry.trim().split(" ")[0] === "import")
      )
        return Number.MAX_SAFE_INTEGER;
      if (id && (await tusStore.configstore.get(id).catch(() => undefined))?.metadata?.import)
        return Number.MAX_SAFE_INTEGER;
      return limit;
    },
    async onUploadCreate(_req, upload) {
      if (upload.size === undefined) throw { status_code: 400, body: "Size required" };
      const owner = currentUser();
      const part = upload.metadata;
      if (part?.import) {
        // Part of an import. It is not a file in anybody's library yet.
        const pendingDisk = [...reserved.values()].reduce((total, row) => total + row.size, 0);
        const reason = (await storage.diskFull(upload.size + pendingDisk))
          ? "disk-full"
          : await refusal(owner, part, upload.size, upload.id);
        if (reason) throw { status_code: 413, body: reason };
        reserved.set(upload.id, { owner, size: upload.size });
        activeCreate.getStore()?.push(upload.id);
        return { metadata: { ...part, owner } };
      }
      if (
        storage.blocked(
          upload.metadata?.filename || upload.metadata?.name || upload.id,
        )
      )
        throw { status_code: 415, body: "Blocked extension" };
      // Again here, because the check before this one lets anything pass that claims to belong to an import.
      const limit = storage.policy().limit * 1048576;
      if (limit && upload.size > limit) throw { status_code: 413, body: "Maximum size exceeded\n" };
      const limits = await limitsFor(owner);
      await storage.exclusive(async () => {
        const pendingDisk = [...reserved.values()].reduce((total, row) => total + row.size, 0);
        if (await storage.diskFull(upload.size! + pendingDisk)) throw { status_code: 413, body: "disk-full" };
        if (limits.bytes || limits.files) {
          const waiting = (await unfinished()).filter(
            (row) => row.owner === owner && row.id !== upload.id,
          );
          const seen = new Set(waiting.map((row) => row.id));
          const inFlight = [...reserved].filter(
            ([id, row]) => row.owner === owner && id !== upload.id && !seen.has(id),
          );
          const used = await storage.usage();
          const reason = storage.overLimit(
            limits,
            {
              files: used.files + waiting.length + inFlight.length,
              bytes:
                used.bytes +
                waiting.reduce((total, row) => total + row.size, 0) +
                inFlight.reduce((total, [, row]) => total + row.size, 0),
            },
            upload.size!,
          );
          if (reason) throw { status_code: 413, body: reason };
        }
        reserved.set(upload.id, { owner, size: upload.size! });
        activeCreate.getStore()?.push(upload.id);
      });
      // Set here so a client cannot start an upload in another library.
      return { metadata: { ...upload.metadata, owner } };
    },
    respectForwardedHeaders: true,
    // Errors we did not write ourselves can contain paths on the server.
    onResponseError(_req, error) {
      if ("status_code" in error) return;
      console.error("Upload failed:", error);
      return { status_code: 500, body: "Upload failed" };
    },
    onUploadFinish: (_req, upload) => remember(upload, async () => {
      const filePath = path.join(tusDir, upload.id);
      const meta = upload.metadata || {};
      if (meta.import) {
        try {
          await receive(filePath, uploadOwner(meta), meta, upload.id);
        } finally {
          reserved.delete(upload.id);
          unreserve(uploadOwner(meta), upload.id);
          await tusStore.remove(upload.id).catch(() => {});
          await fs.promises.rm(`${filePath}.json`, { force: true });
        }
        return {};
      }
      const filename = meta.filename || meta.name || upload.id;
      const parent = meta.parent || "";
      const visibility = meta.visibility || "";
      const mime = meta.filetype || "application/octet-stream";
      const url = new URL("http://localhost/api/library");
      url.searchParams.set("name", filename);
      if (parent) url.searchParams.set("parent", parent);
      if (meta.favorite === "1") url.searchParams.set("favorite", "1");
      for (const k of [
        "domain",
        "slug",
        "format",
        "expires",
        "maxViews",
        "compression",
        "compressionFormat",
        "embedMode",
      ])
        if (meta[k]) url.searchParams.set(k, meta[k]!);
      if (visibility) url.searchParams.set("visibility", visibility);
      try {
        const lock = _req.headers.get("x-host-lock") || "";
        if (meta.locked === "1" && !lock)
          throw { status_code: 400, body: "Missing link password" };
        const staged = await tusStore.finish(upload.id, upload.size!);
        const limits = await limitsFor(uploadOwner(meta));
        const result = await withUser(uploadOwner(meta), () => storage.POST(
          new Request(url, {
            method: "POST",
            headers: {
              host: "localhost",
              "x-host-ui": "1",
              "content-type": mime,
              "x-host-lock": lock,
            },
          }),
          staged,
          limits,
        ));
        if (result.status >= 400 && result.status < 500)
          throw { status_code: result.status, body: await result.text() };
        if (!result.ok) {
          throw new Error(`Storage failed (${result.status})`);
        }
        const saved = await result.json();
        return {
          headers: {
            "x-host-file-id": String(saved.id || ""),
            "x-host-url": linkFor(saved, resolveLinkOrigin(meta.domain)!),
            ...(saved.share ? { "x-host-share": String(saved.share) } : {}),
          },
        };
      } finally {
        reserved.delete(upload.id);
        await fs.promises.rm(filePath, { force: true }).catch(() => {});
        await fs.promises
          .rm(`${filePath}.json`, { force: true })
          .catch(() => {});
      }
    }),
  });

  // Lives here because this process also receives uploads, so it can stop them first.
  clearDeleted();
  clearStaging();
  const administrator = async (headers: Record<string, unknown>) => {
    const user =
      process.env.HOST_DATABASE_URL &&
      (await identity(new Headers({ cookie: String(headers.cookie || "") })));
    if (!user) return 401;
    const allowed =
      user.admin &&
      headers["x-host-ui"] === "1" &&
      headers.origin === new URL(process.env.BETTER_AUTH_URL!).origin;
    return allowed ? user : 403;
  };
  const importer = async (req: { headers: Record<string, unknown>; query: unknown }, writes: boolean) => {
    const user =
      process.env.HOST_DATABASE_URL &&
      (await identity(new Headers({ cookie: String(req.headers.cookie || "") })));
    if (!user) return 401;
    const scope: Scope = (req.query as { scope?: string }).scope === "everyone" ? "everyone" : "mine";
    const trusted =
      !writes ||
      (req.headers["x-host-ui"] === "1" &&
        req.headers.origin === new URL(process.env.BETTER_AUTH_URL!).origin);
    if (!trusted || (scope === "everyone" && !user.admin)) return 403;
    return { id: user.id, scope, owner: user.owner };
  };
  server.get("/api/import", async (req, reply) => {
    const who = await importer(req, false);
    if (typeof who === "number") return reply.code(who).send({});
    return describe(who.id, who.scope);
  });
  server.post("/api/import", async (req, reply) => {
    const who = await importer(req, true);
    if (typeof who === "number") return reply.code(who).send({});
    const data = await readJson(req.raw);
    if (!data) return reply.code(400).send({});
    const { status, body } = await act(who.id, who.scope, data, who.owner);
    return reply.code(status).send(body);
  });
  // Both can copy everybody's files to another place, so only the owner may use them.
  for (const [url, describe, change] of [
    ["/api/storage", describeStorage, changeStorage],
    ["/api/backups", describeBackups, changeBackups],
  ] as const) {
    server.get(url, async (req, reply) => {
      const user = process.env.HOST_DATABASE_URL && (await identity(new Headers({ cookie: req.headers.cookie || "" })));
      if (!user) return reply.code(401).send({});
      if (!user.owner) return reply.code(403).send({});
      return describe();
    });
    server.post(url, async (req, reply) => {
      const user = await administrator(req.headers);
      if (typeof user === "number") return reply.code(user).send({});
      if (!user.owner) return reply.code(403).send({});
      const data = await readJson(req.raw);
      if (!data) return reply.code(400).send({});
      const { status, body } = await change(data);
      if (status === 200 && !["run", "key"].includes(data.action))
        await record(database(), { user: user.id, kind: url === "/api/storage" ? "storage" : "backups" });
      return reply.code(status).send(body);
    });
  }
  // The website checks the setup code and vouches for it with this header.
  server.post("/api/restore", async (req, reply) => {
    if (req.headers["x-host-setup"] !== setupPass()) return reply.code(403).send({});
    const data = await readJson(req.raw);
    if (!data) return reply.code(400).send({});
    const { status, body } = await changeRestore(data, restart);
    return reply.code(status).send(body);
  });
  server.get("/api/restore", async (req, reply) => {
    const found = restoreProgress(String((req.query as { id?: string }).id));
    return found ?? reply.code(404).send({});
  });
  server.post("/api/reports", async (req, reply) => {
    const user = await administrator(req.headers);
    if (typeof user === "number") return reply.code(user).send();
    const data = await readJson(req.raw);
    if (typeof data?.owner !== "string" || typeof data.item !== "string" || !["link", "delete"].includes(data.action))
      return reply.code(400).send();
    return reply.code(await settleReport(data.owner, data.item, user, data.action)).send();
  });
  server.delete<{ Params: { id: string } }>("/api/users/:id", async (req, reply) => {
    const user = await administrator(req.headers);
    if (typeof user === "number") return reply.code(user).send();
    return reply.code(await removeAccount(req.params.id, user.id, tusDir)).send();
  });
  server.delete<{ Params: { id: string; file: string } }>(
    "/api/users/:id/files/:file",
    async (req, reply) => {
      const user = await administrator(req.headers);
      if (typeof user === "number") return reply.code(user).send();
      return reply.code(await removeUserFile(req.params.id, req.params.file, user.id)).send();
    },
  );

  async function tusUser(req: {
    headers: Record<string, string | string[] | undefined>;
  }) {
    if (!process.env.HOST_DATABASE_URL) return null;
    const { cookie, authorization } = req.headers;
    const session =
      typeof cookie === "string" && (await identity(new Headers({ cookie })));
    if (session) return session.id;
    return keyUser(typeof authorization === "string" ? authorization : null);
  }

  server.all("/api/tus", async (req, reply) => {
    const user = await tusUser(req);
    if (!user) return reply.code(401).send();
    reply.hijack();
    const made: string[] = [];
    try {
      await withUser(user, () => activeCreate.run(made, () => tus.handle(req.raw, reply.raw)));
    } finally {
      for (const id of made) {
        reserved.delete(id);
        if (!fs.existsSync(path.join(tusDir, id + ".json"))) unreserve(user, id);
      }
    }
  });
  server.all<{ Params: { id: string } }>("/api/tus/:id", async (req, reply) => {
    const user = await tusUser(req);
    if (!user) return reply.code(401).send();
    const { id } = req.params;
    /** Answers a sender that asks about an upload that was saved. */
    const known = async () => {
      if (req.method !== "HEAD") return false;
      await saving.get(id);
      const done = saved.get(id);
      if (done?.owner !== user) return false;
      reply.headers({
        "tus-resumable": "1.0.0",
        "cache-control": "no-store",
        "upload-offset": String(done.size),
        "upload-length": String(done.size),
        ...done.headers,
      });
      return true;
    };
    if (await known()) return reply.send();
    const upload = /^[a-zA-Z0-9_-]+$/.test(id)
      ? await tusStore.configstore.get(id).catch(() => undefined)
      : undefined;
    // Same answer as an upload that does not exist.
    if (!upload || uploadOwner(upload.metadata) !== user)
      return (await known()) ? reply.send() : reply.code(404).send();
    if (req.method === "HEAD") {
      const version = req.headers["tus-resumable"];
      const result = await withUser(user, () => tus.handleWeb(new Request("http://localhost" + req.raw.url, {
        method: "HEAD",
        headers: typeof version === "string" ? { "tus-resumable": version } : {},
      })));
      // The last piece may have been saved while this waited for it. Its data has moved by then.
      if (await known()) return reply.send();
      reply.code(result.status);
      result.headers.forEach((value, name) => {
        if (name !== "content-length" && name !== "connection") reply.header(name, value);
      });
      return reply.send();
    }
    reply.hijack();
    try {
      await withUser(user, () => tus.handle(req.raw, reply.raw));
    } finally {
      if (req.method === "DELETE") unreserve(user, id);
    }
  });

  return server;
}
