import { NAME } from "./brand";
import { useEffect, useRef, useState } from "react";
import { Copy } from "@phosphor-icons/react";
import { Upload as TusUpload } from "tus-js-client";
import { fmt } from "./transfers";

type Service = "zipline" | "xbackbone" | "chibisafe" | "zip" | "folder" | "links";
type Person = { name: string; email: string; files: number; folders: number; links: number; notes: string[]; more: number };
type Job = {
  id?: string;
  phase: "idle" | "collecting" | "reading" | "ready" | "running" | "done" | "failed";
  service?: Service;
  people?: Person[];
  done: number;
  total: number;
  current?: string;
  error?: string;
  results: { name: string; email: string; lines: string[]; link?: string }[];
  shelf?: { files: string[]; folders: string[] };
};

const services: Record<Service, { name: string; source?: { label: string; accept: string }; folder?: string; help: string }> = {
  zipline: {
    name: "Zipline 4",
    source: { label: "Export file (.json)", accept: ".json" },
    folder: "Uploads folder",
    help: "In Zipline, open Server settings and export the server data. The uploads folder is the one Zipline stores files in.",
  },
  xbackbone: {
    name: "XBackBone 3 or 4",
    source: { label: "Database file (.db, .sqlite or .sql)", accept: ".db,.sqlite,.sqlite3,.sql" },
    folder: "Storage folder",
    help: "With SQLite, version 3 keeps the file in resources/database. With MySQL, use an export made with mysqldump or phpMyAdmin.",
  },
  chibisafe: {
    name: "Chibisafe 7",
    source: { label: "Database file (.db)", accept: ".db,.sqlite,.sqlite3" },
    folder: "Uploads folder",
    help: "Update older versions to Chibisafe 7 first. You need the file from its database folder.",
  },
  zip: {
    name: "A ZIP file",
    source: { label: "ZIP file", accept: ".zip" },
    help: "For the export people can download from their own account here, on Zipline or on XBackBone, or any other ZIP. Everything starts out private.",
  },
  folder: { name: "A folder of files", folder: "Folder", help: "Folders inside it are kept. Everything starts out private." },
  links: {
    name: "Short links (.csv)",
    source: { label: "CSV file", accept: ".csv" },
    help: "For YOURLS, Shlink and others. The first line needs a column for the code and one for the address.",
  },
};

export function Import({ demo, scope }: { demo: boolean; scope: "everyone" | "mine" }) {
  const mine = scope === "mine";
  const [job, set] = useState<Job>();
  const [accounts, know] = useState<{ email: string; self: boolean }[]>([]);
  const [service, choose] = useState<Service>(mine ? "zip" : "zipline");
  const [from, where] = useState<"upload" | "server">("upload");
  const [shelfFile, pickFile] = useState("");
  const [shelfFolder, pickFolder] = useState("");
  const [targets, aim] = useState<string[]>([]);
  const [sending, progress] = useState<{ files: number; of: number; bytes: number; total: number }>();
  const [busy, wait] = useState(false);
  const [message, say] = useState("");
  const source = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);
  const stop = useRef<(() => void) | null>(null);

  async function send(body?: object): Promise<Job> {
    const r = await fetch("/api/import?scope=" + scope, {
      method: body ? "POST" : "GET",
      headers: { "x-host-ui": "1", "content-type": "application/json" },
      body: body && JSON.stringify(body),
      cache: "no-store",
    });
    const data = await r.json().catch(() => null);
    if (!r.ok) throw Error(data?.message || "Could not reach the importer.");
    set(data);
    return data;
  }
  useEffect(() => {
    if (demo) return;
    send().catch((e) => say(e.message));
    if (!mine) fetch("/api/users", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((data) => know(data.users))
      .catch(() => {});
    return () => stop.current?.();
  }, [demo]);
  useEffect(() => {
    if (job?.phase !== "running" && job?.phase !== "reading") return;
    const timer = setInterval(() => void send().catch(() => {}), 1000);
    return () => clearInterval(timer);
  }, [job?.phase]);
  useEffect(() => {
    if (!sending) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [!!sending]);

  /** Sends several files at once, because these libraries are often thousands of small ones. */
  async function upload(id: string, files: { file: File; role: "source" | "file"; path: string }[]) {
    const total = files.reduce((sum, { file }) => sum + file.size, 0);
    const sent = new Map<number, number>();
    let next = 0;
    let finished = 0;
    let halted = false;
    const active = new Set<TusUpload>();
    stop.current = () => { halted = true; for (const one of active) void one.abort(true).catch(() => {}); };
    const show = () =>
      progress({ files: finished, of: files.length, bytes: [...sent.values()].reduce((a, b) => a + b, 0), total });
    show();
    const timer = setInterval(show, 400);
    const worker = async () => {
      while (next < files.length && !halted) {
        const index = next++;
        const { file, role, path } = files[index];
        await new Promise<void>((done, failed) => {
          const one = new TusUpload(file, {
            endpoint: "/api/tus",
            chunkSize: 25 * 1024 * 1024,
            uploadDataDuringCreation: true,
            storeFingerprintForResuming: false,
            retryDelays: [0, 1000, 3000, 8000],
            metadata: { filename: file.name, import: id, role, path, modified: String(file.lastModified) },
            onProgress: (bytes) => { sent.set(index, bytes); },
            onSuccess: () => { active.delete(one); sent.set(index, file.size); finished++; done(); },
            onError: (error) => { active.delete(one); failed(error); },
          });
          active.add(one);
          one.start();
        });
      }
    };
    try {
      await Promise.all(Array.from({ length: 4 }, worker));
      if (halted) throw Error("Stopped.");
    } catch (error) {
      stop.current?.();
      const reason = (error as { originalResponse?: { getBody?: () => string } }).originalResponse?.getBody?.();
      throw (error as Error).message === "Stopped." ? error
        : Error(reason === "storage-limit" ? "This is larger than the space you have left."
          : reason === "disk-full" ? "The server does not have enough free space."
          : reason === "file-limit" ? "This has more files than you have room for."
          : "An upload failed. Check your connection and try again.");
    } finally {
      clearInterval(timer);
      stop.current = null;
      progress(undefined);
    }
  }

  async function prepare() {
    const info = services[service];
    const chosen: { file: File; role: "source" | "file"; path: string }[] = [];
    if (from === "upload") {
      const one = source.current?.files?.[0];
      const many = Array.from(folder.current?.files ?? []);
      if (info.source && !one) return say("Choose the " + info.source.label.toLowerCase().replace(/ \(.*/, "") + ".");
      if (info.folder && !many.length) return say("Choose the " + info.folder.toLowerCase() + ".");
      if (info.source) chosen.push({ file: one!, role: "source", path: one!.name });
      // The browser puts the name of the chosen folder first. The services do not know it.
      if (info.folder)
        for (const file of many)
          chosen.push({ file, role: "file", path: file.webkitRelativePath.split("/").slice(1).join("/") || file.name });
    }
    wait(true);
    say("");
    try {
      const { id } = await send({ action: "begin" });
      if (chosen.length) await upload(id!, chosen);
      const ready = await send({ action: "preview", id, service, from, file: shelfFile, folder: shelfFolder });
      const me = accounts.find((row) => row.self)?.email ?? "";
      aim((ready.people ?? []).map((person) => person.email || (ready.people!.length === 1 ? me : "")));
    } catch (e) {
      say((e as Error).message);
      await send().catch(() => {});
    }
    finally { wait(false); }
  }
  async function step(body: object) {
    wait(true);
    say("");
    try { await send(body); }
    catch (e) { say((e as Error).message); }
    finally { wait(false); }
  }

  if (demo) return <div className="adminContent"><small>Sign in to import files.</small></div>;
  if (!job) return <div className="adminContent"><small>{message || "Loading…"}</small></div>;
  const info = services[service];
  const shelf = job.shelf ?? { files: [], folders: [] };
  const known = new Set(accounts.map((row) => row.email.toLowerCase()));

  return (
    <div className="adminContent importPanel">
      {(job.phase === "idle" || job.phase === "collecting") && <>
        <b>{mine ? "Import into your library" : `Move to ${NAME}`}</b>
        <small>{mine
          ? "Bring in your files or short links from somewhere else. They count towards your storage."
          : `Bring everybody's files, folders, tags and short links from another service. Old links keep working if ${NAME} takes over the same address.`}</small>
        <label className="prefRow">From
          <select value={service} disabled={busy} onChange={(e) => { choose(e.target.value as Service); say(""); }}>
            {Object.entries(services).filter(([key]) => !mine || ["zip", "folder", "links"].includes(key)).map(([key, { name }]) => <option key={key} value={key}>{name}</option>)}
          </select>
        </label>
        <small>{info.help}</small>
        {!mine && <label className="prefRow">The files are
          <select value={from} disabled={busy} onChange={(e) => where(e.target.value as typeof from)}>
            <option value="upload">On this device</option>
            <option value="server">Already on the server</option>
          </select>
        </label>}
        {from === "upload" ? <div key={service} className="importFiles">
          {info.source && <label>{info.source.label}
            <input ref={source} type="file" accept={info.source.accept} disabled={busy} />
          </label>}
          {info.folder && <label>{info.folder}
            <input ref={(el) => { folder.current = el; el?.setAttribute("webkitdirectory", ""); }} type="file" multiple disabled={busy} />
          </label>}
        </div> : <>
          <small>Put them in the <code>data/import</code> folder next to {NAME}&apos;s compose file, then refresh this list.</small>
          {info.source && <label className="prefRow">{info.source.label}
            <select value={shelfFile} onChange={(e) => pickFile(e.target.value)}>
              <option value="">Choose…</option>
              {shelf.files.map((name) => <option key={name}>{name}</option>)}
            </select>
          </label>}
          {info.folder && <label className="prefRow">{info.folder}
            <select value={shelfFolder} onChange={(e) => pickFolder(e.target.value)}>
              <option value="">Choose…</option>
              {shelf.folders.map((name) => <option key={name}>{name}</option>)}
            </select>
          </label>}
          <button type="button" disabled={busy} onClick={() => send().catch((e) => say(e.message))}>Refresh list</button>
        </>}
        {sending ? <div className="transfers importProgress">
          <progress aria-label="Upload" max={Math.max(1, sending.total)} value={sending.bytes} />
          <small>{sending.files.toLocaleString()} of {sending.of.toLocaleString()} files · {fmt(sending.bytes)} of {fmt(sending.total)}. Keep this page open.</small>
          <button type="button" onClick={() => stop.current?.()}>Stop</button>
        </div> : <button type="button" className="primary" disabled={busy} onClick={prepare}>{busy ? "Reading…" : "Continue"}</button>}
      </>}

      {job.phase === "reading" && <small>Reading what you sent…</small>}
      {job.phase === "ready" && mine && <>
        <b>Ready to import</b>
        {job.people?.map((person, index) => <small key={index}>
          {person.files.toLocaleString()} files · {person.folders.toLocaleString()} folders · {person.links.toLocaleString()} short links
        </small>)}
        <small>Files you already imported are skipped. Nothing has been changed yet.</small>
        <button type="button" className="primary" disabled={busy} onClick={() => step({ action: "start", id: job.id })}>Import</button>
        <button type="button" disabled={busy} onClick={() => step({ action: "cancel" })}>Cancel</button>
      </>}
      {job.phase === "ready" && !mine && <>
        <b>Who gets what</b>
        <small>Pick an account for each person, or type a new email to create one. Leave it empty to skip them. Nothing has been imported yet.</small>
        <datalist id="host-accounts">{accounts.map((row) => <option key={row.email} value={row.email} />)}</datalist>
        {job.people?.map((person, index) => (
          <div key={index} className="userRow">
            {person.name && <b>{person.name}</b>}
            <small>
              {person.files.toLocaleString()} files · {person.folders.toLocaleString()} folders · {person.links.toLocaleString()} short links
            </small>
            <input aria-label={"Account for " + (person.name || "these files")} type="email" list="host-accounts" placeholder="Email, or empty to skip"
              value={targets[index] ?? ""} onChange={(e) => aim(targets.map((old, i) => (i === index ? e.target.value : old)))}
              onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }} />
            {!!targets[index]?.trim() && !known.has(targets[index].trim().toLowerCase()) && <small>A new account will be created.</small>}
            {person.notes.length > 0 && <details>
              <summary>{person.notes.length + person.more} things to know</summary>
              {person.notes.map((note, i) => <small key={i}>{note}</small>)}
              {person.more > 0 && <small>And {person.more} more.</small>}
            </details>}
          </div>
        ))}
        <button type="button" className="primary" disabled={busy || !targets.some((value) => value.trim())}
          onClick={() => step({ action: "start", id: job.id, targets })}>Import</button>
        <button type="button" disabled={busy} onClick={() => step({ action: "cancel" })}>Cancel</button>
      </>}

      {job.phase === "running" && <>
        <b>Importing {job.current}</b>
        <progress aria-label="Import" max={Math.max(1, job.total)} value={job.done} />
        <small>{job.done.toLocaleString()} of {job.total.toLocaleString()} files. You can close this page. It keeps going on the server.</small>
      </>}

      {(job.phase === "done" || job.phase === "failed") && <>
        <b>{job.phase === "done" ? "Import finished" : "Import stopped"}</b>
        {job.error && <small role="alert">{job.error}</small>}
        {job.results.map((result, index) => (
          <div key={index} className="userRow">
            {!mine && <b>{result.name || result.email}</b>}
            {!mine && <small>{result.email}</small>}
            {result.lines.map((line, i) => <small key={i}>{line}</small>)}
            {result.link && <div className="userLink">
              <small>Send them this link to choose a password. It works once, for 7 days.</small>
              <div>
                <input readOnly aria-label={"Password link for " + result.email} value={result.link} onFocus={(e) => e.target.select()} />
                <button type="button" onClick={async () => {
                  try { await navigator.clipboard.writeText(result.link!); say("Link copied."); }
                  catch { say("Clipboard unavailable. Select the link to copy it."); }
                }}><Copy /> Copy</button>
              </div>
            </div>}
          </div>
        ))}
        <button type="button" disabled={busy} onClick={() => {
          if (job.results.some((result) => result.link) && !confirm("The password links are not shown again. Done with them?")) return;
          void step({ action: "cancel" });
        }}>Close</button>
      </>}
      {message && <small role="status">{message}</small>}
    </div>
  );
}
