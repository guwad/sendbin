import { useState } from "react";

export function AccountName({ name }: { name: string }) {
  const [value, change] = useState(name);
  const [saved, keep] = useState(name);
  const [message, report] = useState("");
  async function save() {
    try {
      const r = await fetch("/api/auth/update-user", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: value.trim() }),
      });
      if (!r.ok) throw Error();
      keep(value.trim());
      report("Name saved.");
    } catch { report("Could not save your name."); }
  }
  return <>
    <label>Name
      <input className="accountInput" autoComplete="name" maxLength={60} value={value}
        onChange={e => { change(e.target.value); report(""); }}
        onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); if (value.trim()) void save(); } }} />
    </label>
    {value.trim() && value.trim() !== saved && <button type="button" onClick={save}>Save name</button>}
    {message && <small role="status">{message}</small>}
  </>;
}
