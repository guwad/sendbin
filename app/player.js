import "media-chrome"
import Panzoom from "@panzoom/panzoom"
import MarkdownIt from "markdown-it"

class HostReader extends HTMLElement {
  connectedCallback() {
    const root = this.shadowRoot || this.attachShadow({mode:"open"})
    this.abort = new AbortController()
    root.innerHTML = `<style>
    :host{display:block;width:100%;min-width:0;color:var(--n95);font:14px/1.6 system-ui;color-scheme:var(--scheme);accent-color:var(--accent);container-type:inline-size}
    *{box-sizing:border-box}button{background:transparent;color:inherit;border:0;border-radius:5px;padding:6px 10px;cursor:pointer;font:inherit}button:hover{background:var(--n20)}
    media-controller{display:block;width:100%;--media-primary-color:#f4f4f5;--media-secondary-color:transparent;--media-control-background:transparent;--media-control-hover-background:#ffffff14;--media-range-bar-color:var(--accent-text);--media-range-track-background:#ffffff28;--media-range-thumb-background:var(--accent-text);--media-icon-color:#eee;--media-control-height:20px;--media-control-padding:8px}
    media-controller[audio]{--media-primary-color:var(--ink);--media-icon-color:var(--ink);--media-range-track-background:color-mix(in srgb,var(--ink) 18%,transparent);--media-range-bar-color:var(--accent-text);--media-range-thumb-background:var(--accent-text);padding:28px 24px 18px;background:var(--n4)}
    media-control-bar{align-items:center;width:100%;background:var(--n4);gap:3px;padding:10px 14px}
    media-controller[audio] media-control-bar{padding:0}
    media-play-button{border-radius:50%;background:var(--accent);--media-icon-color:var(--on-accent);color:var(--on-accent)}
    media-time-range{min-width:40px;flex:1}media-volume-range{width:86px}
    video{display:block;width:100%;max-height:min(70dvh,calc(100dvh - 205px));background:#060708}
    @container(max-width:570px){media-volume-range,media-seek-backward-button,media-seek-forward-button{display:none}media-controller[audio]{padding:28px 10px 16px}media-control-bar{gap:0;padding:8px;--media-control-padding:6px}media-time-display{font-size:11px}}
    @container(max-width:390px){media-playback-rate-button{display:none}}
    .canvas{height:min(70dvh,calc(100dvh - 165px),840px);display:grid;place-items:center;grid-template: minmax(0,1fr) / minmax(0,1fr);overflow:hidden;background:#090a0c;position:relative}
    img{display:block;max-height:100%;max-width:100%;object-fit:contain;grid-area:1/1}
    nav{display:flex;align-items:center;gap:3px;padding:4px;position:absolute;bottom:14px;background:#17181bef;border:1px solid #ffffff24;border-radius:10px;box-shadow:0 4px 16px #0005;font:13px system-ui}
    nav button{min-width:34px;height:32px}nav button:first-child,nav button:nth-child(3){font-size:18px;padding:0}
    output{min-width:52px;text-align:center;font-variant-numeric:tabular-nums}
    .canvas:fullscreen,media-controller:fullscreen video{height:100%;max-height:100%}
    media-controller:not([audio]){position:relative;--media-control-transition-in:none;--media-control-transition-out:opacity 160ms ease-out;--media-control-height:17px;--media-control-padding:6px}
    media-controller:not([audio]) media-control-bar{position:absolute;bottom:0;left:0;padding:0 12px 10px;gap:0;flex-wrap:wrap;justify-content:space-between}
    media-controller:not([audio]) media-play-button{background:transparent;--media-icon-color:white;color:white}
    media-controller:not([audio]) media-time-display{font-size:11px}
    nav{bottom:9px;padding:2px;gap:0;background:#101114b8;box-shadow:none;opacity:.32;transition:opacity .16s;font-size:12px}
    nav button{height:27px;min-width:28px;padding:3px 7px}
    nav:hover,nav:focus-within,nav:active{opacity:1}
    @media(hover:none){nav{opacity:.55}}
    media-time-range,media-volume-range{--media-control-hover-background:transparent;--media-control-background:transparent;--media-range-track-height:3px;--media-range-thumb-width:9px;--media-range-thumb-height:9px;--media-preview-time-background:#101114e6}
    media-controller:not([audio]) media-control-bar{--media-control-hover-background:transparent;background:none}
    media-controller:not([audio]) media-time-range{flex:0 0 100%;--media-range-track-background:#ffffff65;filter:drop-shadow(0 1px 2px #0009);--media-time-range-buffered-color:#ffffff38}
    .controls{display:flex;align-items:center;padding:2px 5px;border-radius:24px;background:rgba(15,15,17,.72);backdrop-filter:blur(8px);color:white;--media-control-hover-background:transparent}
    .controls> :is(media-play-button,media-mute-button,media-playback-rate-button,media-fullscreen-button,media-seek-forward-button,media-seek-backward-button):hover{--media-icon-color:var(--accent-text);color:var(--accent-text)}
    .controls>*{border-radius:20px}
    .controls media-time-display{font-variant-numeric:tabular-nums;padding-inline:8px}
    @container(max-width:420px){media-controller:not([audio]) media-control-bar{padding:0 6px 6px}.controls{padding:1px 2px}}
    @container(max-width:260px){.controls media-time-display{display:none}}
    media-controller{
      --media-tooltip-distance:3px;
      --media-tooltip-background-color:#34353b;
      --media-tooltip-arrow-display:none;
      --media-tooltip-padding:3px 7px;
      --media-tooltip-filter:none;
      --media-preview-box-margin:0 0 3px;
      --media-box-arrow-display:none;
      --media-preview-time-padding:3px 7px;
    }
    media-control-bar *::part(tooltip),media-time-range::part(preview-time){
      font:500 11px/15px system-ui;color:#fff;background:#34353b;border-radius:5px;
    }
    header{display:flex;align-items:center;gap:10px;padding:9px 18px;border-bottom:1px solid color-mix(in srgb,var(--ink) 9%,transparent);color:var(--n65);font-size:12px}header button{margin-left:auto}
    article{height:min(59dvh,760px);overflow:auto;text-align:left;background:var(--n3);padding:20px clamp(14px,4vw,64px);overflow-wrap:anywhere;user-select:text}
    article>*{max-width:820px;margin-inline:auto}h1,h2{border-bottom:1px solid color-mix(in srgb,var(--ink) 13%,transparent);padding-bottom:8px;white-space:normal}pre,code{background:var(--n9);border-radius:5px;font:13px/1.65 ui-monospace,SFMono-Regular,Menlo,Consolas,"Roboto Mono",monospace}pre{padding:14px;overflow:auto}code{padding:2px 4px}pre code{padding:0}a{color:var(--accent-text)}blockquote{border-left:3px solid var(--accent);padding-left:14px;color:var(--n75)}table{border-collapse:collapse;width:100%}th,td{padding:6px 12px;border:1px solid color-mix(in srgb,var(--ink) 19%,transparent)}p{padding:0}section p{color:var(--n75)}media-controller+p{margin:0;padding:0 24px 20px;color:var(--n75)}
    </style>`
    const kind=this.dataset.kind
    if(kind==="image") this.imageView(root)
    else if(kind==="audio"||kind==="video") this.media(root,kind)
    else this.documentView(root)
  }
  disconnectedCallback(){
    this.abort.abort()
    this.shadowRoot.querySelector("audio,video")?.pause()
    this.zoom?.destroy()
    this.observer?.disconnect()
  }
  media(root,kind){
    const audio=kind==="audio"
    root.innerHTML+=`<media-controller ${audio?'audio':'autohide="2"'}>
      <${kind} slot="media" playsinline preload="metadata"></${kind}>
      <media-control-bar>
        <media-play-button></media-play-button>
        <media-seek-backward-button seekoffset="10"></media-seek-backward-button>
        <media-seek-forward-button seekoffset="10"></media-seek-forward-button>
        <media-time-range></media-time-range>
        <media-time-display showduration></media-time-display>
        <media-playback-rate-button></media-playback-rate-button>
        <media-mute-button></media-mute-button><media-volume-range></media-volume-range>
        ${audio?'':'<media-fullscreen-button></media-fullscreen-button>'}
      </media-control-bar>
    </media-controller><p hidden>Playback unavailable. Download the original to play it locally.</p>`
    if(!audio){
      const bar=root.querySelector("media-control-bar")
      const group=(...controls)=>{
        const pill=document.createElement("div")
        pill.className="controls"
        for(const name of controls) pill.append(bar.querySelector("media-"+name))
        bar.append(pill)
      }
      group("play-button","seek-backward-button","seek-forward-button","mute-button","volume-range","time-display")
      group("playback-rate-button","fullscreen-button")
    }
    const media=root.querySelector(kind)
    media.onerror=()=>root.querySelector("p").hidden=false
    media.src=this.dataset.src
    if(this.hasAttribute("data-auto")){
      media.muted=this.dataset.auto==="muted"
      media.play().catch(()=>{})
    }
  }
  imageView(root){
    root.innerHTML+=`<div class="canvas"><img draggable="false"><nav aria-label="Image controls">
      <button aria-label="Zoom out">−</button><output></output><button aria-label="Zoom in">+</button>
      <button>Fit</button><button>100%</button><button aria-label="Fullscreen">⛶</button></nav></div>`
    const img=root.querySelector("img"), box=img.parentElement
    img.alt=this.dataset.name
    const [minus,plus,fit,actual,full]=root.querySelectorAll("button")
    const zoom=this.zoom=Panzoom(img,{minScale:.25,maxScale:32,step:.24,panOnlyWhenZoomed:false})
    const ratio=()=>img.clientWidth/(img.naturalWidth||1)
    const update=()=>root.querySelector("output").value=Math.round(100*zoom.getScale()*ratio())+"%"
    img.addEventListener("panzoomchange",update)
    this.observer=new ResizeObserver(update)
    this.observer.observe(img)
    img.onload=update
    img.src=this.dataset.src
    minus.onclick=()=>zoom.zoomOut()
    plus.onclick=()=>zoom.zoomIn()
    fit.onclick=()=>zoom.reset()
    actual.onclick=()=>{zoom.pan(0,0);zoom.zoom(1/ratio())}
    img.ondblclick=()=>zoom.getScale()!==1?zoom.reset():zoom.zoom(Math.max(2,1/ratio()))
    box.addEventListener("wheel",zoom.zoomWithWheel,{passive:false})
    full.hidden=!document.fullscreenEnabled
    full.onclick=()=>document.fullscreenElement?document.exitFullscreen():box.requestFullscreen()
  }

  async documentView(root){
    root.innerHTML+='<header>Text preview</header><article>Loading…</article>'
    const article=root.querySelector("article"), bar=root.querySelector("header")
    try{
      const r=await fetch(this.dataset.src,{signal:this.abort.signal,headers:{Range:"bytes=0-524287"}})
      if(!r.ok || Number(r.headers.get("content-length"))>524288) throw Error()
      const text=await r.text()
      const truncated=Number(r.headers.get("content-range")?.split("/").pop())>524288
      const md=/\.(md|mdown|markdown)$/i.test(this.dataset.name)
      bar.textContent=(md?"Markdown":"Plain text")+(truncated?" · First 512 KB":"")
      const source=()=>{const pre=document.createElement("pre");pre.textContent=text;article.replaceChildren(pre)}
      if(!md)return source()
      const renderer=new MarkdownIt({html:false})
      renderer.disable("image")
      renderer.validateLink=url=>/^https?:\/\//i.test(url)
      const toggle=document.createElement("button")
      let formatted=false
      toggle.onclick=()=>{formatted=!formatted;if(formatted)article.innerHTML=renderer.render(text);else source();toggle.textContent=formatted?"Source":"Preview";article.scrollTop=0}
      bar.append(toggle);toggle.click()
    }catch{article.textContent="Preview unavailable. Download the original to read it."}
  }
}
customElements.define("host-reader",HostReader)

