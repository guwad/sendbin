import { useEffect, useState } from "react";
import { ArrowClockwise, Copy, LinkSimple } from "@phosphor-icons/react";
import { fmt } from "./transfers";

type Person = {
  id: string; name: string; email: string; admin: boolean; disabled: boolean; pending: boolean;
  twoFactor: boolean; owner: boolean; self: boolean; createdAt: string; files: number; bytes: number;
  storageLimit: number | null; fileLimit: number | null; limits: { bytes: number; files: number };
};
type Invite = { id: string; role: string; expiresAt: string };

export function Users({ demo }: { demo: boolean }) {
  const [data, set] = useState<{ users: Person[]; invites: Invite[]; signup: string; unlimited: boolean }>();
  const [busy, wait] = useState(false);
  const [message, say] = useState("");
  const [link, share] = useState<{ url: string; label: string }>();
  const [role, setRole] = useState("user");
  const [days, setDays] = useState(7);
  const [browsing, browse] = useState<string>();
  const [limiting, limit] = useState<{ id: string; storage: string; files: string }>();

  async function load() {
    const r = await fetch("/api/users", { cache: "no-store" });
    if (!r.ok) throw Error();
    set(await r.json());
  }
  useEffect(() => {
    if (!demo) load().catch(() => say("Could not load users."));
  }, [demo]);

  async function send(body: object | null, remove?: string, file?: string) {
    wait(true);
    say("");
    try {
      const r = await fetch("/api/users" + (remove ? "?id=" + encodeURIComponent(remove) + (file ? "&file=" + encodeURIComponent(file) : "") : ""), {
        method: remove ? "DELETE" : "POST",
        headers: { "x-host-ui": "1", "content-type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (!r.ok) throw Error();
      const result = r.status === 200 ? await r.json() : {};
      await load();
      return result as { url?: string };
    } catch {
      say("That change could not be made.");
    } finally {
      wait(false);
    }
  }
  async function makeLink(body: object, label: string) {
    share(undefined);
    const result = await send(body);
    if (result?.url) share({ url: result.url, label });
  }

  if (demo)
    return <div className="adminContent"><small>Sign in to manage users.</small></div>;
  return (
    <div className="adminContent usersPanel">
      {data && <>
        <label className="prefRow"><b>Who can join</b>
          <select value={data.signup} disabled={busy} onChange={(e) => {
            const value = e.target.value;
            if (value !== "open" || confirm("Let anybody who can open this site make an account and upload files?"))
              void send({ action: "signup", value });
          }}>
            <option value="invite">Only people you invite</option>
            <option value="ask">Anybody, after you approve them</option>
            <option value="open">Anybody who can open this site</option>
          </select>
        </label>
        {data.signup !== "invite" && <small>
          The sign-in page now has a link to create an account.
          {data.unlimited && " Members have no storage limit yet. You can set one under Upload rules."}
        </small>}
        {data.users.some((person) => person.pending) && <b>Waiting for approval</b>}
        {data.users.filter((person) => person.pending).map((person) => (
          <div key={person.id} className="userRow">
            <div><b>{person.name}</b><small>{new Date(person.createdAt).toLocaleDateString()}</small></div>
            <small>{person.email}</small>
            <div className="userActions">
              <button type="button" disabled={busy} onClick={() => send({ action: "approve", id: person.id })}>Approve</button>
              <button type="button" className="danger" disabled={busy} onClick={() => {
                if (confirm("Decline " + person.name + "? The request is deleted.")) void send(null, person.id);
              }}>Decline</button>
            </div>
          </div>
        ))}
        <hr />
      </>}
      <div className="prefRow">
        <b>Invite someone</b>
        <button type="button" title="Refresh users" disabled={busy}
          onClick={() => load().catch(() => say("Could not load users."))}>
          <ArrowClockwise /> Refresh
        </button>
      </div>
      <label className="prefRow">
        Access
        <select value={role} onChange={(e) => setRole(e.target.value)}>
          <option value="user">Member</option>
          <option value="admin">Administrator</option>
        </select>
      </label>
      <label className="prefRow">
        Link expires in
        <select value={days} onChange={(e) => setDays(Number(e.target.value))}>
          <option value={1}>1 day</option>
          <option value={7}>7 days</option>
          <option value={30}>30 days</option>
        </select>
      </label>
      <button type="button" className="primary" disabled={busy}
        onClick={() => makeLink({ action: "invite", role, days }, "Invite link. It works once.")}>
        <LinkSimple /> Create invite link
      </button>
      {link && (
        <div className="userLink" role="status">
          <small>{link.label} Copy it now, it is not shown again.</small>
          <div>
            <input readOnly aria-label="Link" value={link.url} onFocus={(e) => e.target.select()} />
            <button type="button" onClick={async () => {
              try { await navigator.clipboard.writeText(link.url); say("Link copied."); }
              catch { say("Clipboard unavailable. Select the link to copy it."); }
            }}><Copy /> Copy</button>
          </div>
        </div>
      )}
      {message && <small role="status">{message}</small>}
      {!!data?.invites.length && (
        <>
          <b>Unused invites</b>
          {data.invites.map((invite) => (
            <div key={invite.id} className="prefRow">
              <small>
                {invite.role === "admin" ? "Administrator" : "Member"} · expires{" "}
                {new Date(invite.expiresAt).toLocaleDateString()}
              </small>
              <button type="button" disabled={busy}
                onClick={() => send({ action: "revoke", id: invite.id })}>Revoke</button>
            </div>
          ))}
        </>
      )}
      <b>Users</b>
      <small>
        Administrators can see how much people store and can remove accounts. The app does not let
        them open anyone else&apos;s files.
      </small>
      {!data && !message && <small>Loading users…</small>}
      {data?.users.filter((person) => !person.pending).map((person) => (
        <div key={person.id} className="userRow">
          <div>
            <b>{person.name}</b>
            <small>
              {person.owner ? "Owner" : person.admin ? "Administrator" : "Member"}
              {person.disabled && " · Disabled"}
              {person.self && " · You"}
            </small>
          </div>
          <small>{person.email}</small>
          <small>
            {person.files.toLocaleString()}
            {person.limits.files > 0 && " of " + person.limits.files.toLocaleString()}{" "}
            {person.files === 1 && !person.limits.files ? "file" : "files"} · {fmt(person.bytes)}
            {person.limits.bytes > 0 && " of " + fmt(person.limits.bytes)}
            {person.twoFactor && " · Two-factor on"}
          </small>
          {!person.owner && !person.self && (
            <div className="userActions">
              <button type="button" disabled={busy} onClick={() => {
                if (person.admin || confirm("Make " + person.name + " an administrator? They can manage every other account."))
                  void send({ action: "role", id: person.id, value: person.admin ? "user" : "admin" });
              }}>{person.admin ? "Remove admin" : "Make admin"}</button>
              <button type="button" disabled={busy} onClick={() => {
                if (person.disabled || confirm("Disable " + person.name + "? They are signed out and cannot upload. Their shared links keep working."))
                  void send({ action: "disable", id: person.id, value: !person.disabled });
              }}>{person.disabled ? "Enable" : "Disable"}</button>
              <button type="button" disabled={busy} onClick={() =>
                makeLink({ action: "reset", id: person.id }, "Password reset link for " + person.name + ". It works once, for one day.")
              }>Reset password</button>
              <button type="button" disabled={busy} aria-expanded={browsing === person.id}
                onClick={() => browse(browsing === person.id ? undefined : person.id)}>Files</button>
              <button type="button" disabled={busy} aria-expanded={limiting?.id === person.id}
                onClick={() => limit(limiting?.id === person.id ? undefined : {
                  id: person.id,
                  storage: person.storageLimit === null ? "" : String(person.storageLimit / 1024),
                  files: person.fileLimit === null ? "" : String(person.fileLimit),
                })}>Limits</button>
              {person.twoFactor && (
                <button type="button" disabled={busy} onClick={() => {
                  if (confirm("Turn off two-factor authentication for " + person.name + "? Only do this if you are sure they asked."))
                    void send({ action: "twoFactor", id: person.id });
                }}>Turn off two-factor</button>
              )}
              <button type="button" className="danger" disabled={busy} onClick={() => {
                if (confirm("Delete " + person.name + " and everything they stored (" + person.files.toLocaleString() + (person.files === 1 ? " file, " : " files, ") + fmt(person.bytes) + ")?\n\nTheir links stop working. This cannot be undone."))
                  void send(null, person.id);
              }}>Delete</button>
            </div>
          )}
          {browsing === person.id && (
            <UserFiles person={person} busy={busy} remove={(file) => send(null, person.id, file)} />
          )}
          {limiting?.id === person.id && (
            <div className="userLink">
              <label className="prefRow">Storage (GB)
                <input type="number" min={0} step="any" placeholder="Default" value={limiting.storage}
                  onChange={(e) => limit({ ...limiting, storage: e.target.value })} />
              </label>
              <label className="prefRow">Files
                <input type="number" min={0} step={1} placeholder="Default" value={limiting.files}
                  onChange={(e) => limit({ ...limiting, files: e.target.value })} />
              </label>
              <small>Leave blank to use the default. Enter 0 for unlimited. A lower limit never deletes anything, it only stops new uploads.</small>
              <div>
                <button type="button" disabled={busy} onClick={async () => {
                  const done = await send({ action: "limits", id: person.id,
                    storage: limiting.storage === "" ? null : Math.round(Number(limiting.storage) * 1024),
                    files: limiting.files === "" ? null : Number(limiting.files) });
                  if (done) limit(undefined);
                }}>Save limits</button>
                <button type="button" onClick={() => limit(undefined)}>Cancel</button>
              </div>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

type Entry = { id: string; name: string; size: number; time: number; trash: boolean; shared: boolean };
function UserFiles({ person, busy, remove }: {
  person: Person;
  busy: boolean;
  remove: (file: string) => Promise<unknown>;
}) {
  const [text, type] = useState("");
  const [rows, set] = useState<Entry[] | null>();
  const [round, again] = useState(0);
  useEffect(() => {
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const r = await fetch("/api/users?" + new URLSearchParams({ files: person.id, q: text }), { cache: "no-store" });
        if (!r.ok) throw Error();
        const found = await r.json();
        if (active) set(found);
      } catch { if (active) set(null); }
    }, text ? 250 : 0);
    return () => { active = false; clearTimeout(timer); };
  }, [person.id, text, round]);
  return (
    <div className="userLink">
      <small>Names and sizes only. Deleting is permanent and stops the link.</small>
      <input type="search" aria-label={"Search files from " + person.name} placeholder="Search file names"
        value={text} onChange={(e) => type(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }} />
      {rows === null && <small role="alert">Could not load files.</small>}
      {rows?.length === 0 && <small>No files found.</small>}
      {rows?.map((file) => (
        <div key={file.id} className="userFile">
          <small>
            <b>{file.name}</b>
            {fmt(file.size)} · {new Date(file.time).toLocaleDateString()}
            {file.shared && " · Shared"}{file.trash && " · In Trash"}
          </small>
          <button type="button" className="danger" disabled={busy} onClick={async () => {
            if (!confirm("Permanently delete " + file.name + " from " + person.name + "? This cannot be undone.")) return;
            if (await remove(file.id)) again((n) => n + 1);
          }}>Delete</button>
        </div>
      ))}
      {rows?.length === 50 && <small>Showing the newest 50. Search to find others.</small>}
    </div>
  );
}
