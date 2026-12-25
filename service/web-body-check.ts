import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import { PassThrough, Readable } from "node:stream";
import { skipRest, webBody } from "./web-body";

/** Uploads that are refused, stopped or cut off while data is arriving. Any stray exception ends this process. */
export async function checkWebBody() {
  const data = Buffer.alloc(3 << 20, "sendbin");
  const hash = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
  assert.equal(hash(new Uint8Array(await new Response(webBody(Readable.from([data.subarray(0, 5), data.subarray(5)]))).arrayBuffer())), hash(data));

  // stopped at every possible moment, with data already waiting
  for (let round = 0; round < 300; round++) {
    const source = new PassThrough({ highWaterMark: 1 << 20 });
    for (let i = 0; i < 8; i++) source.write(data.subarray(0, 40_000));
    const reader = webBody(source).getReader();
    for (let i = 0; i < round % 5; i++) await reader.read();
    void reader.cancel();
    source.write(data.subarray(0, 40_000));
    if (round % 3) await new Promise((r) => setImmediate(r));
    source.end();
    await new Promise((r) => (source.readableEnded ? r(0) : source.once("end", r)));
  }

  // a server that refuses early still answers, and the connection can be used again
  const server = createServer(async (req, res) => {
    const reader = webBody(req).getReader();
    if (req.url === "/refuse") {
      await reader.read();
      void reader.cancel();
    }
    // "/ignore" never reads another byte
    skipRest(req);
    res.writeHead(413).end("disk-full");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  for (const path of ["/refuse", "/ignore", "/refuse"]) {
    const [status, text] = await new Promise<[number, string]>((resolve, reject) => {
      const req = request({ port, path, method: "POST", headers: { "content-length": data.length * 8 } }, (res) => {
        let body = "";
        res.on("data", (d) => (body += d)).on("end", () => resolve([res.statusCode!, body]));
      });
      req.on("error", reject);
      void (async () => {
        for (let i = 0; i < 8; i++) if (!req.write(data)) await new Promise((r) => req.once("drain", r));
        req.end();
      })();
    });
    assert.deepEqual([status, text], [413, "disk-full"]);
  }

  // the sender disappears halfway: an error for whoever reads, not the end of the server
  const cut = new PassThrough();
  const reading = new Response(webBody(cut)).arrayBuffer();
  cut.write("half");
  setImmediate(() => cut.destroy());
  await assert.rejects(reading, /interrupted/);
  server.close();
  server.closeAllConnections();
}
