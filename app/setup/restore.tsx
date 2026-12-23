import { NAME } from "../brand"
import { ArrowRight, Key, WarningCircle } from "@phosphor-icons/react"
import { useEffect, useState } from "react"
import { BucketForm, useBucket } from "../bucket-form"

type Progress = { phase: "running" | "done" | "failed"; error?: string; done: number; total: number }

/** Fills a new install from a backup instead of creating an owner. */
export function Restore({ back }: { back: () => void }) {
  const bucket = useBucket()
  const [kind, choose] = useState<"bucket" | "folder">("bucket")
  const [code, setCode] = useState("")
  const [key, setKey] = useState("")
  const [backups, found] = useState<{ stamp: string; at: number }[]>()
  const [stamp, pick] = useState("")
  const [job, begin] = useState("")
  const [progress, show] = useState<Progress>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  async function send(body: object) {
    setBusy(true)
    setError("")
    try {
      const r = await fetch("/api/restore", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-host-ui": "1" },
        body: JSON.stringify({ code, key, kind, bucket: bucket.value, ...body }),
      })
      if (r.status === 410) return void location.assign("/login")
      const data = await r.json().catch(() => null)
      if (r.ok) return data
      setError(data?.message || "Something went wrong. Try again.")
    } catch {
      setError("Could not reach the server.")
    } finally {
      setBusy(false)
    }
  }

  const over = progress?.phase === "done" || progress?.phase === "failed"
  useEffect(() => {
    if (!job || over) return
    const timer = setInterval(async () => {
      const r = await fetch("/api/restore?id=" + job, { cache: "no-store" }).catch(() => null)
      if (r?.ok) show(await r.json())
    }, 1000)
    return () => clearInterval(timer)
  }, [job, over])
  useEffect(() => {
    if (progress?.phase !== "done") return
    // Host starts again with the restored accounts, which takes a few seconds.
    const timer = setInterval(async () => {
      const r = await fetch("/login", { cache: "no-store" }).catch(() => null)
      if (r?.ok && !r.redirected) location.assign("/login")
    }, 3000)
    return () => clearInterval(timer)
  }, [progress?.phase])

  if (job && progress?.phase !== "failed") return (
    <div className="auth-form">
      <progress aria-label="Restore" max={Math.max(1, progress?.total ?? 1)} value={progress?.done ?? 0} />
      <small role="status">{progress?.phase === "done"
        ? `Restored. ${NAME} is starting again. You can sign in with your old account in a moment.`
        : progress?.total ? `${progress.done.toLocaleString()} of ${progress.total.toLocaleString()} files restored. Keep this page open.` : "Reading the backup…"}</small>
    </div>
  )
  const problem = error || progress?.error
  return (
    <div className="auth-form">
      {([["code", "Setup code", code, setCode, "XXXXX-XXXXX"], ["key", "Recovery key", key, setKey, "XXXX-XXXX-XXXX-XXXX-…"]] as const).map(([id, label, value, change, hint]) => (
        <div className="auth-field" key={id}>
          <label htmlFor={"restore-" + id} className="auth-field-label">{label}</label>
          <div className="auth-input-wrap">
            <Key className="auth-input-icon" />
            <input id={"restore-" + id} value={value} placeholder={hint} autoComplete="off" spellCheck={false} disabled={busy}
              onChange={(e) => { change(e.target.value); found(undefined) }} />
          </div>
        </div>
      ))}
      <div className="bucketForm">
        <label>The backup is in
          <select value={kind} disabled={busy} onChange={(e) => { choose(e.target.value as typeof kind); found(undefined) }}>
            <option value="bucket">An S3 bucket</option>
            <option value="folder">The backup folder on this server</option>
          </select>
        </label>
      </div>
      {kind === "bucket" ? <BucketForm state={bucket} disabled={busy} />
        : <small>Put the <code>host-backup-…</code> folder in <code>data/backup</code>, or in the folder set as <code>HOST_BACKUP_FOLDER</code>.</small>}
      {backups && <div className="bucketForm">
        <label>Backup
          <select value={stamp} disabled={busy} onChange={(e) => pick(e.target.value)}>
            {backups.map((row) => <option key={row.stamp} value={row.stamp}>{new Date(row.at).toLocaleString()}</option>)}
          </select>
        </label>
      </div>}
      {problem && <div role="alert" className="auth-error"><WarningCircle size={15} weight="fill" /><span>{problem}</span></div>}
      <button type="button" className="auth-submit" disabled={busy || !code || !key} onClick={async () => {
        if (!backups) {
          const data = await send({ action: "find" })
          if (data) { found(data.backups); pick(data.backups[0].stamp) }
          return
        }
        const data = await send({ action: "start", stamp })
        if (data) { show(undefined); begin(data.id) }
      }}>
        {busy ? "Checking…" : backups ? "Restore this backup" : "Find backups"}
        {!busy && <ArrowRight size={15} weight="bold" />}
      </button>
      <button type="button" className="auth-link" disabled={busy} onClick={back}>Set up a new library instead</button>
    </div>
  )
}
