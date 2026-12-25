import type { Readable } from "node:stream";

const dropped = new WeakMap<Readable, () => void>();

/**
 * What arrives in `source`, as a web stream. Node's own Readable.toWeb throws outside of any request when
 * the reader stops while data is on its way, and that ends the whole server. Here, stopping only means that
 * the rest is read and thrown away, so the connection stays usable for the answer.
 */
export function webBody(source: Readable): ReadableStream<Uint8Array> {
  let over = false;
  const drop = () => {
    over = true;
    source.resume();
  };
  dropped.set(source, drop);
  return new ReadableStream<Uint8Array>(
    {
      start(controller) {
        const fail = () => {
          if (over) return;
          over = true;
          controller.error(new Error("Upload interrupted"));
        };
        source.on("data", (chunk: Buffer) => {
          if (over) return;
          controller.enqueue(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength));
          if ((controller.desiredSize ?? 0) <= 0) source.pause();
        });
        source.once("end", () => {
          if (over) return;
          over = true;
          controller.close();
        });
        source.once("error", fail);
        source.once("close", fail);
        source.pause();
      },
      pull() {
        source.resume();
      },
      cancel: drop,
    },
    new ByteLengthQueuingStrategy({ highWaterMark: 256 * 1024 }),
  );
}

/** Lets go of what is still arriving, read or not. Left unread, it blocks the next request on this connection. */
export function skipRest(source: Readable) {
  if (source.readableEnded || source.destroyed) return;
  const drop = dropped.get(source);
  if (drop) return drop();
  source.unpipe();
  source.resume();
}
