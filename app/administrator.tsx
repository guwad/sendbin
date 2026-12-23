import { NAME } from "./brand";
import { useEffect, useState } from "react";
import { ArrowClockwise, DownloadSimple } from "@phosphor-icons/react";
import { Activity } from "./activity";
import { Backups } from "./backups";
import { Branding } from "./branding";
import type { Theme } from "./theme";
import { Import } from "./import";
import { Reports } from "./reports";
import { StoragePanel } from "./storage-panel";
import { Users } from "./users";
type Data = {
  version: string;
  demo: boolean;
  owner: boolean;
  domains: string[];
  rules: { limit: number; blocked: string[]; chunk: number; storage: number; files: number; reports: boolean };
  reports: number;
  files: number;
  folders: number;
  trash: number;
  empty: number;
  links: number;
  bytes: number;
  saved: number;
  trashOnly: number;
  disk: { total: number; free: number } | null;
};
function size(n: number) {
  const i = Math.min(4, Math.floor(Math.log2(Math.max(n, 1)) / 10));
  return (
    Number((n / 1024 ** i).toFixed(1)) +
    " " +
    ["B", "KiB", "MiB", "GiB", "TiB"][i]
  );
}
export function Administrator({ repaint }: { repaint: (theme: Theme) => void }) {
  const [report, reportCheck] = useState<{
    checked: number;
    count: number;
    issues: { name: string; reason: string }[];
  }>();
  const [failed, setFailed] = useState(false);
  async function check() {
    wait(true);
    setFailed(false);
    reportCheck(undefined);
    try {
      const res = await fetch("/api/admin?check", { cache: "no-store" });
      if (!res.ok) throw Error();
      reportCheck(await res.json());
    } catch {
      setFailed(true);
    } finally {
      wait(false);
    }
  }
  const [tab, select] = useState("Overview");
  const [data, set] = useState<Data>(),
    [status, say] = useState(""),
    [busy, wait] = useState(false);
  async function load() {
    wait(true);
    say("");
    try {
      const r = await fetch("/api/admin", { cache: "no-store" });
      if (!r.ok) throw Error();
      set(await r.json());
    } catch {
      say("Could not read storage information.");
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    void load();
  }, []);
  if (!data)
    return (
      <section className="adminPanel">{status || "Reading storage…"}</section>
    );
  const d = data.disk;
  return (
    <section className="adminPanel">
      <nav className="settingsTabs" aria-label="Administrator sections">
        {["Overview", "Users", "Branding", "Import", "Upload rules", "Storage", ...(data.owner ? ["Backups"] : []), "Activity",
          ...(data.reports || data.rules.reports ? ["Reports"] : [])].map((name) => (
          <button
            key={name}
            type="button"
            aria-pressed={name === tab}
            onClick={() => select(name)}
          >
            {name}{name === "Reports" && data.reports > 0 && " " + data.reports}
          </button>
        ))}
      </nav>
      {tab === "Import" && <Import demo={data.demo} scope="everyone" />}
      {tab === "Branding" && <Branding demo={data.demo} repaint={repaint} />}
      {tab === "Users" && <Users demo={data.demo} />}
      {tab === "Activity" && <div className="adminContent"><Activity demo={data.demo} scope="everyone" /></div>}
      {tab === "Reports" && <Reports changed={(reports) => set((old) => old && { ...old, reports })} />}
      {tab === "Backups" && (data.demo ? <div className="adminContent"><small>Sign in to set up backups.</small></div> : <Backups />)}
      <div className="adminContent" hidden={tab !== "Storage"}>
        {tab === "Storage" && data.owner && !data.demo && <><StoragePanel /><hr /></>}
        <b>Storage integrity</b>
        <small>
          Check stored files for missing data, unexpected sizes and partial
          uploads idle for over 24 hours. Sample files are skipped. No files are
          changed.
        </small>
        <button disabled={busy} onClick={check}>
          {busy ? "Checking…" : "Check storage"}
        </button>
        <div aria-live="polite">
          {failed
            ? "Could not complete the check."
            : report && (
                <>
                  {report.checked} files checked · {report.count} issues
                  {report.count > 100 ? " (first 100 shown)" : ""}
                  {report.issues.map((item, i) => (
                    <p key={i} style={{ overflowWrap: "anywhere" }}>
                      {item.name} · {item.reason}
                    </p>
                  ))}
                </>
              )}
        </div>
      </div>
      <div className="adminContent" hidden={tab !== "Overview"}>
        <div className="prefRow">
          <b>Storage</b>
          <button
            type="button"
            title="Refresh usage"
            disabled={busy}
            onClick={load}
          >
            <ArrowClockwise />
            Refresh
          </button>
        </div>
        {d && d.total > 0 && (
          <div>
            <progress value={d.total - d.free} max={d.total} />
            <small>
              Host drive · {size(d.free)} free of {size(d.total)}
            </small>
          </div>
        )}
        <dl>
          {Object.entries({
            "Library size": size(data.bytes),
            "Space saved by deduplication": size(data.saved),
            "Unique file data": size(data.bytes - data.saved),
            "Data only in Trash": size(data.trashOnly),
            Files: data.files,
            Folders: data.folders,
            "Files in Trash": data.trash,
            "Zero-byte files": data.empty,
            "Files with share links": data.links,
          }).map(([key, v]) => (
            <div key={key}>
              <dt>{key}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
        <small>
          Counts include Trash{data.demo ? " and demo samples" : ""}.
        </small>
        <a href="/api/admin?export" download>
          <DownloadSimple />
          Export file inventory
        </a>
        <small>
          JSON with names, sizes, folders and available checksums. Excludes file
          contents and link tokens.
        </small>
        <b>About this install</b>
        <dl>
          <div>
            <dt>{NAME}</dt>
            <dd>v{data.version}</dd>
          </div>
          <div>
            <dt>Access</dt>
            <dd>{data.demo ? "Local preview" : "Invited accounts only"}</dd>
          </div>
          <div>
            <dt>Link domains</dt>
            <dd>{data.domains.join(", ")}</dd>
          </div>
        </dl>
      </div>
      <div className="adminContent" hidden={tab !== "Upload rules"}>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const fields = new FormData(e.currentTarget);
            const blocked = String(fields.get("extensions"))
              .toLowerCase()
              .split(",")
              .map((v) => v.trim().replace(/^\./, ""))
              .filter(Boolean);
            wait(true);
            say("");
            try {
              const r = await fetch("/api/admin", {
                method: "PUT",
                headers: {
                  "content-type": "application/json",
                  "x-host-ui": "1",
                },
                body: JSON.stringify({
                  limit: Number(fields.get("limit")),
                  blocked,
                  chunk: Number(fields.get("chunk")),
                  storage: Math.round(Number(fields.get("storage")) * 1024),
                  files: Number(fields.get("files")),
                  reports: fields.get("reports") === "on",
                }),
              });
              if (r.ok) {
                const reports = fields.get("reports") === "on";
                set((old) => old && { ...old, rules: { ...old.rules, reports } });
              }
              if (r.ok)
                window.dispatchEvent(
                  new CustomEvent("chunk-setting", { detail: Number(fields.get("chunk")) }),
                );
              say(
                r.ok
                  ? "Rules saved."
                  : r.status === 400
                    ? "Check the size and extension list."
                    : "Could not save rules.",
              );
            } catch {
              say("Could not save rules.");
            } finally {
              wait(false);
            }
          }}
        >
          <label>
            Maximum file size (MiB)
            <input
              type="number"
              min="1"
              max="100000000"
              name="limit"
              defaultValue={data.rules.limit || ""}
              placeholder="Unlimited"
            />
          </label>
          <label>
            Blocked extensions
            <input
              name="extensions"
              defaultValue={data.rules.blocked.join(", ")}
              placeholder="exe, bat, cmd"
            />
          </label>
          <small>
            Leave blank for no restrictions. Applies to new uploads only.
          </small>
          <label>
            Storage per member (GB)
            <input type="number" min="0" max="900000" step="any" name="storage"
              defaultValue={data.rules.storage ? data.rules.storage / 1024 : ""} placeholder="Unlimited" />
          </label>
          <label>
            Files per member
            <input type="number" min="0" max="1000000000" name="files"
              defaultValue={data.rules.files || ""} placeholder="Unlimited" />
          </label>
          <small>
            Defaults for every member. Set a different limit for one person under Users.
            Administrators have no limit unless you give them one. Trash counts until it is emptied.
          </small>
          <label className="prefRow">
            Dashboard upload chunks
            <select name="chunk" defaultValue={data.rules.chunk}>
              <option value="5">5 MB</option>
              <option value="25">25 MB (recommended)</option>
              <option value="50">50 MB</option>
              <option value="90">90 MB</option>
              <option value="0">Off</option>
            </select>
          </label>
          <small>
            Chunks let large files through proxies that cap request size, such
            as Cloudflare (100 MB on Free and Pro), and allow pause and resume.
            Larger chunks can be faster, but more is resent if the connection
            drops. ShareX sends whole files and is not affected.
          </small>
          <label className="checkRow">
            <input type="checkbox" name="reports" defaultChecked={data.rules.reports} />
            Let visitors report shared files
          </label>
          <small>
            Adds a small Report link below every shared page. Administrators find the reports here in a tab of their own.
          </small>
          <button className="primary" disabled={busy}>
            Save rules
          </button>
        </form>
      </div>
      {status &&
        (tab === "Upload rules" || status.startsWith("Could not read")) && (
          <small role="status">{status}</small>
        )}
    </section>
  );
}
