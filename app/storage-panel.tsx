import { NAME } from "./brand";
import { useEffect, useState } from "react";
import { BucketForm, useBucket, type BucketFields } from "./bucket-form";
import { fmt } from "./transfers";

type Totals = { files: number; bytes: number };
type State = { target: "bucket" | "disk"; bucket: Partial<BucketFields> | null; moved: Totals; total: Totals; busy: boolean; error: string };

/** Asks the storage service. Used by both owner-only panels. */
export async function ask<T>(path: string, body?: object): Promise<T> {
  const r = await fetch(path, {
    method: body ? "POST" : "GET",
    headers: { "x-host-ui": "1", "content-type": "application/json" },
    body: body && JSON.stringify(body),
    cache: "no-store",
  });
  const data = await r.json().catch(() => null);
  if (!r.ok) throw Error(data?.message || "Could not reach the server.");
  return data;
}

export function StoragePanel() {
  const [state, set] = useState<State>();
  const [message, say] = useState("");
  useEffect(() => { ask<State>("/api/storage").then(set, (e) => say(e.message)); }, []);
  const settled = !state || (state.target === "bucket" ? state.moved.files >= state.total.files : !state.moved.files);
  useEffect(() => {
    if (settled) return;
    const timer = setInterval(() => void ask<State>("/api/storage").then(set, () => {}), 2000);
    return () => clearInterval(timer);
  }, [settled]);
  if (!state) return <small>{message || "Loading…"}</small>;
  return <Location key={state.bucket?.endpoint + "/" + state.bucket?.bucket} state={state} set={set} settled={settled} />;
}

function Location({ state, set, settled }: { state: State; set: (state: State) => void; settled: boolean }) {
  const bucket = useBucket(state.bucket);
  const [open, show] = useState(false);
  const [busy, wait] = useState(false);
  const [message, say] = useState("");
  const remote = state.target === "bucket";
  async function act(body: object, done = "") {
    wait(true);
    say("");
    try {
      set(await ask<State>("/api/storage", body));
      show(false);
      say(done);
    } catch (e) { say((e as Error).message); }
    finally { wait(false); }
  }
  const { moved, total } = state;
  const done = remote ? moved.files : Math.max(0, total.files - moved.files);
  return <>
    <b>Where files are kept</b>
    <small>{remote
      ? <>In the bucket <b>{state.bucket?.bucket}</b>. New uploads land on this server first and move there right after.</>
      : "On this server's disk. You can use an S3 bucket instead, for example when this server has little space."}</small>
    {!settled && <div>
      <progress aria-label="Moving files" max={Math.max(1, total.files)} value={done} />
      <small>{done.toLocaleString()} of {total.files.toLocaleString()} files moved {remote ? "to the bucket" : "back to this server"}. Everything keeps working in the meantime.</small>
    </div>}
    {settled && remote && <small>{moved.files.toLocaleString()} files · {fmt(moved.bytes)} in the bucket</small>}
    {state.error && <small role="alert">{state.error} {NAME} keeps trying.</small>}
    {open ? <>
      <BucketForm state={bucket} disabled={busy} />
      <small>Keep the bucket private. Visitors still open files through {NAME}, so your links and rules stay the same.</small>
      <div className="prefRow">
        <button type="button" disabled={busy} onClick={() => { show(false); say(""); }}>Cancel</button>
        <button type="button" className="primary" disabled={busy} onClick={() => act({ action: "connect", bucket: bucket.value }, "Connected.")}>
          {busy ? "Testing…" : remote ? "Save" : "Test and start moving"}</button>
      </div>
    </> : <div className="prefRow">
      <button type="button" disabled={busy} onClick={() => { show(true); say(""); }}>{remote ? "Change keys" : "Use an S3 bucket"}</button>
      {remote && <button type="button" disabled={busy} onClick={() => {
        if (confirm("Move every file back to this server and stop using the bucket?")) void act({ action: "disk" });
      }}>Move back to this server</button>}
      {!remote && settled && state.bucket && <button type="button" disabled={busy}
        onClick={() => act({ action: "forget" }, "Bucket details removed.")}>Remove bucket details</button>}
    </div>}
    {message && <small role="status">{message}</small>}
  </>;
}
