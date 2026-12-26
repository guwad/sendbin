import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "pg";

const folder = () => process.env.HOST_MIGRATIONS || "db/migrations";
/** Sign-ins and one-time codes are left out, so nobody is signed in after a restore. */
const SKIP = new Set(["sessions", "verification", "remote_files", "removed_items"]);
/** These come first because the others point at them. */
const FIRST = ["users", "items"];

type Journal = { entries: { tag: string }[] };
const journal = (): Journal => JSON.parse(fs.readFileSync(path.join(folder(), "meta/_journal.json"), "utf8"));
export const schemaLevel = () => journal().entries.length;

const quote = (name: string) => '"' + name.replaceAll('"', '""') + '"';
async function connect() {
  const client = new Client({ connectionString: process.env.HOST_DATABASE_URL });
  // Without this, a database restart in the middle would stop the whole server. The running query fails by itself.
  client.on("error", (error) => console.error("Database connection lost:", error.message));
  await client.connect();
  return client;
}
async function tables(client: Client) {
  const { rows } = await client.query<{ name: string }>("select tablename as name from pg_tables where schemaname = 'public' order by 1");
  const names = rows.map((row) => row.name).filter((name) => !SKIP.has(name));
  return [...FIRST.filter((name) => names.includes(name)), ...names.filter((name) => !FIRST.includes(name))];
}

/** Every row as one line of JSON, all from the same moment. */
export async function* dumpTables() {
  const client = await connect();
  try {
    await client.query("begin isolation level repeatable read read only");
    for (const name of await tables(client)) {
      yield Buffer.from(JSON.stringify({ table: name }) + "\n");
      await client.query(`declare host_backup cursor for select to_jsonb(t)::text as row from public.${quote(name)} t`);
      while (true) {
        const { rows } = await client.query<{ row: string }>("fetch 1000 from host_backup");
        if (!rows.length) break;
        yield Buffer.from(rows.map((row) => row.row + "\n").join(""));
      }
      await client.query("close host_backup");
    }
    await client.query("commit");
  } finally {
    await client.end();
  }
}

/** Database updates up to the one the backup was made with. Later ones run on the next start. */
function updatesUntil(level: number) {
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), "host-updates-"));
  fs.cpSync(folder(), copy, { recursive: true });
  const all = journal();
  fs.writeFileSync(path.join(copy, "meta/_journal.json"), JSON.stringify({ ...all, entries: all.entries.slice(0, level) }));
  return copy;
}

/** Not readline, which also splits at characters that file names may contain. */
async function* lines(source: AsyncIterable<Uint8Array>) {
  let parts: Uint8Array[] = [];
  for await (let chunk of source) {
    for (let end; (end = chunk.indexOf(10)) >= 0; chunk = chunk.subarray(end + 1)) {
      yield Buffer.concat([...parts, chunk.subarray(0, end)]).toString();
      parts = [];
    }
    if (chunk.length) parts.push(chunk);
  }
  if (parts.length) throw Error("The backup ends too early");
}

/** Fills an install that has no accounts yet. */
export async function loadTables(source: AsyncIterable<Uint8Array>, level: number) {
  const client = await connect();
  try {
    const { rows } = await client.query("select 1 from public.users limit 1");
    if (rows.length) throw Error("This install already has accounts");
    if (level !== schemaLevel()) {
      await client.query("drop schema public cascade; drop schema if exists drizzle cascade; create schema public");
      const older = updatesUntil(level);
      try {
        await migrate(drizzle(client), { migrationsFolder: older });
      } finally {
        fs.rmSync(older, { recursive: true, force: true });
      }
    }
    await client.query("begin");
    let table = "";
    let waiting: string[] = [];
    let known = new Set<string>();
    const flush = async () => {
      if (!waiting.length) return;
      await client.query(
        `insert into public.${quote(table)} select * from jsonb_populate_recordset(null::public.${quote(table)}, $1::jsonb)`,
        ["[" + waiting.join(",") + "]"],
      );
      waiting = [];
    };
    known = new Set(await tables(client));
    for await (const line of lines(source)) {
      if (!line) continue;
      if (line.startsWith('{"table":')) {
        await flush();
        table = JSON.parse(line).table;
        if (!known.has(table)) throw Error("The backup has a table this version does not know");
      } else {
        waiting.push(line);
        if (waiting.length >= 500) await flush();
      }
    }
    await flush();
    // Numbered rows continue after the highest one that came back.
    const { rows: numbered } = await client.query<{ table: string; column: string }>(
      "select table_name as table, column_name as column from information_schema.columns where table_schema = 'public' and is_identity = 'YES'")
    for (const { table: name, column } of numbered)
      await client.query(`select setval(pg_get_serial_sequence($1, $2), coalesce((select max(${quote(column)}) from public.${quote(name)}), 0) + 1, false)`, ["public." + quote(name), column])
    await client.query("commit");
  } catch (error) {
    await client.query("rollback").catch(() => {});
    // Leaves a working empty install, so the restore can be tried again.
    await migrate(drizzle(client), { migrationsFolder: folder() }).catch(() => {});
    throw error;
  } finally {
    await client.end();
  }
}
