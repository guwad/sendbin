import { NAME } from "../../app/brand";
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, randomInt } from "node:crypto";
import { pieces } from "../../app/bucket";

/**
 * Encrypts everything before it leaves this server. Each object gets its own key, made from the
 * recovery key, a random salt and the object's name, so objects cannot be read, changed or swapped.
 * Pieces are numbered and the last one is marked, so a shortened object is noticed too.
 */
const MAGIC = Buffer.from("HOSTB1");
const SALT = 16;
const PIECE = 1048576;
const TAG = 16;

const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
/** 160 bits, in groups that can be written down. */
export function newRecoveryKey() {
  return Array.from({ length: 8 }, () =>
    Array.from({ length: 4 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("")).join("-");
}
export function readRecoveryKey(value: unknown) {
  const plain = typeof value === "string" ? value.toUpperCase().replace(/[\s-]/g, "") : "";
  if (plain.length !== 32 || [...plain].some((c) => !ALPHABET.includes(c))) return undefined;
  return Buffer.from(hkdfSync("sha256", plain, "host-backup", "master", 32));
}

/** Names say nothing about the contents, not even their checksum. */
export const hiddenName = (master: Buffer, name: string) =>
  createHmac("sha256", master).update("name:" + name).digest("hex");

const keyFor = (master: Buffer, salt: Buffer, name: string) =>
  Buffer.from(hkdfSync("sha256", master, salt, "object:" + name, 32));
function nonce(index: number, last: boolean) {
  const value = Buffer.alloc(12);
  value.writeUInt32BE(index, 7);
  value[11] = last ? 1 : 0;
  return value;
}

export const sealedSize = (size: number) =>
  MAGIC.length + SALT + size + TAG * Math.max(1, Math.ceil(size / PIECE));

export async function* seal(master: Buffer, name: string, source: AsyncIterable<Uint8Array>) {
  const salt = randomBytes(SALT);
  const key = keyFor(master, salt, name);
  yield Buffer.concat([MAGIC, salt]);
  let index = 0;
  let held: Buffer | undefined;
  const lock = (piece: Buffer, last: boolean) => {
    const cipher = createCipheriv("aes-256-gcm", key, nonce(index++, last));
    return Buffer.concat([cipher.update(piece), cipher.final(), cipher.getAuthTag()]);
  };
  for await (const piece of pieces(source, PIECE)) {
    if (held) yield lock(held, false);
    held = piece;
  }
  yield lock(held ?? Buffer.alloc(0), true);
}

export class WrongKey extends Error {}

export async function* open(master: Buffer, name: string, source: AsyncIterable<Uint8Array>) {
  let key: Buffer | undefined;
  let index = 0;
  let held: Buffer | undefined;
  const unlock = (piece: Buffer, last: boolean) => {
    if (piece.length < TAG) throw new WrongKey("The backup is damaged.");
    const decipher = createDecipheriv("aes-256-gcm", key!, nonce(index++, last));
    decipher.setAuthTag(piece.subarray(-TAG));
    try {
      return Buffer.concat([decipher.update(piece.subarray(0, -TAG)), decipher.final()]);
    } catch {
      throw new WrongKey("The recovery key is not right, or the backup is damaged.");
    }
  };
  // The header is short, so the rest is regrouped after taking it off.
  async function* body() {
    let start = Buffer.alloc(0);
    for await (const chunk of source) {
      if (key) {
        yield chunk;
        continue;
      }
      start = Buffer.concat([start, chunk]);
      if (start.length < MAGIC.length + SALT) continue;
      if (!start.subarray(0, MAGIC.length).equals(MAGIC)) throw new WrongKey(`This is not a ${NAME} backup.`);
      key = keyFor(master, start.subarray(MAGIC.length, MAGIC.length + SALT), name);
      yield start.subarray(MAGIC.length + SALT);
    }
  }
  for await (const piece of pieces(body(), PIECE + TAG)) {
    if (held) yield unlock(held, false);
    held = piece;
  }
  if (!held) throw new WrongKey("The backup is damaged.");
  yield unlock(held, true);
}
