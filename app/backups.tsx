import { NAME, SLUG } from "./brand";
import { useEffect, useState } from "react";
import { BucketForm, useBucket, type BucketFields } from "./bucket-form";
import { ask } from "./storage-panel";
import { fmt } from "./transfers";

type State = {
  ready: boolean;
  folder: boolean;
  kind?: "folder" | "bucket";
  bucket?: Partial<BucketFields> | null;
  every?: number;
  keep?: number;
  last?: { at: number; files: number; bytes: number; added: number; missing: number };
  error?: string;
  times?: number[];
  running?: { done: number; total: number } | null;
  key?: string;
};

export function Backups() {
  const [state, set] = useState<State>();
  const [message, say] = useState("");
  const [key, reveal] = useState("");
  useEffect(() => { ask<State>("/api/backups").then(set, (e) => say(e.message)); }, []);
  useEffect(() => {
    if (!state?.running) return;
    const timer = setInterval(() => void ask<State>("/api/backups").then(set, () => {}), 1500);
    return () => clearInterval(timer);
  }, [!!state?.running]);
  if (!state) return <div className="adminContent"><small>{message || "Loading…"}</small></div>;
  return (
    <div className="adminContent">
      {key ? <RecoveryKey value={key} close={() => reveal("")} /> :
        <Plan key={String(state.ready)} state={state} set={(next) => { set(next); if (next.key) reveal(next.key); }} />}
    </div>
  );
}

function RecoveryKey({ value, close }: { value: string; close: () => void }) {
  const [saved, confirmSaved] = useState(false);
  const [message, say] = useState("");
  return <>
    <b>Save your recovery key</b>
    <small>Backups are encrypted before they leave this server. Without this key nobody can open them, including you. Keep it in a password manager or on paper, not only on this server.</small>
    <code className="recoveryKey">{value}</code>
    <div className="prefRow">
      <button type="button" onClick={async () => {
        try { await navigator.clipboard.writeText(value); say("Copied."); }
        catch { say("Clipboard unavailable. Select the key to copy it."); }
      }}>Copy</button>
      <button type="button" onClick={() => {
        const link = document.createElement("a");
        link.href = URL.createObjectURL(new Blob([`${NAME} recovery key for ` + location.host + "\n\n" + value + "\n"], { type: "text/plain" }));
        link.download = SLUG + "-recovery-key.txt";
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      }}>Download</button>
    </div>
    <label><input type="checkbox" checked={saved} onChange={(e) => confirmSaved(e.target.checked)} /> I saved my recovery key</label>
    <button type="button" className="primary" disabled={!saved} onClick={close}>Continue</button>
    {message && <small role="status">{message}</small>}
  </>;
}

function Plan({ state, set }: { state: State; set: (state: State) => void }) {
  const bucket = useBucket(state.kind === "bucket" ? state.bucket : null);
  const [kind, choose] = useState<"folder" | "bucket">(state.kind ?? "bucket");
  const [every, repeat] = useState(state.every ?? 1);
  const [keep, limit] = useState(state.keep ?? 7);
  const [editing, edit] = useState(false);
  const [busy, wait] = useState(false);
  const [message, say] = useState("");
  const open = editing || !state.ready;
  async function act(body: object) {
    wait(true);
    say("");
    try { set(await ask<State>("/api/backups", body)); edit(false); }
    catch (e) { say((e as Error).message); }
    finally { wait(false); }
  }
  const { last, running } = state;
  return <>
    <b>Automatic backups</b>
    <small>{open
      ? `Copies every account, file and setting to another place, encrypted. If this server is ever lost, a new ${NAME} can be filled from it.`
      : <>Saved to {state.kind === "folder" ? "the backup folder" : <>the bucket <b>{state.bucket?.bucket}</b></>}{state.every === 1 ? ", every day" : state.every === 7 ? ", every week" : ", only when you start one"}. The last {state.keep} are kept.</>}</small>
    {open ? <>
      <label className="prefRow">Save to
        <select value={kind} disabled={busy} onChange={(e) => choose(e.target.value as typeof kind)}>
          <option value="bucket">An S3 bucket</option>
          <option value="folder" disabled={!state.folder}>A folder on the server</option>
        </select>
      </label>
      {kind === "bucket" ? <BucketForm state={bucket} disabled={busy} /> :
        <small>Uses the folder set as <code>HOST_BACKUP_FOLDER</code> in {NAME}&apos;s .env file. Pick one on another disk or a network drive, so a broken disk does not take the backups with it.</small>}
      <label className="prefRow">How often
        <select value={every} disabled={busy} onChange={(e) => repeat(Number(e.target.value))}>
          <option value={1}>Every day</option>
          <option value={7}>Every week</option>
          <option value={0}>Only when I start one</option>
        </select>
      </label>
      <label className="prefRow">Keep
        <select value={keep} disabled={busy} onChange={(e) => limit(Number(e.target.value))}>
          {[3, 7, 14, 30].map((n) => <option key={n} value={n}>The last {n}</option>)}
        </select>
      </label>
      <small>Files are only sent once, so later backups are quick and take little extra space.</small>
      <div className="prefRow">
        {state.ready && <button type="button" disabled={busy} onClick={() => { edit(false); say(""); }}>Cancel</button>}
        <button type="button" className="primary" disabled={busy} onClick={() => act({ action: "save", kind, bucket: bucket.value, every, keep })}>
          {busy ? "Testing…" : state.ready ? "Save" : "Test and continue"}</button>
      </div>
    </> : <>
      {running ? <div>
        <progress aria-label="Backup" max={Math.max(1, running.total)} value={running.done} />
        <small>{running.done.toLocaleString()} of {running.total.toLocaleString()} files checked. You can close this page.</small>
      </div> : last ? <small>
        Last backup {new Date(last.at).toLocaleString()} · {last.files.toLocaleString()} files · {fmt(last.bytes)}
        {last.missing > 0 && <> · {last.missing} files could not be read. Run the check under Storage.</>}
      </small> : <small>No backup yet.</small>}
      {state.error && !running && <small role="alert">The last try did not work. {state.error}</small>}
      <button type="button" className="primary" disabled={busy || !!running} onClick={() => act({ action: "run" })}>{running ? "Backing up…" : "Back up now"}</button>
      <div className="prefRow">
        <button type="button" disabled={busy} onClick={() => edit(true)}>Change</button>
        <button type="button" disabled={busy} onClick={() => act({ action: "key" })}>Show recovery key</button>
      </div>
      {!!state.times?.length && <details>
        <summary>{state.times.length} saved {state.times.length === 1 ? "backup" : "backups"}</summary>
        {state.times.map((time) => <small key={time} style={{ display: "block" }}>{new Date(time).toLocaleString()}</small>)}
      </details>}
      <small>To restore, install {NAME} on a new server and choose &quot;Restore a backup&quot; on its setup page.</small>
    </>}
    {message && <small role="status">{message}</small>}
  </>;
}
