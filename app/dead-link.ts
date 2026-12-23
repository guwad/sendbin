import { themeCss } from "./theme";
import { sharedTheme } from "./theme-store";
import { iconAddress } from "./brand-store";

const pages = {
  404: ["Nothing here", "This link is wrong, has expired or was removed."],
  429: ["Too many tries", "Wait 10 minutes, then open the link again."],
  502: ["Not available right now", "The file is there, but it could not be opened. Try again in a few minutes."],
} as const;

/** What people see instead of an empty page. Programs still only get the status. */
export function deadLink(req: Request, status = 404) {
  const headers = { "cache-control": "no-store", "x-robots-tag": "noindex" };
  if (!req.headers.get("accept")?.includes("text/html")) return new Response(null, { status, headers });
  const [title, text] = pages[status as keyof typeof pages] ?? pages[502];
  return new Response(
    `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><link rel="icon" href="${iconAddress()}">
<style>${themeCss(sharedTheme())}body{color-scheme:var(--scheme);margin:0;min-height:100dvh;display:grid;place-items:center;background:var(--n0);color:var(--n95);font:15px/1.5 system-ui,sans-serif}
main{width:min(360px,calc(100vw - 32px));box-sizing:border-box;padding:28px;background:var(--n4);border:1px solid var(--n14);border-radius:14px;text-align:center}
svg{color:var(--accent-text)}h1{margin:10px 0 4px;font-size:18px;font-weight:600}p{margin:0;color:var(--n65)}</style></head>
<body><main><svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M9 15l6-6M10.5 6.5l1.2-1.2a4.6 4.6 0 0 1 6.5 6.5l-1.2 1.2M13.5 17.5l-1.2 1.2a4.6 4.6 0 0 1-6.5-6.5l1.2-1.2"/></svg>
<h1>${title}</h1><p>${text}</p></main></body></html>`,
    {
      status,
      headers: {
        ...headers,
        "content-type": "text/html;charset=utf-8",
        "content-security-policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
      },
    },
  );
}
