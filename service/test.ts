import { relayTus } from "./tus-relay";
import { createHash } from "node:crypto";
import EmbeddedPostgres from "embedded-postgres";
import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import os from "node:os";
import assert from "node:assert/strict";

async function run() {
  const cwd = process.cwd(),
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "host-integration-")),
    password = randomBytes(24).toString("hex");
  const pg = new EmbeddedPostgres({
    databaseDir: path.join(tmp, "pg"),
    password,
    port: 55486,
    persistent: false,
    authMethod: "scram-sha-256",
    postgresFlags: ["-h", "127.0.0.1"],
    onLog: () => {},
  });
  await pg.initialise();
  await pg.start();
  try {
    Object.assign(process.env, {
      HOST_TUS_DIR: path.join(tmp, "tus"),
      HOST_DATABASE_URL:
        "postgres://postgres:" + password + "@127.0.0.1:55486/postgres",
      BETTER_AUTH_SECRET: randomBytes(48).toString("hex"),
      BETTER_AUTH_URL: "http://localhost:3481",
    });
    const email = "owner@example.org",
      pw = randomBytes(20).toString("hex");
    const output = execFileSync(
      process.execPath,
      ["--import", "tsx", "db/setup.ts"],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          HOST_OWNER_EMAIL: email,
          HOST_INITIAL_PASSWORD: pw,
        },
        timeout: 15000,
      },
    );
    process.env.HOST_OWNER_ID = output.trim().split("HOST_OWNER_ID=")[1];
    assert.ok(process.env.HOST_OWNER_ID);
    process.chdir(tmp);
    const { auth } = await import("../db/runtime");
    const login = await auth()!.api.signInEmail({
      body: { email, password: pw },
      asResponse: true,
    });
    const cookie = login.headers.get("set-cookie")!.split(";")[0];
    const { createServer } = await import("./server");
    const headers = {
      cookie,
      "x-host-ui": "1",
      "content-type": "application/octet-stream",
    };
    const server = createServer();
    const base =
      (await server.listen({ host: "127.0.0.1", port: 0 })) + "/api/library";
    try {
      assert.equal((await fetch(base)).status, 401);
      const routes = await import("../app/api/sharex/route");
      const sessionHeaders = {
        cookie,
        origin: "http://localhost:3481",
        "x-host-ui": "1",
        "content-type": "application/json",
      };
      const authRequest = (method: string, body?: object) =>
        auth()!.handler(new Request("http://localhost:3481/api/auth/" + method, {
          headers: sessionHeaders, method: body ? "POST" : "GET", body: body && JSON.stringify(body),
        }));
      const self = (await (await authRequest("get-session")).json()).session;
      await auth()!.api.signInEmail({ body: { email, password: pw }, asResponse: true });
      const devices = await (await authRequest("list-sessions")).json();
      const other = devices.find((d: {id:string}) => d.id !== self.id);
      assert.ok(other?.token);
      assert.equal((await authRequest("revoke-session", { token: other.token })).status, 200);
      const remaining = (await (await authRequest("list-sessions")).json()).map((d: {id:string})=>d.id);
      assert.ok(remaining.includes(self.id) && !remaining.includes(other.id) && remaining.length === devices.length - 1);
      const endpoint = "http://localhost:3481/api/sharex";
      process.env.HOST_SHAREX_ORIGIN = "https://upload.example.com:8443";
      const profile = await (
        await routes.POST(
          new Request(endpoint + "?format=date&maxViews=3&embedMode=none", {
            headers: sessionHeaders,
            method: "POST",
          }),
        )
      ).json();
      delete process.env.HOST_SHAREX_ORIGIN;
      assert.equal(new URL(profile.RequestURL).origin, "https://upload.example.com:8443");
      assert.equal(new URL(profile.RequestURL).pathname, "/api/upload");
      assert.equal(
        new URL(profile.RequestURL).searchParams.get("maxViews"),
        "3",
      );
      assert.equal(profile.Version, "14.1.0");
      assert.equal(profile.FileFormName, "file");
      const [credential] = await (
        await routes.GET(new Request(endpoint, { headers: sessionHeaders }))
      ).json();
      assert.ok(credential.id && !credential.key);
      async function sharex() {
        const data = new FormData();
        data.append(
          "file",
          new Blob(["image"], { type: "image/png" }),
          "capture.png",
        );
        return fetch(new URL("/api/upload", base), {
          method: "POST",
          headers: { authorization: profile.Headers.Authorization },
          body: data,
        });
      }
      const uploaded = await sharex();
      assert.equal(uploaded.status, 200);
      assert.equal((await uploaded.json()).public, false);
      if (process.env.TEST_LARGE === "1") {
        const source = path.join(tmp, "recording.bin");
        const expected = createHash("sha256");
        for (let i = 0; i < 105; i++) {
          const chunk = Buffer.alloc(1048576, i);
          fs.appendFileSync(source, chunk);
          expected.update(chunk);
        }
        const form = new FormData();
        form.append("file", await fs.openAsBlob(source), "recording.bin");
        const response = await fetch(new URL("/api/upload?visibility=public", base), {
          method: "POST",
          headers: { authorization: profile.Headers.Authorization },
          body: form,
        });
        assert.equal(response.status, 200);
        const { url } = await response.json();
        const match = /^\/s\/([a-zA-Z0-9]{6})\.bin$/.exec(new URL(url).pathname);
        assert.ok(match, "Expected a six-character public ShareX URL");
        const media = new URL("/public/" + match[1], base);
        const full = await fetch(media);
        assert.equal(full.status, 200);
        const actual = createHash("sha256");
        const stream = full.body!.getReader();
        while (true) {
          const part = await stream.read();
          if (part.done) break;
          actual.update(part.value);
        }
        assert.equal(actual.digest("hex"), expected.digest("hex"));
        const tail = await fetch(media, { headers: { Range: "bytes=-16" } });
        assert.equal(tail.status, 206);
        assert.deepEqual(Buffer.from(await tail.arrayBuffer()), Buffer.alloc(16, 104));
        console.log("105 MiB ShareX multipart upload, public download and suffix range passed");
      }
      await routes.DELETE(
        new Request(endpoint, {
          headers: sessionHeaders,
          method: "DELETE",
          body: JSON.stringify({ keyId: credential.id }),
        }),
      );
      assert.equal((await sharex()).status, 401);
      for (const tool of ["Shell", "Flameshot"]) {
        const result = await routes.POST(new Request(endpoint + "?visibility=public&format=date", {
          method: "POST", headers: sessionHeaders, body: JSON.stringify({ tool }),
        }));
        assert.equal(result.status, 200);
        const script = await result.text();
        assert.ok(script.includes("visibility=public") && script.includes("format=date"));
        assert.equal(script.includes("flameshot gui --raw"), tool === "Flameshot");
        assert.ok(script.includes("Authorization: Bearer "));
        const [key] = await (await routes.GET(new Request(endpoint, { headers: sessionHeaders }))).json();
        assert.ok(key.name.includes(tool));
        await routes.DELETE(new Request(endpoint, {
          method: "DELETE", headers: sessionHeaders, body: JSON.stringify({ keyId: key.id }),
        }));
      }
      const tusHeaders = { cookie, "Tus-Resumable": "1.0.0" };
      const created = await fetch(new URL("/api/tus", base), {
        method: "POST",
        headers: {
          ...tusHeaders,
          "Upload-Length": "10",
          "Upload-Metadata":
            "filename " + Buffer.from("resume.bin").toString("base64"),
        },
      });
      assert.equal(created.status, 201);
      const location = new URL(created.headers.get("location")!, base);
      const patch = (offset: number, body: string) =>
        fetch(location, {
          method: "PATCH",
          headers: {
            ...tusHeaders,
            "Content-Type": "application/offset+octet-stream",
            "Upload-Offset": String(offset),
          },
          body,
        });
      assert.equal((await patch(0, "abc")).status, 204);
      const check = await fetch(location, {
        method: "HEAD",
        headers: tusHeaders,
      });
      assert.equal(check.headers.get("upload-offset"), "3");
      const resumed = await patch(3, "defghij");
      assert.equal(resumed.status, 204);
      const resumedId = resumed.headers.get("x-host-file-id");
      assert.ok(resumedId);
      assert.equal(
        await (await fetch(base + "?id=" + resumedId, { headers })).text(),
        "abcdefghij",
      );
      console.log("Interrupted tus upload resumed at verified offset");
      const { Upload } = await import("tus-js-client");
      const payload = randomBytes(256 * 1024);
      const options = {
        endpoint: new URL("/api/tus", base).href,
        headers: { cookie },
        chunkSize: 65536,
        storeFingerprintForResuming: false,
        metadata: { filename: "paused.bin" },
      };
      const pausedUrl = await new Promise<string>((resolve, reject) => {
        const first = new Upload(payload, {
          ...options,
          onError: reject,
          onChunkComplete() {
            void first.abort(false).then(() => resolve(first.url!), reject);
          },
        });
        first.start();
      });
      const pausedHead = await fetch(pausedUrl, { method: "HEAD", headers: tusHeaders });
      assert.equal(pausedHead.headers.get("upload-offset"), "65536");
      const completedId = await new Promise<string | undefined>((resolve, reject) => {
        new Upload(payload, {
          ...options,
          uploadUrl: pausedUrl,
          onError: reject,
          onSuccess: ({ lastResponse }) => resolve(lastResponse.getHeader("x-host-file-id") || undefined),
        }).start();
      });
      assert.ok(completedId);
      const completed = await fetch(base + "?id=" + completedId, { headers });
      assert.deepEqual(Buffer.from(await completed.arrayBuffer()), payload);
      console.log("Paused and resumed with a fresh tus client and verified file contents");
      const relay = (path: string, init: RequestInit) =>
        relayTus(
          new Request("http://localhost:3481" + path, init),
          new URL(base).origin,
        );
      assert.equal(
        (
          await relay("/api/tus", {
            method: "POST",
            headers: { "Tus-Resumable": "1.0.0", "Upload-Length": "10" },
          })
        ).status,
        401,
      );
      const secured = await relay("/api/tus", {
        method: "POST",
        headers: {
          ...tusHeaders,
          "Upload-Length": "3",
          "Upload-Metadata":
            "filename YS50eHQ=,visibility cHVibGlj,locked MQ==,slug cHJvdGVjdGVkLXRlc3Q=",
        },
      });
      assert.equal(secured.status, 201);
      const finished = await relay(secured.headers.get("location")!, {
        method: "PATCH",
        headers: {
          ...tusHeaders,
          "Content-Type": "application/offset+octet-stream",
          "Upload-Offset": "0",
          "x-host-lock": "demo%20lock",
        },
        body: "abc",
      });
      assert.equal(finished.status, 204);
      const securedToken = finished.headers.get("x-host-share");
      assert.equal(securedToken, "protected-test");
      const securedLink = new URL("/public/" + securedToken, base);
      assert.equal((await fetch(securedLink)).status, 401);
      assert.equal(
        await (
          await fetch(securedLink, {
            headers: { "x-host-password": "demo%20lock" },
          })
        ).text(),
        "abc",
      );
      const admin = await import("../app/api/admin/route");
      const adminUrl = "http://localhost:3481/api/admin";
      assert.equal((await admin.GET(new Request(adminUrl))).status, 401);
      const rules = (limit: number, blocked: string[], chunk = 5) =>
        admin.PUT(
          new Request(adminUrl, {
            method: "PUT",
            headers: sessionHeaders,
            body: JSON.stringify({ limit, blocked, chunk, storage: 0, files: 0 }),
          }),
        );
      assert.equal((await rules(-1, [])).status, 400);
      assert.equal((await rules(0, [], 500)).status, 400);
      assert.equal((await rules(0, [], 0)).status, 204);
      assert.equal((await (await admin.GET(new Request(adminUrl, { headers: sessionHeaders }))).json()).rules.chunk, 0);
      assert.equal((await rules(1, ["exe"])).status, 204);
      assert.equal(
        (
          await fetch(base + "?name=test.EXE", {
            method: "POST",
            headers,
            body: "no",
          })
        ).status,
        415,
      );
      assert.equal(
        (
          await fetch(base + "?name=test.bin", {
            method: "POST",
            headers,
            body: Buffer.alloc(1048577),
          })
        ).status,
        413,
      );
      assert.equal(
        (
          await relay("/api/tus", {
            method: "POST",
            headers: { ...tusHeaders, "Upload-Length": "1048577" },
          })
        ).status,
        413,
      );
      const inventory = await (
        await admin.GET(
          new Request(adminUrl + "?export", { headers: sessionHeaders }),
        )
      ).text();
      assert.ok(
        !inventory.includes(securedToken) &&
          !inventory.includes("passwordHash") &&
          JSON.parse(inventory).items.some((item: { name: string }) =>
            /^[a-zA-Z0-9]{6}\.txt$/.test(item.name),
          ),
      );
      // A refused upload gets its reason while data is still coming, and the next request is not held up
      const bytes = (left: number) =>
        new ReadableStream({
          pull(c) {
            if (left <= 0) return c.close();
            c.enqueue(new Uint8Array(Math.min(65536, left)));
            left -= 65536;
          },
        });
      const large = (size: number, length: boolean) =>
        fetch(base + "?name=large.bin", {
          method: "POST",
          headers: { ...headers, ...(length ? { "content-length": String(size) } : {}) },
          body: bytes(size),
          duplex: "half",
          signal: AbortSignal.timeout(10000),
        } as RequestInit);
      const { key: uploadKey } = await auth()!.api.createApiKey({ body: { name: "refused" }, headers: new Headers(sessionHeaders) });
      const multipart = () => {
        const form = new FormData();
        form.append("file", new Blob([Buffer.alloc(20 * 1048576)]), "large.bin");
        return fetch(new URL("/api/upload", base), {
          method: "POST", headers: { authorization: "Bearer " + uploadKey }, body: form, signal: AbortSignal.timeout(10000),
        });
      };
      for (let i = 0; i < 4; i++) {
        for (const size of [20 * 1048576, 1900000])
          for (const length of [true, false]) assert.equal((await large(size, length)).status, 413);
        assert.equal((await multipart()).status, 413);
      }
      assert.equal((await rules(0, [])).status, 204);
      // A full disk is told apart from a broken upload, and what arrived can be continued later
      const longUpload = await relay("/api/tus", { method: "POST", headers: { ...tusHeaders, "Upload-Length": String(8 * 1048576) } });
      const statfs = fs.promises.statfs;
      const space = (bytes: number) => {
        fs.promises.statfs = (async (at: string) => ({ ...(await statfs(at)), bsize: 1, bavail: 536870912 + bytes })) as unknown as typeof statfs;
      };
      const chunk = (offset: number, size: number) =>
        relay(longUpload.headers.get("location")!, {
          method: "PATCH",
          headers: { ...tusHeaders, "Content-Type": "application/offset+octet-stream", "Upload-Offset": String(offset) },
          body: Buffer.alloc(size),
        });
      try {
        space(100 * 1048576);
        assert.equal((await chunk(0, 1000)).status, 204);
        space(-1);
        for (const size of [1000, 6 * 1048576]) {
          const refused = await chunk(1000, size);
          assert.deepEqual([refused.status, await refused.text()], [413, "disk-full"]);
        }
      } finally {
        fs.promises.statfs = statfs;
      }
      const lastPart = await chunk(1000, 8 * 1048576 - 1000);
      assert.equal(lastPart.status, 204, "Continues once there is room");
      // A sender that lost that answer hears that the file is there, instead of sending all of it again
      const asked = await relay(longUpload.headers.get("location")!, { method: "HEAD", headers: tusHeaders });
      assert.deepEqual([asked.status, asked.headers.get("upload-offset"), asked.headers.get("x-host-file-id")],
        [200, String(8 * 1048576), lastPart.headers.get("x-host-file-id")]);
      assert.equal((await relay(longUpload.headers.get("location")!, { method: "HEAD", headers: { "Tus-Resumable": "1.0.0" } })).status, 401);
      // Also when it asks while the last piece is still arriving or being saved. Nobody else gets to know.
      for (let i = 0; i < 40; i++) {
        const size = 3000000 + i;
        const made = await relay("/api/tus", { method: "POST", headers: { ...tusHeaders, "Upload-Length": String(size) } });
        const at = made.headers.get("location")!;
        const ask = async () => {
          const { status, headers: said } = await relay(at, { method: "HEAD", headers: tusHeaders });
          return [status, said.get("upload-offset") === String(size) ? said.get("x-host-file-id") : "part"];
        };
        const sending = relay(at, { method: "PATCH", body: Buffer.alloc(size, i + 1),
          headers: { ...tusHeaders, "Content-Type": "application/offset+octet-stream", "Upload-Offset": "0" } });
        await new Promise((done) => setTimeout(done, i / 2));
        const answers = await Promise.all([ask(), ask()]);
        const file = (await sending).headers.get("x-host-file-id");
        assert.ok(file);
        for (const [status, got] of answers) assert.ok(status === 200 && (got === "part" || got === file), status + " " + got);
        assert.deepEqual(await ask(), [200, file]);
      }
      // The server stopped between the last byte and saving. Claiming to have everything would lose the file.
      const orphan = await relay("/api/tus", {
        method: "POST", headers: { ...tusHeaders, "Upload-Length": "4", "Upload-Metadata": "filename " + Buffer.from("orphan.bin").toString("base64") },
      });
      const orphanAt = orphan.headers.get("location")!;
      fs.writeFileSync(path.join(process.env.HOST_TUS_DIR!, orphanAt.split("/").pop()!), "data");
      assert.equal((await relay(orphanAt, { method: "HEAD", headers: tusHeaders })).status, 410);
      assert.equal((await relay(orphanAt, { method: "HEAD", headers: tusHeaders })).status, 404);
      // The same for whole files: what was half written before a restart is cleared, what may still be arriving is not
      const library = path.join(tmp, ".private-library", createHash("sha256").update(process.env.HOST_OWNER_ID!).digest("hex"));
      for (const name of ["old.part", "old.comp", "new.part"]) fs.writeFileSync(path.join(library, name), "half");
      for (const name of ["old.part", "old.comp"]) fs.utimesSync(path.join(library, name), new Date(0), new Date(0));
      const afterRestart = createServer();
      for (let i = 0; i < 50 && fs.existsSync(path.join(library, "old.comp")); i++) await new Promise((done) => setTimeout(done, 100));
      await afterRestart.close();
      assert.deepEqual(["old.part", "old.comp", "new.part"].map((name) => fs.existsSync(path.join(library, name))), [false, false, true]);
      fs.rmSync(path.join(library, "new.part"));
      // Tus finish keeps 4xx reasons instead of turning them into 500, and client retry stops on taken slugs
      const finishTus = async (meta: Record<string, string>) => {
        const up = await relay("/api/tus", {
          method: "POST",
          headers: {
            ...tusHeaders,
            "Upload-Length": "4",
            "Upload-Metadata": Object.entries(meta)
              .map(([k, v]) => k + " " + Buffer.from(v).toString("base64"))
              .join(","),
          },
        });
        assert.equal(up.status, 201);
        return relay(up.headers.get("location")!, {
          method: "PATCH",
          headers: {
            ...tusHeaders,
            "Content-Type": "application/offset+octet-stream",
            "Upload-Offset": "0",
          },
          body: "test",
        });
      };
      assert.equal((await finishTus({ filename: "one.txt", visibility: "public", slug: "tus-dup" })).status, 204);
      const dup = await finishTus({ filename: "two.txt", visibility: "public", slug: "tus-dup" });
      assert.deepEqual([dup.status, await dup.text()], [409, "slug-taken"]);
      assert.equal((await finishTus({ filename: "bad.txt", domain: "evil.example" })).status, 400);
      const { patient, resumeAt } = await import("../app/transfers");
      // A failed upload is continued, also after signing in again, and starts over by itself when the server let go of it
      for (const status of [undefined, 401, 409, 413, 423, 500]) assert.equal(resumeAt("/api/tus/x", status), "/api/tus/x");
      assert.equal(resumeAt("/api/tus/x", 404), undefined);
      const retried = await new Promise<string>((resolve, reject) => {
        const again = new Upload(Buffer.from("again"), {
          ...options, ...patient, uploadUrl: new URL("/api/tus/finished-long-ago", base).href, onError: reject, onSuccess: () => resolve(again.url!),
        });
        again.start();
      });
      assert.ok(!retried.endsWith("finished-long-ago"));
      assert.equal(patient.onShouldRetry(Object.assign(new Error(), { originalResponse: { getStatus: () => 409, getBody: () => "slug-taken" } })), false);
      assert.equal(patient.onShouldRetry(Object.assign(new Error(), { originalResponse: { getStatus: () => 409, getBody: () => "Invalid offset" } })), true);
      console.log("Owner inventory and upload rules passed");
      const length =
        (process.env.TEST_LARGE === "1" ? 2048 : 11) * 1024 * 1024 + 51;
      const start = process.memoryUsage().rss;
      let peak = start;
      const timer = setInterval(() => {
        peak = Math.max(peak, process.memoryUsage().rss);
      }, 50);
      timer.unref();
      const create = await relay("/api/tus", {
        method: "POST",
        headers: {
          ...tusHeaders,
          "Upload-Length": String(length),
          "Upload-Metadata":
            "filename " + Buffer.from("resumed.mp4").toString("base64"),
        },
      });
      const pathOut = create.headers.get("location")!;
      assert.match(pathOut, /^\/api\/tus\/[a-z0-9_-]+$/i);
      const hash = createHash("sha256");
      let pos = 0,
        stored = "";
      while (pos < length) {
        const block = Buffer.alloc(
          Math.min(5242880, length - pos),
          (pos / 5242880) % 251,
        );
        hash.update(block);
        const res = await relay(pathOut, {
          method: "PATCH",
          headers: {
            ...tusHeaders,
            "Content-Type": "application/offset+octet-stream",
            "Upload-Offset": String(pos),
          },
          body: block,
        });
        assert.equal(res.status, 204);
        pos += block.length;
        assert.equal(res.headers.get("upload-offset"), String(pos));
        if (pos === 5242880) {
          const head = await relay(pathOut, {
            method: "HEAD",
            headers: tusHeaders,
          });
          assert.equal(head.headers.get("upload-offset"), String(pos));
          const stale = await relay(pathOut, {
            method: "PATCH",
            headers: {
              ...tusHeaders,
              "Content-Type": "application/offset+octet-stream",
              "Upload-Offset": "0",
            },
            body: "wrong",
          });
          assert.equal(stale.status, 409);
        }
        stored = res.headers.get("x-host-file-id") || "";
      }
      assert.ok(stored);
      const download = await fetch(base + "?id=" + stored, { headers });
      const actual = createHash("sha256");
      const reader = download.body!.getReader();
      while (true) {
        const part = await reader.read();
        if (part.done) break;
        actual.update(part.value);
      }
      assert.equal(actual.digest("hex"), hash.digest("hex"));
      clearInterval(timer);
      console.log(
        "Resumed and verified",
        length,
        "bytes. Sampled process RSS increase (MiB):",
        Math.round((peak - start) / 1048576),
      );
      {
        const { HashStore } = await import("./hash-store");
        const { Upload: Stored } = await import("@tus/server");
        const folder = path.join(tmp, "hash-store");
        fs.mkdirSync(folder);
        const data = randomBytes(300000);
        const want = createHash("sha256").update(data).digest("hex");
        for (const mode of ["whole", "restarted", "interrupted"]) {
          let store = new HashStore({ directory: folder });
          await store.create(new Stored({ id: mode, size: data.length, offset: 0 }));
          await store.write(Readable.from([data.subarray(0, 100000)]), mode, 0);
          let at = 100000;
          if (mode === "restarted") store = new HashStore({ directory: folder });
          if (mode === "interrupted") {
            await assert.rejects(store.write(Readable.from((async function* () {
              yield data.subarray(100000, 150000);
              await new Promise((done) => setTimeout(done, 50));
              throw Error("connection lost");
            })()), mode, at));
            at = fs.statSync(path.join(folder, mode)).size;
            assert.equal(at, 150000);
          }
          await store.write(Readable.from([data.subarray(at)]), mode, at);
          assert.equal((await store.finish(mode, data.length)).hash, want, mode);
        }
        console.log("Upload hashing survives restarts and interrupted chunks");
      }
      {
        const { createAuth } = await import("../db/auth");
        const schema = await import("../db/schema");
        const { Pool } = await import("pg");
        const { drizzle } = await import("drizzle-orm/node-postgres");
        const { settingsDir } = await import("../app/space");
        const pool = new Pool({ connectionString: process.env.HOST_DATABASE_URL, max: 1 });
        const login = { email: "second@example.org", password: randomBytes(20).toString("hex") };
        try {
          await createAuth(drizzle(pool, { schema }), process.env.BETTER_AUTH_URL!,
            process.env.BETTER_AUTH_SECRET!, true).api.signUpEmail({ body: { name: "Second", ...login } });
        } finally { await pool.end(); }
        const signedIn = await auth()!.api.signInEmail({ body: login, asResponse: true });
        const otherCookie = signedIn.headers.get("set-cookie")!.split(";")[0];
        const other = { ...headers, cookie: otherCookie };
        const otherSession = { ...sessionHeaders, cookie: otherCookie };
        const list = async (who: typeof headers) =>
          (await (await fetch(base, { headers: who })).json()) as
            { id: string; name: string; share?: string; trash?: boolean; type: string }[];
        const add = (who: typeof headers, query: string, body = "same bytes") =>
          fetch(base + "?format=name&" + query, { method: "POST", headers: who, body });
        const patch = (who: typeof headers, body: object) =>
          fetch(base, { method: "PATCH", headers: who, body: JSON.stringify(body) });
        const link = (token: string, query = "") => fetch(new URL("/public/" + token + query, base));

        assert.throws(settingsDir, /No library selected/);
        assert.deepEqual(await list(other), []);

        // Files and folders
        const mine = await (await add(headers, "name=mine.txt&visibility=public&slug=owner-link")).json();
        await patch(headers, { action: "folder", ids: ["root"], value: "Owner folder" });
        const before = await list(headers);
        const ownerFolder = before.find((row) => row.name === "Owner folder")!;
        for (const query of ["", "&download", "&thumb=1"])
          assert.equal((await fetch(base + "?id=" + mine.id + query, { headers: other })).status, 404);
        for (const change of [{ action: "trash" }, { action: "rename", value: "taken" },
          { action: "publish" }, { action: "revoke" }, { action: "star" }, { action: "move", value: "root" }])
          assert.ok(!(await (await patch(other, { ...change, ids: [mine.id, ownerFolder.id] })).text()).includes(mine.id));
        assert.equal((await patch(other, { action: "folder", ids: [ownerFolder.id], value: "Inside" })).status, 400);
        assert.equal((await add(other, "name=x.txt&parent=" + ownerFolder.id)).status, 400);
        assert.deepEqual(await list(headers), before);

        // Links
        assert.equal((await add(other, "name=theirs.txt&visibility=public&slug=owner-link")).status, 409);
        const theirs = await (await add(other, "name=theirs.txt&visibility=public&slug=second-link")).json();
        assert.equal((await add(headers, "name=mine.txt&visibility=public&slug=second-link")).status, 409);
        assert.equal(await (await link("owner-link")).text(), "same bytes");
        assert.equal(await (await link("second-link")).text(), "same bytes");
        assert.ok(!(await list(headers)).some((row) => row.id === theirs.id));
        await patch(headers, { action: "revoke", ids: [mine.id] });
        assert.equal((await link("owner-link")).status, 404);
        assert.equal((await link("second-link")).status, 200);

        // Page settings follow the file's owner
        const embeds = await import("../app/api/embeds/route");
        const settingsUrl = "http://localhost:3481/api/embeds";
        const current = await (await embeds.GET(new Request(settingsUrl, { headers: otherSession }))).json();
        assert.equal((await embeds.PUT(new Request(settingsUrl, {
          method: "PUT", headers: { ...otherSession, host: "localhost:3481" },
          body: JSON.stringify({ ...current, site: "Second site" }),
        }))).status, 200);
        assert.equal((await (await link("second-link", "?metadata")).json()).view.site, "Second site");
        assert.notEqual((await (await embeds.GET(new Request(settingsUrl, { headers: sessionHeaders }))).json()).site, "Second site");

        // Administration and exports
        for (const query of ["", "?check"])
          assert.equal((await admin.GET(new Request(adminUrl + query, { headers: otherSession }))).status, 403);
        assert.equal((await admin.PUT(new Request(adminUrl, {
          method: "PUT", headers: otherSession, body: JSON.stringify({ limit: 1, blocked: [], chunk: 5 }),
        }))).status, 403);
        const own = await (await admin.GET(new Request(adminUrl + "?export", { headers: otherSession }))).json();
        assert.deepEqual(own.items.map((row: { id: string }) => row.id), [theirs.id]);
        const ownerRows = (await list(headers)).filter((row) => row.type !== "folder").length;
        const totals = await (await admin.GET(new Request(adminUrl, { headers: sessionHeaders }))).json();
        assert.equal(totals.files, ownerRows + 1);
        const { GET: archive } = await import("../app/api/export/route");
        const zip = Buffer.from(await (await archive(new Request("http://localhost:3481/api/export", { headers: otherSession }))).arrayBuffer());
        assert.ok(zip.includes("Files/theirs.txt") && !zip.includes("mine.txt") && !zip.includes("Owner folder"));

        // Resumable uploads
        const tusUrl = new URL("/api/tus", base);
        const start = (who: string, metadata = "") => fetch(tusUrl, {
          method: "POST",
          headers: { cookie: who, "Tus-Resumable": "1.0.0", "Upload-Length": "4",
            "Upload-Metadata": "filename " + Buffer.from("part.txt").toString("base64") + metadata },
        });
        const unfinished = new URL((await start(cookie)).headers.get("location")!, base);
        for (const method of ["HEAD", "GET", "DELETE", "PATCH", "POST"])
          assert.equal((await fetch(unfinished, {
            method,
            headers: { cookie: otherCookie, "Tus-Resumable": "1.0.0", "Upload-Offset": "0",
              ...(method === "POST" ? { "X-HTTP-Method-Override": "DELETE" } : {}),
              ...(method === "PATCH" ? { "Content-Type": "application/offset+octet-stream" } : {}) },
            body: method === "PATCH" ? "evil" : undefined,
          })).status, 404, method);
        assert.equal((await fetch(unfinished, { method: "HEAD", headers: { cookie, "Tus-Resumable": "1.0.0" } }))
          .headers.get("upload-offset"), "0");
        assert.equal((await fetch(unfinished, { method: "DELETE", headers: { cookie, "Tus-Resumable": "1.0.0" } })).status, 204);
        const count = (await list(headers)).length;
        const spoofed = new URL((await start(otherCookie,
          ",owner " + Buffer.from(process.env.HOST_OWNER_ID!).toString("base64"))).headers.get("location")!, base);
        const finished = await fetch(spoofed, {
          method: "PATCH",
          headers: { cookie: otherCookie, "Tus-Resumable": "1.0.0", "Upload-Offset": "0",
            "Content-Type": "application/offset+octet-stream" },
          body: "mine",
        });
        assert.equal(finished.status, 204);
        const asks = async (who: string) => (await fetch(spoofed, { method: "HEAD", headers: { cookie: who, "Tus-Resumable": "1.0.0" } })).status;
        assert.deepEqual([await asks(otherCookie), await asks(cookie)], [200, 404], "Only the sender hears that it was saved");
        assert.equal((await list(headers)).length, count);
        assert.ok((await list(other)).some((row) => row.id === finished.headers.get("x-host-file-id")));

        // Upload keys
        const keyFor = async (who: typeof sessionHeaders) =>
          (await (await routes.POST(new Request(endpoint, { method: "POST", headers: who }))).json()).Headers.Authorization as string;
        const keys = async (who: typeof sessionHeaders) =>
          (await (await routes.GET(new Request(endpoint, { headers: who }))).json()) as { id: string }[];
        const [ownerKey, otherKey] = [await keyFor(sessionHeaders), await keyFor(otherSession)];
        const send = (authorization: string) => {
          const form = new FormData();
          form.append("file", new Blob(["key"], { type: "text/plain" }), "key.txt");
          return fetch(new URL("/api/upload", base), { method: "POST", headers: { authorization }, body: form });
        };
        const size = (await list(other)).length;
        assert.equal((await send(otherKey)).status, 200);
        assert.equal((await list(other)).length, size + 1);
        assert.equal((await list(headers)).length, count);
        const [ownerKeyRow] = await keys(sessionHeaders);
        assert.ok(!(await keys(otherSession)).some((row) => row.id === ownerKeyRow.id));
        await routes.DELETE(new Request(endpoint, {
          method: "DELETE", headers: otherSession, body: JSON.stringify({ keyId: ownerKeyRow.id }),
        })).catch(() => {});
        assert.equal((await send(ownerKey)).status, 200);
        console.log("Second user cannot read, change, export, resume or administer the owner's library");
      }
      {
        const people = await import("../app/api/users/route");
        const { POST: accept } = await import("../app/api/invite/route");
        const { database, identity: who } = await import("../db/runtime");
        const { invites, user } = await import("../db/schema");
        const { eq } = await import("drizzle-orm");
        const { userDir } = await import("../app/space");
        const usersUrl = "http://localhost:3481/api/users";
        const ownerId = process.env.HOST_OWNER_ID!;
        type Who = typeof sessionHeaders;
        const act = (as: Who, body: object) =>
          people.POST(new Request(usersUrl, { method: "POST", headers: as, body: JSON.stringify(body) }));
        const users = async () => (await (await people.GET(new Request(usersUrl, { headers: sessionHeaders }))).json());
        const use = (url: string, body: object) =>
          accept(new Request("http://localhost:3481/api/invite", {
            method: "POST", headers: sessionHeaders,
            body: JSON.stringify({ token: url.split("/invite/")[1], ...body }),
          }));
        const invite = async (role = "user", as = sessionHeaders) =>
          (await (await act(as, { action: "invite", role, days: 7 })).json()).url as string;
        const signIn = (login: { email: string; password: string }) =>
          auth()!.api.signInEmail({ body: login, asResponse: true }).catch((e) => e);
        const cookieOf = (r: Response) => r.headers.getSetCookie()[0].split(";")[0];

        assert.equal((await people.GET(new Request(usersUrl))).status, 401);
        assert.equal((await users()).users.find((row: { id: string }) => row.id === ownerId).admin, true);

        // Invites work once, and only while they are valid
        const url = await invite();
        assert.ok(!JSON.stringify(await users()).includes(url.split("/invite/")[1]));
        const member = { name: "Member", email: "member@example.org", password: "member-password" };
        assert.equal((await use(url, { ...member, password: "short" })).status, 400);
        assert.equal((await use(url, { ...member, email: "OWNER@example.org" })).status, 409);
        const race = await Promise.all([use(url, { ...member, role: "admin", disabled: false }), use(url, { ...member, email: "racer@example.org" })]);
        assert.deepEqual(race.map((r) => r.status).sort(), [200, 410]);
        const joined = race.find((r) => r.status === 200)!;
        const person = (await users()).users.at(-1) as { id: string; email: string; admin: boolean };
        assert.equal(person.admin, false);
        const login = { email: person.email, password: member.password };
        assert.equal((await use(url, { ...member, email: "again@example.org" })).status, 410);
        const stale = await invite();
        await database().update(invites).set({ expiresAt: new Date(0) }).where(eq(invites.role, "user"));
        assert.equal((await use(stale, { ...member, email: "late@example.org" })).status, 410);
        assert.equal((await use("/invite/" + "x".repeat(43), member)).status, 410);

        // Members cannot promote themselves or manage anyone
        const memberCookie = cookieOf(joined);
        const asMember = { ...sessionHeaders, cookie: memberCookie };
        await auth()!.handler(new Request("http://localhost:3481/api/auth/update-user", {
          method: "POST", headers: asMember, body: JSON.stringify({ role: "admin", name: "Member" }),
        }));
        assert.equal((await who(new Headers(asMember)))!.admin, false);
        assert.equal((await people.GET(new Request(usersUrl, { headers: asMember }))).status, 403);
        for (const body of [{ action: "invite", role: "admin", days: 7 }, { action: "role", id: person.id, value: "admin" },
          { action: "disable", id: ownerId, value: true }, { action: "reset", id: ownerId }])
          assert.equal((await act(asMember, body)).status, 403);
        const remove = (id: string, as: Who) =>
          fetch(new URL("/api/users/" + id, base), { method: "DELETE", headers: { cookie: as.cookie, origin: as.origin, "x-host-ui": "1" } });
        assert.equal((await remove(ownerId, asMember)).status, 403);
        assert.equal((await fetch(new URL("/api/users/" + person.id, base), { method: "DELETE", headers: { cookie } })).status, 403);

        // Administrators cannot touch the owner, and their links end with their access
        assert.equal((await act(sessionHeaders, { action: "role", id: person.id, value: "admin" })).status, 204);
        assert.equal((await who(new Headers(asMember)))!.admin, true);
        for (const body of [{ action: "disable", value: true }, { action: "role", value: "user" }, { action: "reset" }, { action: "twoFactor" }])
          assert.equal((await act(asMember, { ...body, id: ownerId })).status, 409);
        assert.equal((await remove(ownerId, asMember)).status, 409);
        assert.equal((await remove(person.id, asMember)).status, 409);
        const planted = await invite("admin", asMember);
        assert.equal((await act(sessionHeaders, { action: "role", id: person.id, value: "user" })).status, 204);
        assert.equal((await use(planted, { ...member, email: "planted@example.org" })).status, 410);

        // Disabled accounts lose sessions, sign-in and keys, then get them back
        const keyFor = async (as: Who) =>
          (await (await routes.POST(new Request(endpoint, { method: "POST", headers: as }))).json()).Headers.Authorization as string;
        const authorization = await keyFor(asMember);
        const send = () => {
          const form = new FormData();
          form.append("file", new Blob(["key"], { type: "text/plain" }), "key.txt");
          return fetch(new URL("/api/upload?visibility=public", base), { method: "POST", headers: { authorization }, body: form });
        };
        const shared = new URL((await (await send()).json()).url).pathname.split("/").pop()!;
        assert.equal((await act(sessionHeaders, { action: "disable", id: person.id, value: true })).status, 204);
        assert.equal((await fetch(base, { headers: { cookie: memberCookie } })).status, 401);
        assert.equal((await send()).status, 401);
        assert.equal((await signIn(login)).status, 403);
        assert.equal((await fetch(new URL("/public/" + shared, base))).status, 200);
        assert.equal((await act(sessionHeaders, { action: "disable", id: person.id, value: false })).status, 204);
        assert.equal((await send()).status, 200);
        const again = await signIn(login);
        assert.equal(again.status, 200);

        // Administrators can find and delete one file, but never get its link
        const files = async (as: Who, of: string, q = "") =>
          people.GET(new Request(usersUrl + "?" + new URLSearchParams({ files: of, q }), { headers: as }));
        const listing = await (await files(sessionHeaders, person.id, ".TXT")).json();
        assert.equal(listing.length, 2);
        assert.ok(!JSON.stringify(listing).includes(shared.split(".")[0] + '"') || !("share" in listing[0]));
        assert.deepEqual(Object.keys(listing[0]).sort(), ["id", "name", "shared", "size", "time", "trash", "type"]);
        assert.equal((await (await files(sessionHeaders, person.id, "%")).json()).length, 0);
        assert.equal((await files({ ...sessionHeaders, cookie: cookieOf(again) }, person.id)).status, 403);
        const drop = (of: string, file: string, as = sessionHeaders) =>
          fetch(new URL("/api/users/" + of + "/files/" + file, base), { method: "DELETE",
            headers: { cookie: as.cookie, origin: as.origin, "x-host-ui": "1" } });
        const ownFile = (await (await fetch(base, { headers })).json()).find((row: { type: string }) => row.type !== "folder").id;
        assert.equal((await drop(person.id, ownFile)).status, 404);
        assert.equal((await drop(person.id, listing[0].id, { ...sessionHeaders, cookie: cookieOf(again) })).status, 403);
        assert.equal((await drop(ownerId, ownFile)).status, 409);
        assert.equal((await drop(person.id, listing[0].id)).status, 204);
        assert.equal((await (await files(sessionHeaders, person.id)).json()).length, 1);

        // Reset links replace the password and end existing sessions
        const reset = (await (await act(sessionHeaders, { action: "reset", id: person.id })).json()).url;
        const newer = (await (await act(sessionHeaders, { action: "reset", id: person.id })).json()).url;
        assert.equal((await use(reset, { password: "replacement-1" })).status, 410);
        assert.equal((await use(newer, { password: "replacement-2" })).status, 200);
        assert.equal((await fetch(base, { headers: { cookie: cookieOf(again) } })).status, 401);
        assert.equal((await signIn(login)).status, 401);
        // Somebody who signs in with the old password at that very moment does not stay signed in
        const last = (await (await act(sessionHeaders, { action: "reset", id: person.id })).json()).url;
        // The password is an old one, as it is outside of a test
        await (await import("../db/runtime")).database().execute("update accounts set updated_at = now() - interval '1 day'");
        const hashing = (await auth()!.$context).password;
        const verify = hashing.verify;
        hashing.verify = async (given) => {
          hashing.verify = verify;
          const right = await verify(given);
          assert.equal((await use(last, { password: "replacement-3" })).status, 200);
          return right;
        };
        assert.equal((await signIn({ ...login, password: "replacement-2" })).status, 401);
        const fresh = cookieOf(await signIn({ ...login, password: "replacement-3" }));

        // Deleting removes files, links, keys and running uploads, and nothing brings them back
        const tusHead = { cookie: fresh, "Tus-Resumable": "1.0.0" };
        const part = await fetch(new URL("/api/tus", base), {
          method: "POST", headers: { ...tusHead, "Upload-Length": "4", "Upload-Metadata": "filename " + Buffer.from("x.txt").toString("base64") },
        });
        const partId = part.headers.get("location")!.split("/").pop()!;
        const ownerBefore = await (await fetch(base, { headers })).text();
        let finish = () => {};
        const slow = fetch(base + "?name=slow.txt", {
          method: "POST", headers: { ...headers, cookie: fresh }, duplex: "half",
          body: Readable.toWeb(Readable.from((async function* () {
            yield Buffer.from("start");
            await new Promise<void>((done) => { finish = done; });
            yield Buffer.from("end");
          })())),
        } as unknown as RequestInit).then((r) => r.status, () => 0);
        await new Promise((done) => setTimeout(done, 300));
        const folder = path.join(tmp, userDir(person.id));
        assert.ok(fs.readdirSync(folder).some((name) => name.endsWith(".part")));
        const removal = remove(person.id, sessionHeaders);
        await new Promise((done) => setTimeout(done, 200));
        finish();
        // Windows will not move a folder with an open file. Linux, where Host runs, will.
        if ((await removal).status === 500) {
          assert.equal(process.platform, "win32");
          await slow;
          assert.equal((await remove(person.id, sessionHeaders)).status, 204);
        } else assert.notEqual(await slow, 200);
        await new Promise((done) => setTimeout(done, 200));
        assert.ok(!fs.existsSync(folder));
        assert.ok(!fs.readdirSync(path.join(tmp, ".private-library")).some((name) => name.startsWith(".deleted-")));
        assert.ok(!fs.existsSync(path.join(process.env.HOST_TUS_DIR!, partId)));
        assert.equal((await fetch(new URL("/public/" + shared, base))).status, 404);
        assert.equal((await send()).status, 401);
        assert.equal((await fetch(base, { headers: { cookie: fresh } })).status, 401);
        assert.equal((await database().select().from(user).where(eq(user.id, person.id))).length, 0);
        assert.equal(await (await fetch(base, { headers })).text(), ownerBefore);
        assert.equal((await remove(person.id, sessionHeaders)).status, 404);
        console.log("Invites, roles, disabling, password resets and account deletion passed");
      }
      {
        const listed = await fetch(base, { headers });
        const seen = listed.headers.get("x-host-revision")!;
        await listed.text();
        assert.equal((await fetch(base + "?revision=" + seen, { headers })).status, 204);
        // Trash can be emptied, and shared data stays while another file needs it
        const own = path.join(tmp, ".private-library", createHash("sha256").update(process.env.HOST_OWNER_ID!).digest("hex"));
        const change = async (body: object) =>
          fetch(base, { method: "PATCH", headers, body: JSON.stringify(body) });
        const rows = async () => (await (await fetch(base, { headers })).json()) as { id: string; name: string; blob: string; type: string }[];
        const put = async (name: string, body: string, parent = "root") =>
          (await (await fetch(base + "?format=name&name=" + name + "&parent=" + parent, { method: "POST", headers, body })).json()).id as string;
        // An upload whose folder goes to Trash just before it is saved is refused, not lost in there
        {
          const { exclusive } = await import("../app/api/library/storage");
          const { withUser } = await import("../app/space");
          await change({ action: "folder", ids: ["root"], value: "Leaving" });
          const leaving = (await rows()).find((row) => row.name === "Leaving")!.id;
          let release = () => {};
          const held = withUser(process.env.HOST_OWNER_ID!, () => exclusive(() => new Promise<void>((done) => { release = done; })));
          const trashing = change({ action: "trash", ids: [leaving] });
          await new Promise((done) => setTimeout(done, 300));
          const late = fetch(base + "?name=late.txt&parent=" + leaving, { method: "POST", headers, body: "late" });
          await new Promise((done) => setTimeout(done, 300));
          release();
          await held;
          assert.equal((await trashing).status, 200);
          assert.equal((await late).status, 400);
          await change({ action: "purge", ids: [leaving] });
          // The same for a folder inside the one that was deleted
          await change({ action: "folder", ids: ["root"], value: "Outer" });
          const outer = (await rows()).find((row) => row.name === "Outer")!.id;
          await change({ action: "folder", ids: [outer], value: "Inner" });
          const inner = (await rows()).find((row) => row.name === "Inner")!.id;
          const into = () => fetch(base + "?name=deep.txt&parent=" + inner, { method: "POST", headers, body: "deep" });
          assert.equal((await into()).status, 200);
          await change({ action: "trash", ids: [outer] });
          assert.equal((await into()).status, 400);
          await change({ action: "purge", ids: [outer] });
        }
        const { items: table } = await import("../db/schema");
        const { eq: is } = await import("drizzle-orm");
        const { database: store } = await import("../db/runtime");
        const blob = async (id: string) => (await store().select({ blob: table.blob }).from(table).where(is(table.id, id)))[0].blob!;
        const [one, two] = [await put("one.txt", "twice"), await put("two.txt", "twice")];
        assert.equal((await fetch(base + "?revision=" + seen, { headers })).status, 200);
        const shared = await blob(one);
        await change({ action: "purge", ids: [one] });
        assert.ok((await rows()).some((row) => row.id === one), "Only trashed files can be purged");
        await change({ action: "trash", ids: [one] });
        await change({ action: "purge", ids: [one, two] });
        assert.ok(!(await rows()).some((row) => row.id === one) && (await rows()).some((row) => row.id === two));
        assert.ok(fs.existsSync(path.join(own, shared)));
        await change({ action: "trash", ids: [two] });
        await change({ action: "purge", ids: [two] });
        assert.ok(!fs.existsSync(path.join(own, shared)));
        await change({ action: "folder", ids: ["root"], value: "Outer" });
        const outer = (await rows()).find((row) => row.name === "Outer")!.id;
        await change({ action: "folder", ids: [outer], value: "Inner" });
        const inner = (await rows()).find((row) => row.name === "Inner")!.id;
        const nested = await put("nested.txt", "nested", inner);
        const kept = await put("kept.txt", "kept");
        const nestedBlob = await blob(nested);
        await change({ action: "trash", ids: [outer] });
        await change({ action: "purge", ids: [], value: "all" });
        const after = (await rows()).map((row) => row.id);
        assert.ok(![outer, inner, nested].some((id) => after.includes(id)) && after.includes(kept));
        assert.ok(!fs.existsSync(path.join(own, nestedBlob)));
        console.log("Permanent deletion keeps shared data and clears whole folders");

        // Limits
        const people = await import("../app/api/users/route");
        const { POST: accept } = await import("../app/api/invite/route");
        const usersUrl = "http://localhost:3481/api/users";
        const act = (body: object) =>
          people.POST(new Request(usersUrl, { method: "POST", headers: sessionHeaders, body: JSON.stringify(body) }));
        const url = (await (await act({ action: "invite", role: "user", days: 1 })).json()).url as string;
        const joined = await accept(new Request("http://localhost:3481/api/invite", {
          method: "POST", headers: sessionHeaders,
          body: JSON.stringify({ token: url.split("/invite/")[1], name: "Limited", email: "limited@example.org", password: "limited-password" }),
        }));
        const member = { ...headers, cookie: joined.headers.getSetCookie()[0].split(";")[0] };
        const person = async () =>
          (await (await people.GET(new Request(usersUrl, { headers: sessionHeaders }))).json()).users
            .find((row: { email: string }) => row.email === "limited@example.org");
        const { id } = await person();
        const defaults = (storage: number, files: number) =>
          admin.PUT(new Request(adminUrl, { method: "PUT", headers: sessionHeaders,
            body: JSON.stringify({ limit: 0, blocked: [], chunk: 5, storage, files }) }));
        const send = (size: number, who = member) =>
          fetch(base + "?name=x.bin", { method: "POST", headers: who, body: randomBytes(size) });
        const MB = 1048576;
        assert.equal((await defaults(-1, 0)).status, 400);
        assert.equal((await defaults(1, 0)).status, 204);
        const race = await Promise.all([send(700000), send(700000), send(700000)]);
        assert.deepEqual(race.map((r) => r.status).sort(), [200, 413, 413]);
        assert.equal(await race.find((r) => r.status === 413)!.text(), "storage-limit");
        assert.equal((await person()).bytes, 700000);
        assert.equal((await send(2 * MB, headers)).status, 200, "The owner has no limit");
        const library = path.join(tmp, ".private-library", createHash("sha256").update(id).digest("hex"));
        assert.equal(fs.readdirSync(library).filter((name) => name !== "index.json").length, 1, "Refused uploads leave nothing behind");

        const start = (size: string | null, who = member.cookie) => fetch(new URL("/api/tus", base), {
          method: "POST",
          headers: { cookie: who, "Tus-Resumable": "1.0.0", ...(size ? { "Upload-Length": size } : { "Upload-Defer-Length": "1" }),
            "Upload-Metadata": "filename " + Buffer.from("t.bin").toString("base64") },
        });
        assert.equal((await start(String(MB))).status, 413);
        assert.equal((await start(null)).status, 400);
        assert.equal((await start(null, cookie)).status, 400, "Deferred length is rejected even without a user limit");
        const tusRace = await Promise.all([start("300000"), start("300000"), start("300000")]);
        assert.deepEqual(tusRace.map((r) => r.status).sort(), [201, 413, 413], "Concurrent tus creations share the quota");
        const winner = new URL(tusRace.find((r) => r.status === 201)!.headers.get("location")!, base);
        assert.equal((await fetch(winner, { method: "DELETE", headers: { cookie: member.cookie, "Tus-Resumable": "1.0.0" } })).status, 204);
        const first = await start("300000");
        assert.equal(first.status, 201, "Canceling a tus upload frees its reservation");
        assert.equal((await start("300000")).status, 413, "Unfinished uploads count");
        const part = new URL(first.headers.get("location")!, base);
        assert.equal((await send(300000)).status, 200);
        const late = await fetch(part, { method: "PATCH", body: randomBytes(300000),
          headers: { cookie: member.cookie, "Tus-Resumable": "1.0.0", "Upload-Offset": "0", "Content-Type": "application/offset+octet-stream" } });
        assert.equal(late.status, 413);
        assert.equal(await late.text(), "storage-limit");

        // A personal limit replaces the default, and emptying Trash makes room
        const own1 = { action: "limits", id };
        assert.equal((await act({ ...own1, storage: -5, files: null })).status, 400);
        assert.equal((await act({ ...own1, storage: 0, files: 3 })).status, 204);
        assert.equal((await send(2 * MB)).status, 200);
        assert.equal(await (await send(10)).text(), "file-limit");
        const theirs = (await (await fetch(base, { headers: member })).json()) as { id: string }[];
        const edit = (body: object) => fetch(base, { method: "PATCH", headers: member, body: JSON.stringify(body) });
        await edit({ action: "trash", ids: [theirs[0].id] });
        assert.equal((await send(10)).status, 413, "Trash still counts");
        await edit({ action: "purge", ids: [], value: "all" });
        assert.equal((await send(10)).status, 200);
        assert.equal((await act({ ...own1, storage: null, files: null })).status, 204);
        assert.equal((await person()).limits.bytes, MB);
        assert.equal((await act({ ...own1, id: process.env.HOST_OWNER_ID, storage: 1, files: 1 })).status, 409);
        assert.equal((await defaults(0, 0)).status, 204);
        assert.equal((await send(MB)).status, 200);

        // People can change their own name and password, within bounds
        const mine = (path: string, body: object) => auth()!.handler(new Request("http://localhost:3481/api/auth/" + path, {
          method: "POST", headers: { ...sessionHeaders, cookie: member.cookie }, body: JSON.stringify(body) }));
        assert.equal((await mine("update-user", { name: "x".repeat(61) })).status, 400);
        assert.equal((await mine("update-user", { name: "Renamed" })).status, 200);
        await mine("update-user", { storageLimit: 0, storage_limit_mib: 0, role: "owner" });
        assert.equal((await person()).name, "Renamed");
        assert.deepEqual([(await person()).owner, (await person()).storageLimit], [false, null]);
        assert.equal((await mine("change-password", { currentPassword: "wrong-password", newPassword: "another-password" })).status, 400);
        assert.equal((await mine("change-password", { currentPassword: "limited-password", newPassword: "another-password", revokeOtherSessions: true })).status, 200);
        assert.equal((await fetch(new URL("/api/users/" + id, base), { method: "DELETE",
          headers: { cookie, origin: sessionHeaders.origin, "x-host-ui": "1" } })).status, 204);
        console.log("Storage and file limits, personal limits and account changes passed");
      }
      {
        const { checkImportPage } = await import("./import/page-check");
        await checkImportPage({ base, cookie, tmp });
      }
      {
        const { checkWebBody } = await import("./web-body-check");
        await checkWebBody();
        const { checkFeatures } = await import("./feature-check");
        await checkFeatures({ base, cookie, tmp });
        const { checkBuckets } = await import("./bucket-check");
        await checkBuckets({ base, cookie, tmp });
        const { checkBackups } = await import("./backup/check");
        await checkBackups({ base, cookie, tmp, cwd, email, password: pw });
      }
      const upload = async () => {
        const r = await fetch(base + "?name=test.bin", {
          method: "POST",
          headers,
          body: "0123456789",
        });
        assert.equal(r.status, 200);
        return (await r.json()).id;
      };
      const a = await upload(),
        b = await upload();
      assert.notEqual(a, b);
      const settingsPath = path.join(
        tmp,
        ".private-library",
        createHash("sha256").update(process.env.HOST_OWNER_ID!).digest("hex"),
        "embed.json",
      );
      fs.writeFileSync(settingsPath, JSON.stringify({ publicUploads: true }));
      const put = async (query: string) =>
        await (
          await fetch(base + "?name=sample.bin" + query, {
            method: "POST",
            headers,
            body: "sample",
          })
        ).json();
      const locked = await (
        await fetch(
          base +
            "?name=protected.txt&visibility=public&slug=locked-test&maxViews=1&embedMode=none",
          {
            method: "POST",
            headers: { ...headers, "x-host-lock": "test%20password" },
            body: "secret",
          },
        )
      ).json();
      assert.equal(locked.embedMode, "none");
      const link = new URL("/public/locked-test", base);
      assert.equal((await fetch(link)).status, 401);
      const unlock = { headers: { "x-host-password": "test%20password" } };
      assert.equal(await (await fetch(link, unlock)).text(), "secret");
      assert.equal((await fetch(link, unlock)).status, 404);
      const publicUpload = await put("");
      assert.ok(publicUpload.share);
      assert.equal(
        (await put("&visibility=private&slug=no-link")).share,
        undefined,
      );
      assert.equal(
        (await (await fetch(base, { headers })).json()).find(
          (f: { id: string }) => f.id === a,
        ).share,
        undefined,
      );
      const share = async (action: string) =>
        (
          await (
            await fetch(base, {
              method: "PATCH",
              headers,
              body: JSON.stringify({ ids: [a], action }),
            })
          ).json()
        ).find((f: { id: string }) => f.id === a).share;
      const publicFile = (id: string) => fetch(new URL("/public/" + id, base));
      assert.equal((await publicFile(a)).status, 404);
      const token = await share("publish");
      assert.equal(await (await publicFile(token)).text(), "0123456789");
      await share("revoke");
      assert.equal((await publicFile(token)).status, 404);
      const fresh = await share("publish");
      assert.notEqual(token, fresh);
      const trash = await fetch(base, {
        method: "PATCH",
        headers,
        body: JSON.stringify({ action: "trash", ids: [a] }),
      });
      assert.equal(trash.status, 200);
      assert.equal((await publicFile(fresh)).status, 404);
      assert.equal((await fetch(base + "?id=" + a, { headers })).status, 404);
      if (process.env.TEST_LARGE !== "1") {
        const archive = await import("../app/api/export/route");
        const url = "http://localhost:3481/api/export";
        assert.equal((await archive.GET(new Request(url))).status, 401);
        const response = await archive.GET(new Request(url, { headers: sessionHeaders }));
        assert.equal(response.status, 200);
        const zip = path.join(tmp, "test.zip");
        fs.writeFileSync(zip, Buffer.from(await response.arrayBuffer()));
        const extract = (name: string) => process.platform === "win32"
          ? execFileSync(path.join(process.env.SystemRoot!, "System32/tar.exe"), ["-xOf", zip, name])
          : execFileSync("unzip", ["-p", zip, name]);
        const entries = JSON.parse(extract("manifest.json").toString());
        assert.ok(!entries.some((row: { id: string }) => row.id === a));
        const kept = entries.find((row: { id: string }) => row.id === b);
        assert.equal(extract(kept.path).toString(), "0123456789");
        const destination = path.join(tmp, "recovered");
        const restore = () => execFileSync(process.platform === "win32" ? "python" : "python3",
          [path.join(cwd, "service", "restore-export.py"), zip, destination], { stdio: "pipe" });
        restore();
        assert.equal(fs.readFileSync(path.join(destination, kept.path), "utf8"), "0123456789");
        assert.throws(restore);
        console.log("Offline recovery and overwrite protection passed");
        assert.ok(!JSON.stringify(entries).includes("passwordHash"));
        console.log("Owner ZIP access, manifest, trash exclusion and file bytes passed");
      }
      await server.close();
      const restarted = createServer();
      const url = await restarted.listen({ host: "127.0.0.1", port: 0 });
      try {
        const result = await fetch(url + "/api/library?id=" + b, {
          headers: { ...headers, Range: "bytes=1-4" },
        });
        assert.equal(result.status, 206);
        assert.equal(await result.text(), "1234");
        console.log(
          "Postgres bootstrap, private upload, trash, restart and range checks passed",
        );
        {
          // A sign-in older than a day still works, and the password makes it count as recent again
          const { database } = await import("../db/runtime");
          const { session } = await import("../db/schema");
          const { POST: confirm } = await import("../app/api/confirm/route");
          const ask = (route: string) => auth()!.handler(new Request("http://localhost:3481/api/auth/" + route, { headers: sessionHeaders }));
          const send = (password: string, more = {}) => confirm(new Request("http://localhost:3481/api/confirm", {
            method: "POST", headers: { ...sessionHeaders, ...more }, body: JSON.stringify({ password }) }));
          const old = () => database().update(session).set({ createdAt: new Date(Date.now() - 2 * 86400000) });
          await old();
          assert.deepEqual([(await ask("list-sessions")).status, (await ask("passkey/generate-register-options")).status], [403, 403]);
          assert.deepEqual([(await ask("get-session")).status, (await ask("list-accounts")).status, (await ask("passkey/list-user-passkeys")).status], [200, 200, 200]);
          assert.equal((await send(pw, { cookie: "" })).status, 401);
          assert.equal((await send(pw, { origin: "https://evil.example" })).status, 403);
          assert.equal((await send("wrong")).status, 403);
          assert.equal((await ask("list-sessions")).status, 403);
          assert.equal((await send(pw)).status, 204);
          assert.deepEqual([(await ask("list-sessions")).status, (await ask("passkey/generate-register-options")).status], [200, 200]);
          const tries = await Promise.all(Array.from({ length: 8 }, () => send("wrong")));
          assert.equal(tries.filter((r) => r.status === 429).length, 3);
          assert.equal((await send(pw)).status, 429);
          console.log("Older sign-ins can be confirmed with the password, with a limit on guesses");
        }
        const { createOTP } = await import("@better-auth/utils/otp");
        const { base32 } = await import("@better-auth/utils/base32");
        const jar = new Map([[cookie.split("=")[0],cookie.substring(cookie.indexOf("=")+1)]]);
        async function postAuth(route: string, body: object) {
          const response = await auth()!.handler(new Request("http://localhost:3481/api/auth/" + route, {
            method: "POST", headers: {...sessionHeaders, cookie: [...jar].map(([k,v])=>k+"="+v).join("; ")},
            body: JSON.stringify(body),
          }));
          for (const line of response.headers.getSetCookie()) {
            const [key,...value] = line.split(";")[0].split("=");
            jar.set(key,value.join("="));
          }
          assert.equal(response.status, 200, route + " status " + response.status);
          return response.json();
        }
        const { events } = await import("../db/schema");
        const { database: open } = await import("../db/runtime");
        const kinds = async () => {
          const rows = await open().select().from(events).orderBy(events.id);
          await open().delete(events);
          return rows.map((row) => row.kind).filter((kind) => /signin|2fa/.test(kind));
        };
        await kinds();
        const setup = await postAuth("two-factor/enable", { password: pw });
        const seed = new URL(setup.totpURI).searchParams.get("secret")!;
        const code = await createOTP(base32.decode(seed)).totp();
        await postAuth("two-factor/verify-totp", {code});
        assert.deepEqual(await kinds(), ["2fa-on"]);
        jar.clear();
        assert.ok((await postAuth("sign-in/email", {email,password:pw})).twoFactorRedirect);
        assert.deepEqual(await kinds(), [], "Not signed in before the second step");
        // A reset also ends a sign-in with the old password that still waits for its second step
        const { acceptLink, createLink } = await import("../db/invites");
        const again = await createLink({ createdBy: process.env.HOST_OWNER_ID!, userId: process.env.HOST_OWNER_ID!, days: 1 });
        assert.equal((await acceptLink(again.split("/").pop()!, { password: pw })).status, 200);
        await assert.rejects(postAuth("two-factor/verify-backup-code", {code:setup.backupCodes[1]}), /status 401/);
        jar.clear();
        assert.ok((await postAuth("sign-in/email", {email,password:pw})).twoFactorRedirect);
        await kinds();
        await postAuth("two-factor/verify-backup-code", {code:setup.backupCodes[0]});
        assert.deepEqual(await kinds(), ["signin"]);
        await postAuth("two-factor/disable", {password:pw});
        console.log("Authenticator enrollment, password challenge, backup code and disable passed");
      } finally {
        await restarted.close();
      }
      {
        // A new install lets exactly one person with the code from the log become the owner
        const runtime = await import("../db/runtime");
        const { Client } = await import("pg");
        const client = new Client({ connectionString: process.env.HOST_DATABASE_URL });
        await client.connect();
        await client.query("CREATE DATABASE fresh");
        await client.end();
        await runtime.closePool();
        process.env.HOST_DATABASE_URL = process.env.HOST_DATABASE_URL!.replace(/postgres$/, "fresh");
        const saved = process.env.HOST_OWNER_ID;
        delete process.env.HOST_OWNER_ID;
        execFileSync(process.execPath, ["--import", "tsx", "db/migrate.ts"], { cwd, env: process.env });
        const { needsSetup, announceCode } = await import("../db/first-run");
        const { POST: setup } = await import("../app/api/setup/route");
        assert.equal(await needsSetup(), true);
        let code = "";
        let log = console.log;
        console.log = (line: string) => { code = String(line).split("code: ")[1] || code; };
        announceCode();
        const claim = (body: object) => setup(new Request("http://localhost:3481/api/setup", {
          method: "POST", headers: sessionHeaders, body: JSON.stringify({ name: "First", password: "first-password", ...body }) }));
        const original = code;
        assert.equal((await claim({ code: "AAAAA-AAAAA", email: "thief@example.org" })).status, 403);
        for (let i = 0; i < 20; i++) await claim({ code: "WRONG-" + i, email: "thief@example.org" });
        assert.notEqual(code, original, "Guessing replaces the code");
        assert.equal((await claim({ code: original, email: "thief@example.org" })).status, 403);
        const race = await Promise.all(["a", "b", "c"].map((who) => claim({ code: code.toLowerCase(), email: who + "@example.org" })));
        console.log = log;
        assert.deepEqual(race.map((r) => r.status).sort(), [200, 410, 410]);
        const cookie = race.find((r) => r.status === 200)!.headers.getSetCookie()[0].split(";")[0];
        assert.equal((await runtime.identity(new Headers({ cookie })))!.admin, true);
        assert.equal(await needsSetup(), false);
        assert.equal((await claim({ code, email: "late@example.org" })).status, 410);
        // Older installs keep their file list when it moves into the database
        const { importIndexes, pendingImports } = await import("../db/import-index");
        const { listItems } = await import("../db/items");
        const { userDir } = await import("../app/space");
        const owner = (await runtime.identity(new Headers({ cookie })))!.id;
        const old = path.join(tmp, userDir(owner));
        fs.mkdirSync(old, { recursive: true });
        const rows = Array.from({ length: 1234 }, (_, i) => ({
          id: "old-" + i, name: "File " + i + " é'\"", parent: i % 7 ? "root" : "folder", type: "image/png", size: i,
          time: 5000 - i, blob: "b".repeat(64), ...(i % 5 ? {} : { share: "old-link-" + i, star: true }),
          ...(i % 11 ? {} : { embed: { title: "Title " + i }, maxViews: 3, views: 1 }),
        }));
        fs.writeFileSync(path.join(old, "index.json"), JSON.stringify(rows));
        assert.equal((await pendingImports()).length, 1);
        log = console.log; console.log = () => {};
        await importIndexes(); await importIndexes();
        console.log = log;
        assert.deepEqual(await pendingImports(), []);
        const sorted = (list: object[]) => list.map((row) => JSON.stringify(Object.entries(row).sort())).sort();
        assert.deepEqual(sorted(await listItems(owner)), sorted(rows));
        assert.ok(fs.existsSync(path.join(old, "index.imported.json")));
        const { checkImports } = await import("./import/check");
        await checkImports(path.join(tmp, "imports"));
        process.env.HOST_OWNER_ID = saved;
        console.log("Moving an older file list into the database keeps every detail");
        console.log("First-run setup needs the logged code and works once");
      }
    } finally {
      server.server.closeAllConnections();
      await server.close();
    }
  } finally {
    process.chdir(cwd);
    await (await import("../db/runtime")).closePool();
    await pg.stop();
    // Windows can hold on to files for a moment. That must not hide why a test failed.
    try {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
    } catch {}
  }
}
run().then(() => process.exit(), (e) => {
  const where = e.stack?.split("\n").filter((line: string) => /(test|check)\.ts:/.test(line)).join("\n");
  console.error(e.name, e.code, e.message.slice(0, 600), e.cause?.message ?? "", where);
  process.exit(1);
});
