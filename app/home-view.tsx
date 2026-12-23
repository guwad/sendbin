import { Star, LinkSimple } from "@phosphor-icons/react";
import React, { useEffect, useMemo, useState } from "react";
import { deviceName } from "./device-name";

type Entry = { id: string; name: string; type: string; size: number; time: number; share?: string; star?: boolean };
type SignIn = { id: string; userAgent?: string; createdAt: string };

const kinds = [
  ["image", "Images"],
  ["video", "Videos"],
  ["audio", "Audio"],
  ["other", "Other files"],
] as const;

export function HomeView({ files, pinned, demo, size, open, go, menu, thumb }: {
  files: Entry[];
  pinned: Entry[];
  demo: boolean;
  size: (n: number) => string;
  open: (id: string) => void;
  go: (place: string) => void;
  menu: (e: React.MouseEvent, id: string) => void;
  thumb: (id: string) => React.ReactNode;
}) {
  const [signIns, load] = useState<SignIn[] | null>();
  useEffect(() => {
    if (demo) return;
    let active = true;
    fetch("/api/auth/list-sessions", { cache: "no-store" })
      // Signed in for over a day. The list then needs the password, under Settings > Security.
      .then((r) => (r.status === 403 ? [] : r.ok ? r.json() : Promise.reject()))
      .then((rows: SignIn[]) => {
        if (active)
          load(rows.sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt)).slice(0, 5));
      })
      .catch(() => { if (active) load(null); });
    return () => { active = false; };
  }, [demo]);

  const totals = useMemo(() => {
    const sums: Record<string, { count: number; bytes: number }> = {};
    for (const [key] of kinds) sums[key] = { count: 0, bytes: 0 };
    for (const f of files) {
      const row = sums[f.type.split("/")[0]] || sums.other;
      row.count++;
      row.bytes += f.size;
    }
    return sums;
  }, [files]);
  const bytes = files.reduce((n, f) => n + f.size, 0);

  return (
    <div className="homeView">
      <h4>Quick links</h4>
      {pinned.length ? (
        <div className="quickLinks">
          {pinned.map((f) => (
            <button key={f.id} title={f.name} onClick={() => open(f.id)} onContextMenu={(e) => menu(e, f.id)}>
              <Star weight="fill" />
              <span>{f.name}</span>
            </button>
          ))}
        </div>
      ) : (
        <p>Favorite a folder or file to keep it here.</p>
      )}

      <h4>Recent uploads</h4>
      {files.length ? (
        <>
          <div className="grid recentRow" style={{ "--zoom": "138px" } as React.CSSProperties}>
            {files.slice(0, 24).map((f) => (
              <article
                key={f.id}
                tabIndex={0}
                data-id={f.id}
                onClick={(e) => { e.stopPropagation(); open(f.id); }}
                onContextMenu={(e) => menu(e, f.id)}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" && e.key !== " ") return;
                  e.preventDefault();
                  open(f.id);
                }}
              >
                <div className="thumb">
                  {thumb(f.id)}
                  {f.share && <LinkSimple className="shared" aria-label="Public link" />}
                </div>
                <b title={f.name}>{f.name}</b>
              </article>
            ))}
          </div>
          <button className="homeMore" onClick={() => go("recent")}>View all recent files</button>
        </>
      ) : (
        <p>Files you upload will appear here.</p>
      )}

      <div className="homeColumns">
        <div>
          <h4>File types</h4>
          {kinds.map(([key, label]) => (
            <button key={key} className="homeRow" disabled={key === "other"} onClick={() => go(key)}>
              <span>{label}</span>
              <small>{totals[key].count.toLocaleString()} · {size(totals[key].bytes)}</small>
              <i style={{ width: (bytes ? (totals[key].bytes / bytes) * 100 : 0) + "%" }} />
            </button>
          ))}
        </div>
        {!demo && (
          <div>
            <h4>Signed-in devices</h4>
            {signIns?.length === 0 && <p>Confirm your password under Settings, Security to see them.</p>}
            {signIns === null && <p>Could not load sign-ins.</p>}
            {signIns?.map((s) => (
              <div key={s.id} className="homeRow">
                <span>{deviceName(s.userAgent)}</span>
                <small>{new Date(s.createdAt).toLocaleString()}</small>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
