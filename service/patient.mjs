import http from "node:http";

// Loaded before the website starts. Node.js cuts off any request that takes longer than five minutes to arrive,
// and Next.js has no setting for it. Uploaders such as ShareX send a file in one go, so large files need longer.
const create = http.createServer;
http.createServer = (...options) => {
  const server = create(...options);
  server.requestTimeout = 24 * 3600 * 1000;
  return server;
};

// The website passes everything on to the storage service with fetch, which also gives up after five minutes without
// an answer. Checking and compressing a very large file can take longer. Only fetch itself knows its class, so it is asked for.
await fetch("data:,");
const current = Symbol.for("undici.globalDispatcher.1");
const Agent = globalThis[current]?.constructor;
if (Agent) globalThis[current] = new Agent({ headersTimeout: 24 * 3600 * 1000, bodyTimeout: 24 * 3600 * 1000 });
