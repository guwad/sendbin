import { useEffect, useState } from "react";
import { deviceName } from "./device-name";

type Row = {
  id: number; at: string; userName: string; actorName: string | null; kind: string;
  subject: string | null; count: number; mine: boolean; ip: string | null; agent: string | null;
};

const files = (verb: string) => ({ subject, count }: Row) =>
  verb + " " + (subject ?? "a file") + (count > 1 ? " and " + (count - 1).toLocaleString() + " more" : "");
const times = (text: string) => ({ count }: Row) => text + (count > 1 ? " (" + count.toLocaleString() + " times)" : "");
const wording: Record<string, (row: Row) => string> = {
  signin: () => "Signed in",
  "signin-failed": times("Failed sign-in"),
  password: () => "Changed the password",
  "passkey-add": times("Added a passkey"),
  "passkey-remove": times("Removed a passkey"),
  "2fa-on": () => "Turned on two-factor authentication",
  "2fa-off": () => "Turned off two-factor authentication",
  "key-add": times("Made an upload key"),
  "key-remove": times("Revoked an upload key"),
  joined: () => "Joined",
  asked: () => "Asked for an account",
  approve: () => "Account approved",
  signup: ({ subject }) => "Changed who can join (" + subject + ")",
  upload: files("Uploaded"),
  trash: files("Moved to Trash:"),
  restore: files("Restored"),
  delete: files("Deleted for good:"),
  share: files("Shared"),
  unshare: files("Stopped sharing"),
  import: ({ subject, count }) => (subject ? "Imported everybody's files" : "Imported files") + " (" + count.toLocaleString() + ")",
  export: times("Downloaded an export"),
  "link-add": ({ subject, count }) => (count > 1 ? "Made " + count + " short links" : "Made the short link " + subject),
  "link-remove": ({ subject, count }) => (count > 1 ? "Removed " + count + " short links" : "Removed the short link " + subject),
  brand: ({ subject }) => "Changed the branding (" + subject + ")",
  invite: ({ subject, count }) => (count > 1 ? "Made " + count + " invite links" : "Made an invite link (" + subject + ")"),
  role: ({ subject }) => (subject === "Administrator" ? "Made an administrator" : "Made a member"),
  disable: () => "Account disabled",
  enable: () => "Account enabled",
  reset: times("Password reset link made"),
  limits: () => "Limits changed",
  "2fa-reset": () => "Two-factor authentication turned off by an administrator",
  "account-delete": ({ subject }) => "Deleted the account " + subject,
  "file-delete": files("Deleted for good:"),
  "file-unshare": files("Link removed from"),
  rules: () => "Changed the upload rules",
  storage: () => "Changed where files are kept",
  backups: () => "Changed the backup settings",
};

/** What happened to somebody's own account, or on the whole install for administrators. */
export function Activity({ demo, scope }: { demo: boolean; scope: "mine" | "everyone" }) {
  const [rows, set] = useState<Row[]>();
  const [group, choose] = useState("");
  const [more, expect] = useState(false);
  const [message, say] = useState("");
  async function load(before?: number) {
    say("");
    try {
      const query = new URLSearchParams({ scope, group, ...(before ? { before: String(before) } : {}) });
      const r = await fetch("/api/activity?" + query, { cache: "no-store" });
      if (!r.ok) throw Error();
      return (await r.json()) as Row[];
    } catch {
      say("Could not load the activity.");
      return [];
    }
  }
  useEffect(() => {
    if (demo) return;
    let active = true;
    void load().then((found) => { if (active) { set(found); expect(found.length === 50); } });
    return () => { active = false; };
  }, [demo, group]);
  if (demo) return <small>Sign in to see activity.</small>;
  const days = new Map<string, Row[]>();
  for (const row of rows ?? []) {
    const day = new Date(row.at).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
    days.set(day, [...(days.get(day) ?? []), row]);
  }
  return (
    <div className="activity">
      <label className="prefRow"><b>Activity</b>
        <select aria-label="Show" value={group} onChange={(e) => choose(e.target.value)}>
          <option value="">Everything</option>
          <option value="security">Sign-ins and security</option>
          <option value="files">Files and links</option>
          <option value="admin">Administration</option>
        </select>
      </label>
      <small>{scope === "mine" ? "Everything that happened on your account in the last 90 days." : "Everything that happened here in the last 90 days."}</small>
      {!rows && !message && <small>Loading…</small>}
      {rows?.length === 0 && !message && <small>Nothing yet.</small>}
      {[...days].map(([day, list]) => (
        <div key={day}>
          <h5>{day}</h5>
          {list.map((row) => {
            const who = scope === "everyone" ? (row.actorName ?? row.userName) : row.actorName && row.mine ? row.actorName : "";
            const about = row.actorName && !(scope === "mine" && row.mine) ? row.userName : "";
            const device = row.agent && /^(signin|passkey|password|2fa|joined)/.test(row.kind) ? deviceName(row.agent) : "";
            const details = [who && (scope === "mine" ? "By " + who : who), about && "About " + about, device, row.ip].filter(Boolean).join(" · ");
            return (
              <div key={row.id} className={"activityRow" + (row.kind === "signin-failed" ? " warn" : "")}>
                <span>{(wording[row.kind] ?? (() => row.kind))(row)}{details && <small>{details}</small>}</span>
                <time dateTime={row.at}>{new Date(row.at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}</time>
              </div>
            );
          })}
        </div>
      ))}
      {more && <button type="button" onClick={async () => {
        const found = await load(rows!.at(-1)!.id);
        set([...rows!, ...found]);
        expect(found.length === 50);
      }}>Show older</button>}
      {message && <small role="alert">{message}</small>}
    </div>
  );
}
