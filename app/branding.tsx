import { useEffect, useRef, useState } from "react";
import { brand, NAME } from "./brand";
import { Colors } from "./colors";
import type { SharedEmbed } from "./embed";
import { Logo } from "./logo";
import { themeVars, type Theme } from "./theme";

/** The name, logo, sign-in message and starting looks of this installation. */
export function Branding({ demo, repaint }: { demo: boolean; repaint: (theme: Theme) => void }) {
  const [start, keep] = useState(brand);
  const [name, rename] = useState(start.name === NAME ? "" : start.name);
  const [message, write] = useState(start.message);
  // undefined keeps the current logo, null goes back to the standard one.
  const [logo, choose] = useState<string | null>();
  const [theme, paint] = useState<Theme>();
  const [embed, preview] = useState<SharedEmbed>();
  const [ownColors, picked] = useState(false);
  useEffect(() => {
    if (demo) return;
    fetch("/api/brand").then(async (r) => {
      if (!r.ok) throw Error();
      const saved = await r.json();
      paint(saved.theme);
      preview(saved.embed);
      picked(saved.ownColors);
    }).catch(() => say("Could not load the default colors and link previews."));
  }, [demo]);
  const [busy, wait] = useState(false);
  const [note, say] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  const shown = name.trim() || NAME;

  async function pick(file?: File) {
    if (!file) return;
    say("");
    try {
      if (file.size > 10485760) throw Error();
      const picture = new Image();
      picture.src = URL.createObjectURL(file);
      await picture.decode();
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 256;
      // An SVG without a size counts as a square.
      const [w, h] = [picture.naturalWidth || 256, picture.naturalHeight || 256];
      const scale = 256 / Math.max(w, h);
      canvas.getContext("2d")!.drawImage(picture, (256 - w * scale) / 2, (256 - h * scale) / 2, w * scale, h * scale);
      URL.revokeObjectURL(picture.src);
      choose(canvas.toDataURL("image/png"));
    } catch { say("That picture could not be opened. Use a PNG, JPG, WebP or SVG up to 10 MB."); }
  }
  async function save() {
    wait(true);
    say("");
    try {
      const r = await fetch("/api/brand", {
        method: "PUT",
        headers: { "content-type": "application/json", "x-host-ui": "1" },
        body: JSON.stringify({ name: name.trim(), message: message.trim(), logo, theme, embed }),
      });
      if (!r.ok) throw Error(r.status === 400 ? "Check the name, the message and the link preview title." : "Could not save. Try again.");
      const saved = await r.json();
      // Somebody who picked their own colors keeps seeing those.
      if (!saved.ownColors) repaint(saved.theme);
      const { dataset } = document.documentElement;
      dataset.brand = saved.name;
      dataset.message = saved.message;
      dataset.logo = saved.logo;
      document.title = saved.name + " · Library";
      document.querySelector<HTMLLinkElement>('link[rel="icon"]')?.setAttribute("href", saved.logo ? "/brand-logo?v=" + saved.logo : "/icon.svg");
      keep(saved);
      choose(undefined);
      window.dispatchEvent(new Event("brand"));
      say("Saved.");
    } catch (e) { say((e as Error).message); }
    finally { wait(false); }
  }
  if (demo) return <div className="adminContent"><small>Sign in to change the branding.</small></div>;
  const custom = logo ?? (logo === null ? "" : start.logo && "/brand-logo?v=" + start.logo);
  return (
    <div className="adminContent branding">
      <b>Branding</b>
      <small>Make this place yours. The name shows in page titles, on the sign-in page, in link previews, two-factor codes and uploader profiles.</small>
      <div className="brandPreview" aria-label="Preview" style={theme && (themeVars(theme) as React.CSSProperties)}>
        {custom ? <img className="mark" src={custom} alt="" /> : <Plain />}
        <b>{shown}</b>
      </div>
      <div className="prefRow">
        <button type="button" disabled={busy} onClick={() => picker.current?.click()}>{custom ? "Change logo" : "Upload a logo"}</button>
        {custom && <button type="button" disabled={busy} onClick={() => choose(null)}>Use the standard logo</button>}
      </div>
      <input ref={picker} type="file" hidden accept="image/png,image/jpeg,image/webp,image/svg+xml"
        onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} />
      <label>Name
        <input className="accountInput" value={name} maxLength={40} placeholder={NAME} disabled={busy}
          onChange={(e) => rename(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void save(); } }} />
      </label>
      <label>Message on the sign-in page
        <input className="accountInput" value={message} maxLength={160} placeholder="Access your private file library." disabled={busy}
          onChange={(e) => write(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void save(); } }} />
      </label>
      {theme && <>
        <b>Default colors</b>
        <small>For the sign-in page and everybody who has not picked their own.{ownColors && " You picked your own, so your dashboard stays as it is."}</small>
        <Colors value={theme} change={paint} note="Shared pages use the colors of the person who shared the file." />
      </>}
      {embed && <>
        <b>Default link previews</b>
        <small>How shared files look on Discord and other apps until somebody changes it under Settings, File views. {"{name}, {type} and {size}"} are filled in.</small>
        <label>Title
          <input className="accountInput" value={embed.title} maxLength={150} disabled={busy} onChange={(e) => preview({ ...embed, title: e.target.value })} />
        </label>
        <label>Description
          <input className="accountInput" value={embed.description} maxLength={300} disabled={busy} onChange={(e) => preview({ ...embed, description: e.target.value })} />
        </label>
        <div className="colors prefRow">
          <label>Color <input type="color" value={embed.color} disabled={busy} onChange={(e) => preview({ ...embed, color: e.target.value })} /></label>
          <label><input type="checkbox" checked={embed.media} disabled={busy} onChange={(e) => preview({ ...embed, media: e.target.checked })} /> Show media</label>
        </div>
      </>}
      <button type="button" className="primary" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save branding"}</button>
      {note && <small role="status">{note}</small>}
    </div>
  );
}
/** The paper plane, also while another logo is still in use. */
function Plain() {
  return <Logo size={30} standard />;
}
/** Draws the sidebar's logo and name again after they were changed. */
export function useBrand() {
  const [value, set] = useState(brand);
  useEffect(() => {
    const changed = () => set(brand());
    window.addEventListener("brand", changed);
    return () => window.removeEventListener("brand", changed);
  }, []);
  return value;
}
