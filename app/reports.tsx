import { useEffect, useState } from "react";
import { fmt } from "./transfers";

type Report = {
  id: string; reason: string; message: string | null; at: string; owner: string; ownerId: string;
  item: string; name: string; size: number; share: string | null; locked: boolean;
};
const reasons: Record<string, string> = {
  malware: "Malware or a scam", illegal: "Illegal content", copyright: "Copyright",
  personal: "Private information about someone", other: "Something else",
};

/** What visitors reported, one entry for each file. */
export function Reports({ changed }: { changed: (left: number) => void }) {
  const [rows, set] = useState<Report[]>();
  const [busy, wait] = useState(false);
  const [message, say] = useState("");
  async function load() {
    const r = await fetch("/api/reports", { cache: "no-store" });
    if (!r.ok) throw Error();
    const found = await r.json();
    set(found);
    changed(found.length);
  }
  useEffect(() => { load().catch(() => say("Could not load the reports.")); }, []);
  async function act(report: Report, action: "dismiss" | "link" | "delete") {
    wait(true);
    say("");
    try {
      const r = await fetch("/api/reports", {
        method: "POST",
        headers: { "content-type": "application/json", "x-host-ui": "1" },
        body: JSON.stringify({ owner: report.ownerId, item: report.item, action }),
      });
      if (!r.ok) throw Error();
      await load();
    } catch { say("That could not be done."); }
    finally { wait(false); }
  }
  const groups = new Map<string, Report[]>();
  for (const row of rows ?? []) groups.set(row.ownerId + row.item, [...(groups.get(row.ownerId + row.item) ?? []), row]);
  return (
    <div className="adminContent usersPanel">
      <b>Reported files</b>
      {!rows && !message && <small>Loading…</small>}
      {rows?.length === 0 && <small>No open reports.</small>}
      {[...groups].map(([key, list]) => {
        const [first] = list;
        return (
          <div key={key} className="userRow">
            <div><b>{first.name}</b><small>{list.length === 1 ? "1 report" : list.length + " reports"}</small></div>
            <small>{fmt(first.size)} · Shared by {first.owner}</small>
            {list.map((row) => (
              <small key={row.id}>
                {new Date(row.at).toLocaleDateString()} · {reasons[row.reason] ?? row.reason}{row.message && ": " + row.message}
              </small>
            ))}
            <div className="userActions">
              {first.share && <button type="button" onClick={() => window.open("/s/" + first.share, "_blank", "noopener,noreferrer")}>Open link</button>}
              <button type="button" disabled={busy} onClick={() => act(first, "dismiss")}>Dismiss</button>
              {!first.locked && first.share && <button type="button" disabled={busy} onClick={() => {
                if (confirm("Stop sharing " + first.name + "? " + first.owner + " keeps the file.")) void act(first, "link");
              }}>Remove link</button>}
              {!first.locked && <button type="button" className="danger" disabled={busy} onClick={() => {
                if (confirm("Permanently delete " + first.name + " from " + first.owner + "? This cannot be undone.")) void act(first, "delete");
              }}>Delete file</button>}
            </div>
            {first.locked && <small>Only the owner can change their own files.</small>}
          </div>
        );
      })}
      {message && <small role="alert">{message}</small>}
    </div>
  );
}
