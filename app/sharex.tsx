import { brandSlug } from "./brand";
import { OptionsForm, fields, type Options } from "./upload-dialog";
import { useEffect, useState } from "react";
import { DownloadSimple } from "@phosphor-icons/react";
export function ShareX({ demo }: { demo: boolean }) {
  const [tool, selectTool] = useState("ShareX");
  const [keys, set] = useState<
      { id: string; name: string; createdAt: string }[]
    >([]),
    [busy, wait] = useState(false),
    [error, fail] = useState(""),
    [options, changeOptions] = useState<Options>({ visibility: "public" });
  const privateOnly = options.visibility === "private";
  async function load() {
    const res = await fetch("/api/sharex");
    if (!res.ok) throw Error();
    set(await res.json());
  }
  useEffect(() => {
    if (!demo) load().catch(() => fail("Could not load upload keys"));
  }, [demo]);
  async function change(id?: string) {
    wait(true);
    fail("");
    try {
      const r = await fetch(
        "/api/sharex" + ("?" + new URLSearchParams(fields(options))),
        {
          method: id ? "DELETE" : "POST",
          headers: { "x-host-ui": "1", "content-type": "application/json" },
          body: JSON.stringify({ keyId: id, tool, password: options.password }),
        },
      );
      if (!r.ok) throw Error();
      if (!id) {
        const link = document.createElement("a");
        link.href = URL.createObjectURL(await r.blob());
        link.download = tool === "ShareX links" ? brandSlug() + "-links.sxcu" : tool !== "ShareX" ? brandSlug() + "-" + tool.toLowerCase() + ".sh" : brandSlug() + (privateOnly ? "-private" : "") + ".sxcu";
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 5000);
      }
      await load();
    } catch {
      fail("Could not update uploader keys");
    } finally {
      wait(false);
    }
  }
  return (
    <section className="sharex">
      <label className="prefRow">Uploader
        <select disabled={busy} value={tool} onChange={e => selectTool(e.target.value)}>
          <option>ShareX</option>
          <option value="ShareX links">ShareX link shortener</option>
          <option>Shell</option>
          <option>Flameshot</option>
        </select>
      </label>
      <small>
        {demo
          ? "Preview your upload settings here. Sign in on a configured server to download a profile."
          : tool.startsWith("ShareX") ? "Import the .sxcu file into ShareX."
          : "Requires Bash, curl and Python 3. The uploaded link prints in your terminal."}
        {!tool.startsWith("ShareX") && <code style={{display:"block", overflowWrap:"anywhere"}}>
          {tool === "Shell" ? `bash ${brandSlug()}-shell.sh "path/to/file"` : `bash ${brandSlug()}-flameshot.sh`}
        </code>}
        {!demo && " Keep this download private. It contains a new upload key."}
      </small>
      {options.visibility === "public" && (
        <small>
          {options.password
            ? "Recipients need the link password."
            : "Anyone with the link can view the upload without signing in."}
        </small>
      )}
      {tool !== "ShareX links" && <OptionsForm value={options} onChange={changeOptions} />}
      {options.password && (
        <small>Password is stored in the downloaded profile.</small>
      )}
      {options.slug && <small>A fixed ending can only be used once.</small>}
      <button type="button" disabled={demo || busy} onClick={() => change()}>
        <DownloadSimple />
        {tool.startsWith("ShareX") ? "Download profile (.sxcu)" : "Download script (.sh)"}
      </button>
      {keys.map((k) => (
        <div key={k.id}>
          <small>
            {k.name} · {new Date(k.createdAt).toLocaleString()}
          </small>
          <button type="button" disabled={busy} onClick={() => change(k.id)}>
            Revoke
          </button>
        </div>
      ))}
      {error}
    </section>
  );
}
