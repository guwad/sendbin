import { useEffect, useState } from "react";
import { Copy, LinkSimple } from "@phosphor-icons/react";

type Link = { code: string; destination: string; clicks: number; createdAt: string; expiresAt: string | null };

export function ShortLinks({ demo, domain }: { demo: boolean; domain: string }) {
  const [rows, set] = useState<Link[]>();
  const [form, fill] = useState({ destination: "", code: "", days: "0" });
  const [busy, wait] = useState(false);
  const [message, say] = useState("");
  const [shown, show] = useState(50);
  const address = (code: string) => (domain ? "https://" + domain : location.origin) + "/s/" + code;

  async function load() {
    const r = await fetch("/api/links", { cache: "no-store" });
    if (!r.ok) throw Error();
    set(await r.json());
  }
  useEffect(() => {
    if (!demo) load().catch(() => say("Could not load your links."));
  }, [demo]);
  async function copy(value: string) {
    try { await navigator.clipboard.writeText(value); say("Copied " + value); }
    catch { say("Clipboard unavailable. Your link is " + value); }
  }
  async function create() {
    if (!form.destination.trim()) return say("Enter the address to shorten.");
    wait(true);
    try {
      const r = await fetch("/api/links", {
        method: "POST",
        headers: { "x-host-ui": "1", "content-type": "application/json" },
        body: JSON.stringify({ ...form, days: Number(form.days), domain: domain || undefined }),
      });
      if (r.ok) {
        fill({ destination: "", code: "", days: form.days });
        await copy((await r.json()).url);
        await load();
      } else say(r.status === 409 ? "That ending is already used."
        : r.status === 400 ? "Use a full web address, and only letters, numbers, - and _ in the ending."
        : "Could not create the link.");
    } catch { say("Could not reach the server."); }
    finally { wait(false); }
  }
  const enter = (e: React.KeyboardEvent) => { if (e.key === "Enter") { e.preventDefault(); void create(); } };

  if (demo) return <section><b>Short links</b><small>Sign in to shorten links.</small></section>;
  return (
    <section className="shortLinks">
      <b>Shorten a link</b>
      <label>Address
        <input className="accountInput" type="url" placeholder="https://example.com/a/long/address" maxLength={2048}
          value={form.destination} onChange={(e) => fill({ ...form, destination: e.target.value })} onKeyDown={enter} />
      </label>
      <label>Custom ending (optional)
        <input className="accountInput" placeholder="my-link" maxLength={64}
          value={form.code} onChange={(e) => fill({ ...form, code: e.target.value })} onKeyDown={enter} />
      </label>
      <label className="prefRow">Stops working
        <select value={form.days} onChange={(e) => fill({ ...form, days: e.target.value })}>
          <option value="0">Never</option>
          <option value="1">After 1 day</option>
          <option value="7">After 7 days</option>
          <option value="30">After 30 days</option>
        </select>
      </label>
      <button type="button" className="primary" disabled={busy} onClick={create}><LinkSimple /> Create and copy</button>
      {message && <small role="status">{message}</small>}
      <hr />
      <b>Your links</b>
      {rows?.length === 0 && <small>Links you shorten will appear here.</small>}
      {rows?.slice(0, shown).map((row) => (
        <div key={row.code} className="shortLink">
          <div>
            <b>/s/{row.code}</b>
            <small>{row.destination}</small>
            <small>
              {row.clicks.toLocaleString()} {row.clicks === 1 ? "click" : "clicks"}
              {row.expiresAt && (new Date(row.expiresAt) < new Date() ? " · Expired" : " · Until " + new Date(row.expiresAt).toLocaleDateString())}
            </small>
          </div>
          <button type="button" aria-label={"Copy /s/" + row.code} onClick={() => copy(address(row.code))}><Copy /></button>
          <button type="button" disabled={busy} onClick={async () => {
            if (!confirm("Delete /s/" + row.code + "? It stops working for everyone.")) return;
            wait(true);
            try {
              const r = await fetch("/api/links?code=" + encodeURIComponent(row.code), { method: "DELETE", headers: { "x-host-ui": "1" } });
              if (!r.ok) throw Error();
              await load();
            } catch { say("Could not delete the link."); }
            finally { wait(false); }
          }}>Delete</button>
        </div>
      ))}
      {!!rows && rows.length > shown && <button type="button" onClick={() => show(shown + 100)}>Show more</button>}
    </section>
  );
}
