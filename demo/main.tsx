import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { SOURCE } from "../app/brand";
import Library from "../app/library";
import { showTheme } from "../app/theme";

declare const VERSION: string;

function Notice() {
  const [text, say] = useState("");
  const [hidden, hide] = useState(false);
  useEffect(() => {
    let timer = 0;
    function told({ data }: MessageEvent) {
      if (typeof data !== "string") return;
      hide(false);
      say(data);
      clearTimeout(timer);
      timer = window.setTimeout(() => say(""), 5000);
    }
    navigator.serviceWorker.addEventListener("message", told);
    return () => navigator.serviceWorker.removeEventListener("message", told);
  }, []);
  if (hidden) return null;
  return (
    <div className={"demoNotice" + (text ? " told" : "")} role="status">
      <span>{text || "Demo. Nothing you change is kept."}</span>
      <button type="button" onClick={async () => {
        await fetch("/api/again", { method: "POST" });
        localStorage.clear();
        location.assign("/");
      }}>Start over</button>
      <a href={SOURCE} target="_blank" rel="noopener noreferrer">Get Sendbin</a>
      <button type="button" aria-label="Hide this" onClick={() => hide(true)}>×</button>
    </div>
  );
}

async function start() {
  if (!("serviceWorker" in navigator)) throw Error();
  await navigator.serviceWorker.register("/worker.js?v=" + VERSION);
  await navigator.serviceWorker.ready;
  if (!navigator.serviceWorker.controller)
    await new Promise((done) => navigator.serviceWorker.addEventListener("controllerchange", done, { once: true }));
  // Somebody opened a shared link first. From here on, the worker answers it.
  if (/^\/(s|raw|u)\/./.test(location.pathname)) return location.reload();
  const { brand, theme, raw, reports, waiting, avatar } = await (await fetch("/api/start")).json();
  Object.assign(document.documentElement.dataset, { brand: brand.name, message: brand.message, logo: brand.logo });
  document.title = brand.name + " · Demo";
  showTheme(theme);
  createRoot(document.getElementById("root")!).render(<>
    <Library theme={theme} raw={raw} chunk={0} limits={{ bytes: 0, files: 0 }} providers={[]} domains={[location.host]}
      profile={{ name: "You", demo: false, admin: true, picture: avatar, reports, waiting, source: SOURCE }} />
    <Notice />
  </>);
}
start().catch(() => {
  document.getElementById("root")!.textContent = "The demo needs a browser that allows service workers. Private windows in some browsers do not.";
});
