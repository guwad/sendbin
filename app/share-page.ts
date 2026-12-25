import { readerKind, fileIcon, suffix } from "./reader-kind"
import { preferences } from "./preferences"
import { render } from "./embed"
import { PLAYER, SHARE_ACTIONS } from "./assets"
import { filesOrigin } from "../service/domains"
import { themeCss, type Theme } from "./theme"
import { ownTheme } from "./theme-store"
import { iconAddress } from "./brand-store"

type SharedChild = {
  name: string
  type: string
  size: number
  limited?: boolean
  share: string
}

function fmtSize(n: number) {
  if (n >= 1073741824) return (n / 1073741824).toFixed(2) + " GB"
  if (n >= 1048576) return (n / 1048576).toFixed(1) + " MB"
  if (n >= 1024) return Math.round(n / 1024) + " KB"
  return n + " B"
}

export function sharePage(
  f: {
    name: string
    type: string
    size: number
    limited?: boolean
    dimensions?: {width:number; height:number}
    children?: SharedChild[]
    embed?: { title?: string; description?: string; color?: string; media?: boolean }
  },
  url: string,
  base = preferences(),
  { page = url.split("?")[0].replace("/raw/", "/u/"), token, theme = ownTheme() }: { page?: string; token?: string; theme?: Theme } = {},
) {
  const s = render(
    {
      ...base,
      ...(f.embed?.title ? { title: f.embed.title } : {}),
      ...(f.embed?.description ? { description: f.embed.description } : {}),
      ...(f.embed?.color ? { color: f.embed.color } : {}),
      ...(typeof f.embed?.media === "boolean" ? { media: f.embed.media } : {}),
    },
    f,
  )
  const esc = (x: string) =>
    x
      .replaceAll("&", "&amp;")
      .replaceAll('"', "&quot;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")

  const isFolder = f.type === "folder"
  const kind = f.type.split("/")[0]
  const media = !isFolder && s.media && ["image", "video", "audio"].includes(kind)
  const twitterCard =
    media && kind === "image"
      ? `<meta name="twitter:card" content="summary_large_image">`
      : ""

  const video = media && kind === "video" && url.startsWith("https://")
  const stream = video ? url.split("?")[0].replace("/s/", "/raw/") : url
  const videoTags = video ? `
    <meta property="og:type" content="video.other">
    <meta property="og:url" content="${esc(page)}">
    ${f.limited ? "" : `<meta property="og:image" content="${esc(page)}?poster">
    <meta property="og:image:type" content="image/webp">`}
    <meta property="og:video:url" content="${esc(stream)}">
    <meta property="og:video:secure_url" content="${esc(stream)}">
    ${f.dimensions ? `<meta property="og:video:width" content="${f.dimensions.width}">
    <meta property="og:video:height" content="${f.dimensions.height}">` : ""}` : ""
  const ogMedia = media
    ? `<meta property="og:${kind}" content="${esc(stream)}"><meta property="og:${kind}:type" content="${esc(f.type)}">`
    : ""

  const folderHtml = isFolder
    ? (() => {
        const items = f.children ?? []
        if (!items.length) {
          return `<div class="stage empty">No public files in this folder yet.</div>`
        }
        const cards = items
          .map((c) => {
            const cKind = c.type.split("/")[0]
            const thumb =
              !c.limited && (cKind === "image" || cKind === "video")
                ? `<img src="/s/${esc(c.share + suffix(c.name))}?poster" alt="${esc(c.name)}" loading="lazy" />`
                : `<div class="badge">${esc(c.type.split("/").pop()?.toUpperCase() || "FILE")}</div>`
            return `<a class="card" href="/s/${esc(c.share + (c.type === "folder" ? "" : suffix(c.name)))}">
              <div class="thumb">${thumb}${cKind === "video" ? '<span class="play" aria-hidden="true">▶</span>' : ""}</div>
              <div class="meta">
                <strong title="${esc(c.name)}">${esc(c.name)}</strong>
                <span>${c.type === "folder" ? "Folder" : esc(suffix(c.name).slice(1).toUpperCase() || cKind) + " · " + fmtSize(c.size)}</span>
              </div>
            </a>`
          })
          .join("")
        return `<div class="grid">${cards}</div>`
      })()
    : ""

  // The page only loads its own scripts and files. Anything else that found a way in would not run.
  const sources = url.startsWith("http") && filesOrigin() ? "'self' " + filesOrigin() : "'self'"
  const format = readerKind(f.name, f.type)
  const reader = format === "text" && s.previewText === false ? "" : format
  const alignment = s.captionAlign === "right" || s.captionAlign === "center" ? s.captionAlign : "left"
  const fileStageHtml = !isFolder
    ? reader ? `<div class="stage"><host-reader data-kind="${reader}" data-src="${esc(url)}" data-name="${esc(f.name)}"></host-reader></div><script defer src="${PLAYER}"></script>` : ""
    : ""

  const shareButton = '<button class="btn" id="share" hidden>Share</button>'
  const actionsHtml = !isFolder
    ? `<div class="actions">${shareButton}
        <a class="btn" href="${esc(url)}">Open raw</a>
        <a class="btn primary" href="${esc(url)}&amp;download"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5"/></svg>Download</a>
      </div>`
    : `<div class="actions">${shareButton}</div>`

  return new Response(
    `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${esc(isFolder ? f.name : s.title)}</title>
  <link rel="icon" href="${iconAddress()}" />
  <meta name="theme-color" content="${esc(s.color)}" />
  ${twitterCard}
  <meta property="og:site_name" content="${esc(s.site)}" />
  <meta property="og:title" content="${esc(isFolder ? f.name : s.title)}" />
  <meta property="og:description" content="${esc(isFolder ? `${(f.children ?? []).length} public items` : s.description)}" />
  ${ogMedia}
  ${videoTags}
  <style>
    ${themeCss(theme)}
    *{box-sizing:border-box}
    body{margin:0;min-height:100dvh;background:var(--n1);color:var(--n95);font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;display:flex;flex-direction:column}
    .wrap{width:min(1040px,94vw);margin:28px auto 48px;display:flex;flex-direction:column;gap:18px}
    .top{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;padding:14px 18px;border-radius:12px;background:var(--n4);border:1px solid var(--n12)}
    .title-col{display:flex;flex-direction:column;gap:2px;min-width:0}
    .site{font-size:11px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--n60)}
    h1{margin:0;font-size:17px;font-weight:600;color:var(--n100);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:60vw}
    .sub{font-size:12px;color:var(--n60)}
    .actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
    .btn{display:inline-flex;align-items:center;gap:6px;padding:8px 14px;border-radius:8px;font-size:13px;font-weight:500;text-decoration:none;color:var(--n95);background:var(--n9);border:1px solid var(--n16);transition:background .15s}
    .btn:hover{background:var(--n14)}
    .btn.primary{background:${esc(s.color)};border-color:${esc(s.color)};color:var(--on-accent);font-weight:600}
    .btn.primary:hover{filter:brightness(1.08)}
    .pill{font-size:12px;color:var(--n65);padding:5px 10px;border-radius:999px;background:var(--n8);border:1px solid var(--n14)}
    .stage{display:grid;place-items:center;padding:18px;border-radius:14px;background:var(--n0);border:1px solid var(--n11);min-height:320px;overflow:auto}
    .stage.empty{color:var(--n60);gap:6px;text-align:center}
    .stage .media{display:block;max-width:100%;max-height:76vh;border-radius:8px;object-fit:contain}
    img.media{cursor:zoom-in}
    img.media.zoom{max-width:none;max-height:none;cursor:zoom-out}
    .audio-stage{min-height:200px;gap:14px}
    .audio-label{font-weight:600;color:var(--n100)}
    audio{width:min(460px,100%)}
    .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:14px}
    .card{display:flex;flex-direction:column;border-radius:10px;overflow:hidden;background:var(--n4);border:1px solid var(--n12);text-decoration:none;color:inherit;transition:border-color .15s,transform .15s}
    .card:hover{border-color:${esc(s.color)};transform:translateY(-1px)}
    .thumb{height:140px;background:var(--n0);display:grid;place-items:center;overflow:hidden}
    .thumb img{width:100%;height:100%;object-fit:cover}
    .badge{font-size:12px;font-weight:600;color:var(--n65);padding:6px 10px;border-radius:6px;background:var(--n8);border:1px solid var(--n16)}
    .meta{padding:10px 12px;display:flex;flex-direction:column;gap:2px}
    .meta strong{font-size:13px;color:var(--n100);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .meta span{font-size:11px;color:var(--n60)}
    .wrap{width:min(1200px,96vw);gap:0;margin:clamp(12px,4vh,48px) auto;border:1px solid var(--n14);border-radius:14px;overflow:hidden;background:var(--n4)}
    .top,.stage{border:0;border-radius:0}.top{padding:16px 22px;border-bottom:1px solid var(--n14)}.site{color:var(--accent-text);letter-spacing:.16em;font-size:10px}
    .stage{padding:0;min-height:min(50vh,420px);background:var(--n0);grid-template-columns:minmax(0,1fr)}
    .stage .media{border-radius:0;max-height:78dvh}.stage video{width:100%}.stage:has(host-reader){background:var(--n3);min-height:0}
    .grid{padding:16px}.btn.primary{background:var(--accent);border-color:transparent}.btn{border-radius:7px}
    @media(max-width:600px){.wrap{width:100%;margin:0;border:0;border-radius:0}.top{padding:14px}.title-col h1{max-width:90vw}.btn{padding:7px 11px}.stage{min-height:220px}}
    body{background:var(--n0);justify-content:safe center;padding:20px 0}
    .wrap{width:min(1120px,94vw);margin:0 auto;background:var(--n4);border-color:var(--n14)}
    .wrap.audio{max-width:780px}.wrap.download-only{max-width:440px}
    .top{padding:18px 22px;background:var(--n4);gap:14px}
    .title-col{display:grid;grid-template-columns:auto minmax(0,1fr);gap:2px 12px;flex:1;align-items:center}
    .filemark{grid-row:1/3;display:grid;place-items:center;color:var(--accent-text);background:var(--accent-muted);width:42px;height:44px;border-radius:9px}
    .title-col h1{font-size:15px;max-width:100%;line-height:1.5}.sub{color:var(--n65)}
    .btn{background:transparent;color:var(--n75);border-color:transparent}.btn.primary{background:var(--accent);color:var(--on-accent)}
    .download-only .top{padding:24px;display:grid;grid-template-columns:minmax(0,1fr);gap:24px;border:0}
    .download-only .actions{justify-content:end;border-top:1px solid color-mix(in srgb,var(--ink) 7%,transparent);padding-top:18px}
    @media(max-width:580px){.top{display:grid;grid-template-columns:minmax(0,1fr);padding:14px}.actions{justify-content:end}.wrap{border-radius:10px}}
    .thumb{position:relative}.play{position:absolute;bottom:8px;left:8px;background:#000A;border-radius:50%;padding:5px 9px;font-size:12px}
    .actions button{cursor:pointer;font-family:inherit;background:color-mix(in srgb,var(--ink) 4%,transparent);border-color:color-mix(in srgb,var(--ink) 9%,transparent)}
    .actions button[hidden]{display:none}.meta span,.badge{overflow:hidden;white-space:nowrap;text-overflow:ellipsis;max-width:100%}
    @media(max-width:580px){
      body{padding:10px 0}.wrap{width:calc(100% - 16px)}
      .grid{grid-template-columns:repeat(2,minmax(0,1fr));padding:8px;gap:8px}
      .thumb{height:auto;aspect-ratio:4/3}.meta{padding:8px}
      .actions{gap:5px;justify-content:space-between}.actions .btn{min-height:42px;justify-content:center;flex:1;padding:6px;white-space:nowrap;font-size:12px}
      .download-only .top{padding:14px;gap:14px}.title-col h1{white-space:normal;overflow-wrap:anywhere}
    }
    .caption{margin:0;padding:12px 18px;font-size:13px;white-space:pre-wrap;overflow-wrap:anywhere;color:var(--n80);border-top:1px solid color-mix(in srgb,var(--ink) 7%,transparent)}
    .sub{overflow-wrap:anywhere;min-width:0}
    .report{width:min(1120px,94vw);margin:12px auto 0;font-size:12px;color:var(--n60)}
    .report.audio{max-width:780px}.report.download-only{max-width:440px}.report summary{padding:6px 0;cursor:pointer;width:max-content;margin-left:auto;list-style:none}.report summary::-webkit-details-marker{display:none}.report summary:hover{color:var(--n95)}
    .report form{display:grid;gap:10px;max-width:420px;margin:10px 0 0 auto;padding:16px;background:var(--n4);border:1px solid var(--n14);border-radius:10px}
    .report label{display:grid;gap:6px}.report :is(select,textarea){font:inherit;font-size:14px;color:var(--n95);background:var(--n1);border:1px solid var(--n16);border-radius:7px;padding:9px;color-scheme:var(--scheme);resize:vertical;width:100%}.report :is(select,textarea,button,summary):focus-visible{outline:1px solid var(--accent-text);outline-offset:1px}
    .report button{font:inherit;font-weight:600;padding:9px;border-radius:7px;border:0;background:var(--accent);color:var(--on-accent);cursor:pointer}
  </style>
  <script defer src="${SHARE_ACTIONS}"></script>
</head>
<body>
  <div class="wrap ${!reader && !isFolder ? "download-only" : reader}">
    <div class="top">
      <div class="title-col">
        <span class="filemark" aria-hidden="true"><i style="display:block;width:25px;height:25px;background:currentColor;mask:url(/file-icons/${isFolder ? "folder" : fileIcon(f.name,f.type)}.svg) center/contain no-repeat"></i></span>
        <h1 title="${esc(f.name)}">${esc(isFolder ? f.name : s.title)}</h1>
        ${!isFolder ? `<span class="sub">${esc(s.showMime ? f.type : suffix(f.name).slice(1).toUpperCase() || kind)} · ${fmtSize(f.size)}</span>` : `<span class="sub">${(f.children ?? []).length} public item${(f.children ?? []).length === 1 ? "" : "s"}</span>`}
      </div>
      ${actionsHtml}
    </div>
    ${isFolder ? folderHtml : fileStageHtml}
    ${!isFolder && s.viewCaption ? `<p class="caption" style="text-align:${alignment}">${esc(s.viewCaption)}</p>` : ""}
  </div>
  ${token ? `<details class="report ${!reader && !isFolder ? "download-only" : reader}"><summary>Report</summary>
    <form data-token="${esc(token)}">
      <label>What is wrong with it?<select name="reason">
        <option value="malware">Malware or a scam</option><option value="illegal">Illegal content</option>
        <option value="copyright">Copyright</option><option value="personal">Private information about someone</option>
        <option value="other">Something else</option></select></label>
      <label>Details (optional)<textarea name="message" rows="3" maxlength="1000"></textarea></label>
      <button>Send report</button><span role="status"></span>
    </form></details>` : ""}
</body>
</html>`,
    {
      headers: {
        "content-type": "text/html;charset=utf-8",
        "referrer-policy": "no-referrer",
        "x-robots-tag": "noindex",
        "content-security-policy": `default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src ${sources} data: blob:; media-src ${sources} blob:; connect-src ${sources}; base-uri 'none'; form-action 'none'`,
        "cache-control": "no-store",
      },
    },
  )
}
