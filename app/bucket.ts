import { AwsClient } from "aws4fetch";
import { createHash } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";

/** Any storage that speaks S3, such as AWS, Cloudflare R2, Backblaze B2, Wasabi, MinIO or Garage. */
export type Bucket = {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
};

const MIB = 1048576;
const PART = 16 * MIB;

export class BucketError extends Error {
  status: number;
  code: string;
  constructor(message: string, status = 0, code = "") {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const PLAIN: Record<string, string> = {
  AccessDenied: "The key is not allowed to do that. It needs to read, write, list and delete.",
  InvalidAccessKeyId: "The access key is not right.",
  SignatureDoesNotMatch: "The secret key is not right.",
  NoSuchBucket: "There is no bucket with that name.",
  PermanentRedirect: "The bucket is in another region.",
  AuthorizationHeaderMalformed: "The region is not right.",
};

const text = (xml: string, tag: string) => xml.match(new RegExp(`<${tag}>([^<]*)</${tag}>`))?.[1] ?? "";
const decode = (value: string) =>
  value.replace(/&(amp|lt|gt|quot|apos);/g, (_, name) =>
    ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" })[name as string]!);

/** Reads the form an administrator filled in. Returns nothing when it cannot be right. */
export function readBucket(data: any): Bucket | undefined {
  const field = (name: keyof Bucket, max: number) =>
    typeof data?.[name] === "string" && data[name].trim().length <= max ? data[name].trim() : "";
  let endpoint = "";
  try {
    const url = new URL(field("endpoint", 300));
    if (/^https?:$/.test(url.protocol) && !url.username && !url.search) endpoint = url.href.replace(/\/+$/, "");
  } catch {}
  const bucket = field("bucket", 100);
  const accessKeyId = field("accessKeyId", 200);
  const secretAccessKey = field("secretAccessKey", 300);
  if (!endpoint || !/^[a-zA-Z0-9._-]+$/.test(bucket) || /^\.+$/.test(bucket) || !accessKeyId || !secretAccessKey) return;
  return { endpoint, region: field("region", 60) || "auto", bucket, accessKeyId, secretAccessKey };
}

/** Collects a stream into pieces of one size, so memory use stays the same for any file. */
export async function* pieces(source: AsyncIterable<Uint8Array>, size: number) {
  let parts: Uint8Array[] = [];
  let held = 0;
  for await (let chunk of source) {
    while (held + chunk.length >= size) {
      const take = size - held;
      parts.push(chunk.subarray(0, take));
      yield Buffer.concat(parts);
      parts = [];
      held = 0;
      chunk = chunk.subarray(take);
    }
    if (chunk.length) {
      parts.push(chunk);
      held += chunk.length;
    }
  }
  if (held) yield Buffer.concat(parts);
}

export class BucketClient {
  private aws: AwsClient;
  private base: string;
  private prefix: string;

  /** Everything this client touches stays below the prefix. */
  constructor(settings: Bucket, prefix: string) {
    const { accessKeyId, secretAccessKey, region } = settings;
    this.aws = new AwsClient({ accessKeyId, secretAccessKey, region, service: "s3", retries: 0 });
    this.base = settings.endpoint + "/" + settings.bucket;
    this.prefix = prefix;
  }

  private async send(method: string, key: string | null, options: {
    query?: string; headers?: Record<string, string>; body?: Buffer; attempts?: number;
  } = {}) {
    const { query = "", headers = {}, body, attempts = 4 } = options;
    const url = this.base + (key === null ? "" : "/" + this.prefix + key) + query;
    for (let attempt = 1; ; attempt++) {
      let failure: BucketError;
      const stop = new AbortController();
      // Covers connecting and the first answer. A long download afterwards may take its time.
      const timer = setTimeout(() => stop.abort(), body ? 300000 : 30000);
      try {
        const request = await this.aws.sign(url, {
          method,
          body: body as BodyInit | undefined,
          headers: {
            ...headers,
            "x-amz-content-sha256": createHash("sha256").update(body ?? "").digest("hex"),
          },
        });
        const response = await fetch(request, { redirect: "manual", signal: stop.signal });
        if (response.ok || response.status === 404 && !body && method !== "POST") return response;
        const xml = await response.text().catch(() => "");
        const code = text(xml, "Code");
        failure = new BucketError(
          PLAIN[code] ?? `The storage answered with an error (${code || response.status}).`,
          response.status, code,
        );
        if (![408, 429].includes(response.status) && response.status < 500) throw failure;
      } catch (error) {
        if (error instanceof BucketError) throw error;
        failure = new BucketError("Could not reach the storage. Check the address.");
      } finally {
        clearTimeout(timer);
      }
      if (attempt >= attempts) throw failure;
      await pause(400 * 3 ** (attempt - 1));
    }
  }

  async get(key: string, range?: { start: number; end: number }) {
    const response = await this.send("GET", key, {
      headers: range ? { range: `bytes=${range.start}-${range.end}` } : {},
    });
    if (response.status === 404) {
      const code = text(await response.text(), "Code");
      if (code === "NoSuchBucket") throw new BucketError(PLAIN[code], 404, code);
      return undefined;
    }
    if (range && response.status !== 206) {
      await response.body?.cancel();
      throw new BucketError("The storage does not support reading parts of a file.");
    }
    return response.body as ReadableStream<Uint8Array>;
  }

  /** The size of what is stored there, or nothing. */
  async size(key: string) {
    const response = await this.send("HEAD", key);
    return response.status === 404 ? undefined : Number(response.headers.get("content-length"));
  }

  /** Stores a stream. Every piece is checked by the storage against its checksum. */
  async put(key: string, source: AsyncIterable<Uint8Array>, size: number) {
    const part = Math.max(PART, Math.ceil(size / 9000 / MIB) * MIB);
    if (size <= part) {
      const chunks = [];
      for await (const chunk of source) chunks.push(chunk);
      const body = Buffer.concat(chunks);
      if (body.length !== size) throw Error("The file changed while it was being sent");
      const response = await this.send("PUT", key, { body });
      await response.body?.cancel();
      return;
    }
    const started = await this.send("POST", key, { query: "?uploads=" });
    const id = encodeURIComponent(decode(text(await started.text(), "UploadId")));
    if (!id) throw new BucketError("The storage does not support large files.");
    try {
      const tags: string[] = [];
      let sent = 0;
      for await (const body of pieces(source, part)) {
        const response = await this.send("PUT", key, { query: `?partNumber=${tags.length + 1}&uploadId=${id}`, body });
        await response.body?.cancel();
        tags.push(response.headers.get("etag") ?? "");
        sent += body.length;
      }
      if (sent !== size) throw Error("The file changed while it was being sent");
      const list = tags.map((tag, i) => `<Part><PartNumber>${i + 1}</PartNumber><ETag>${tag}</ETag></Part>`).join("");
      const done = await this.send("POST", key, {
        query: `?uploadId=${id}`,
        headers: { "content-type": "application/xml" },
        body: Buffer.from(`<CompleteMultipartUpload>${list}</CompleteMultipartUpload>`),
      });
      // This one can fail with a normal status, because the answer starts before the work is done.
      if ((await done.text()).includes("<Error>")) throw new BucketError("The storage could not put the file together.");
    } catch (error) {
      await this.send("DELETE", key, { query: `?uploadId=${id}`, attempts: 1 }).catch(() => {});
      throw error;
    }
    if ((await this.size(key)) !== size) throw new BucketError("The stored file has the wrong size.");
  }

  async remove(key: string) {
    const response = await this.send("DELETE", key);
    await response.body?.cancel();
  }

  /** Every key below a folder with its size. */
  async *list(folder = ""): AsyncGenerator<{ key: string; size: number }> {
    let next = "";
    do {
      const query = new URLSearchParams({ "list-type": "2", prefix: this.prefix + folder });
      if (next) query.set("continuation-token", next);
      const response = await this.send("GET", null, { query: "?" + query });
      const xml = await response.text();
      if (response.status === 404) throw new BucketError(PLAIN.NoSuchBucket, 404, "NoSuchBucket");
      for (const [, entry] of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g))
        yield { key: decode(text(entry, "Key")).slice(this.prefix.length), size: Number(text(entry, "Size")) };
      next = text(xml, "IsTruncated") === "true" ? decode(text(xml, "NextContinuationToken")) : "";
    } while (next);
  }

  /** Tries everything Host needs, so a wrong setting shows up before any file is moved. */
  async test() {
    const key = "host-test-" + createHash("sha256").update(String(Math.random())).digest("hex").slice(0, 16);
    const body = Buffer.from("Host connection test");
    await this.put(key, (async function* () { yield body; })(), body.length);
    try {
      const part = await this.get(key, { start: 5, end: 14 });
      const read = part ? await new Response(part).text() : "";
      let listed = false;
      for await (const found of this.list(key)) listed ||= found.key === key;
      if (read !== "connection" || !listed) throw new BucketError("The storage did not return what was saved.");
    } finally {
      await this.remove(key);
    }
  }
}
