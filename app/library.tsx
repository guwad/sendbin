"use client";
import { readerKind, fileIcon, suffix } from "./reader-kind";
import { fmt, useTransfers } from "./transfers";
import React, { useState, useEffect, useRef } from "react";
import {
  Folder,
  FolderPlus,
  Star,
  Clock,
  Images,
  FilmStrip,
  Tag,
  Trash,
  UploadSimple,
  File,
  MusicNotes,
  House,
  HardDrive,
  GearSix,
  Copy,
  ShareNetwork,
  LinkSimple,
  LockSimple,
  PencilSimple,
  CaretDown,
  ArrowLeft,
  ArrowRight,
  CaretRight,
  ArrowUp,
  MagnifyingGlass,
  GridFour,
  List,
  DotsThree,
  DownloadSimple,
  X,
  Sidebar,
  Check,
} from "@phosphor-icons/react";
import { PLAYER } from "./assets";
import { useBrand } from "./branding";
import { Logo } from "./logo";
import { PRESETS, presetOf, showTheme, type Theme } from "./theme";
import { HomeView } from "./home-view";
import { SortMenu } from "./sort-menu";
import { LayoutMenu, initial, type Layout } from "./layout-menu";
import { Choices, UploadDialog, type Options } from "./upload-dialog";
import ProfileMenu from "./settings";
import { Dialog } from "@base-ui/react/dialog";

type Item = {
  domain?: string;
  embedMode?: string;
  legacyName?: string;
  tags?: string[];
  share?: string;
  shareExpiresAt?: number;
  embed?: {
    title?: string;
    description?: string;
    color?: string;
    media?: boolean;
  };
  blob?: string;
  id: string;
  name: string;
  type: string;
  size: number;
  parent: string;
  star?: boolean;
  trash?: boolean;
  time: number;
};
function cardType(file: Item) {
  const ext = file.name.match(/\.([a-z0-9]{1,8})$/i)?.[1];
  if (file.type === "application/octet-stream")
    return ext ? ext.toUpperCase() : "File";
  return (
    (
      {
        "text/plain": "Text",
        "audio/mpeg": "MP3",
        "image/jpeg": "JPEG",
      } as Record<string, string>
    )[file.type] || file.type.split("/").pop()?.toUpperCase()
  );
}
function FileThumb({
  file,
  fallback,
}: {
  file: Item;
  fallback: React.ReactNode;
}) {
  const [failed, setFailed] = useState(false);
  return failed ? (
    <>{fallback}</>
  ) : (
    <img
      loading="lazy"
      draggable={false}
      alt=""
      src={src(file) + "&thumb=1"}
      onError={() => setFailed(true)}
    />
  );
}
function loadViewer() {
  if (document.querySelector('script[src="' + PLAYER + '"]')) return;
  const script = document.createElement("script");
  script.src = PLAYER;
  document.head.append(script);
}
const collator = new Intl.Collator(undefined, { numeric: true });
const api = "/api/library",
  src = (f: Item) => api + "?id=" + f.id,
  folder = (f: Item) => f.type === "folder";
const places = [
  ["home", "Home", House],
  ["root", "All files", HardDrive],
  ["recent", "Recent", Clock],
  ["star", "Favorites", Star],
  ["image", "Images", Images],
  ["video", "Videos", FilmStrip],
  ["audio", "Audio", MusicNotes],
  ["trash", "Trash", Trash],
] as const;
const headers = { "x-host-ui": "1" };
export default function Library({
  domains,
  raw,
  chunk,
  limits,
  profile,
  providers,
  theme,
}: {
  theme: Theme;
  profile: { name: string; demo: boolean; admin: boolean; picture?: string; reports?: number; waiting?: number; source?: string };
  domains: string[];
  raw: boolean;
  chunk: number;
  limits: { bytes: number; files: number };
  providers: string[];
}) {
  const [items, set] = useState<Item[]>([]),
    [split, divide] = useState(false),
    [active, focus] = useState(0),
    [paths, change] = useState(["root", "root"]),
    [list, view] = useState<Layout[]>(["Grid", "Details"]),
    [options, update] = useState(initial),
    [q, search] = useState(""),
    [selected, pick] = useState<string[]>([]),
    [zoom, scale] = useState(138),
    [hide, toggle] = useState(false),
    [preview, show] = useState<Item | null>(null),
    [menu, pop] = useState<{ x: number; y: number; f?: Item } | null>(null),
    [msg, tell] = useState(""),
    [order, sort] = useState("Newest"),
    [task, dialog] = useState<{
      action: "rename" | "folder" | "move" | "tags";
      ids: string[];
      value: string;
    } | null>(null),
    [busy, saving] = useState(false),
    [issue, warn] = useState("");
  const ours = useBrand();
  const [rawDefault, setRaw] = useState(raw);
  useEffect(() => {
    function changed(e: Event) {
      setRaw(!(e as CustomEvent).detail);
    }
    window.addEventListener("embed-setting", changed);
    return () => window.removeEventListener("embed-setting", changed);
  }, []);
  const [pending, stage] = useState<{ files: File[]; opts: Options } | null>(
      null,
    ),
    box = useRef<HTMLInputElement>(null),
    past = useRef<string[][]>([[], []]),
    future = useRef<string[][]>([[], []]);
  const settingsRef = useRef<() => void>(null);
  const used = React.useMemo(
    () =>
      Array.from(
        new Map(
          items.filter((f) => !folder(f)).map((f) => [f.blob || f.id, f.size]),
        ).values(),
      ).reduce((a, b) => a + b, 0),
    [items],
  );
  const fileCount = React.useMemo(() => items.filter((f) => !folder(f)).length, [items]);
  const byId = React.useMemo(
    () => new Map(items.map((f) => [f.id, f])),
    [items],
  );
  const chosen = new Set(selected);
  const [pages, page] = useState([0, 0]);
  const [multi, selectMode] = useState(false);
  const here = paths[active],
    find = (id: string) => byId.get(id),
    name = (id: string) =>
      (id.startsWith("tag:") ? "#" + id.slice(4) : undefined) ||
      places.find((p) => p[0] === id)?.[1] || find(id)?.name || "All files";
  /** The folders around a folder, outermost first. */
  function above(id: string) {
    const found: Item[] = [];
    for (let f = find(find(id)?.parent ?? ""); f && found.length < 20 && !found.includes(f); f = find(f.parent)) found.unshift(f);
    return found.slice(-3);
  }
  function reset() {
    selectMode(false);
    search("");
    pick([]);
    pop(null);
  }
  function go(id: string, i = active, remember = true) {
    if (remember && id !== paths[i]) {
      past.current[i].push(paths[i]);
      future.current[i] = [];
    }
    page((old) => old.map((x, j) => (j === i ? 0 : x)));
    change(paths.map((p, j) => (j === i ? id : p)));
    focus(i);
    reset();
    if (innerWidth < 720) toggle(true);
  }
  function historyNav(i: number, back: boolean) {
    const a = back ? past : future,
      b = back ? future : past,
      t = a.current[i].pop();
    if (t) {
      b.current[i].push(paths[i]);
      go(t, i, false);
    }
  }
  const revision = useRef("");
  const loaded = useRef(0);
  const known = () => (revision.current ? "?revision=" + revision.current : "");
  /** Takes over a whole list, or only the changes since the last one. */
  async function receive(r: Response): Promise<Item[]> {
    const next = r.headers.get("x-host-revision") || "";
    if (!r.headers.has("x-host-delta")) {
      const data = await r.text();
      const list: Item[] = JSON.parse(data);
      if (Number(next) < Number(revision.current)) return list;
      revision.current = next;
      set((old) => (!next && JSON.stringify(old) === data ? old : list));
      return list;
    }
    const { items: changed, removed }: { items: Item[]; removed: string[] } = await r.json();
    // A newer answer came in first. This one could only put old names and places back.
    if (Number(next) < Number(revision.current)) return changed;
    revision.current = next;
    if (changed.length || removed.length)
      set((old) => {
        const fresh = new Map(changed.map((f) => [f.id, f]));
        const gone = new Set(removed);
        const kept = old.filter((f) => !gone.has(f.id)).map((f) => {
          const now = fresh.get(f.id);
          fresh.delete(f.id);
          return now ?? f;
        });
        return [...fresh.values(), ...kept];
      });
    return changed;
  }
  async function refresh() {
    // After a long break the server may not remember every deletion any more.
    if (Date.now() - loaded.current > 86400000) revision.current = "";
    const r = await fetch(api + known());
    if (r.ok) loaded.current = Date.now();
    if (r.status === 200) await receive(r);
  }
  async function purge(ids?: string[]) {
    const label = !ids ? "everything in Trash"
      : ids.length === 1 ? find(ids[0])?.name : ids.length + " items";
    if (!window.confirm("Permanently delete " + label + "? Folders take everything inside them. This cannot be undone.")) return;
    await edit("purge", ids ?? [], ids ? undefined : "all");
  }
  const allTags = React.useMemo(
    () => [...new Set(items.filter((f) => !f.trash).flatMap((f) => f.tags ?? []))].sort(collator.compare),
    [items],
  );
  async function edit(action: string, ids: string[], value?: string | string[]) {
    if (
      action === "trash" &&
      ids.some((id) => !find(id)?.trash) &&
      (options.warn ||
        ids.length > 1 ||
        ids.some((id) => find(id)?.type === "folder")) &&
      !window.confirm(
        "Move " +
          (ids.length === 1 ? find(ids[0])?.name : ids.length + " items") +
          " to Trash?",
      )
    )
      return;
    const r = await fetch(api + known(), {
      method: "PATCH",
      headers,
      body: JSON.stringify({ action, ids, value }),
    });
    if (!r.ok) return tell(r.status === 415 ? "This file type is not allowed." : "That change could not be made.");
    const updated = await receive(r);
    if (action === "publish") {
      const link = updated.find((f) => f.id === ids[0])?.share;
      if (link) {
        const f = updated.find((f) => f.id === ids[0]);
        await copyText(
          fileLink(f!),
        );
      }
    }
    reset();
    return true;
  }
  function ask(f?: Item) {
    warn("");
    dialog(
      f
        ? { action: "rename", ids: [f.id], value: f.name }
        : { action: "folder", ids: [dest(here)], value: "" },
    );
  }
  function move() {
    warn("");
    dialog({ action: "move", ids: selected, value: "root" });
  }
  function pathLabel(f: Item): string | null {
    if (f.trash || task?.ids.includes(f.id)) return null;
    const parent = find(f.parent);
    const path = parent ? pathLabel(parent) : "All files";
    return path ? path + " / " + f.name : null;
  }
  const dest = (id: string) => (find(id)?.type === "folder" ? id : "root");
  const { upload: enqueue, panel } = useTransfers(refresh, chunk);
  const defaultDomain = domains.includes(options.domain) ? options.domain : "";
  function fileLink(item: Item, raw = !!item.legacyName || item.embedMode === "none") {
    if (item.legacyName)
      return location.origin + (raw ? "/raw/" : "/u/") + encodeURIComponent(item.legacyName);
    return linkOrigin() + (raw ? "/raw/" : "/s/") + item.share + (folder(item) ? "" : suffix(item.name));
  }
  function linkOrigin() {
    if (defaultDomain)
      return (
        (defaultDomain === location.host ? location.protocol : "https:") +
        "//" +
        defaultDomain
      );
    return location.origin;
  }
  function upload(
    files: FileList | File[],
    to = here,
    behavior = options.drop,
  ) {
    if (behavior === "Ignore") return;
    const opts = {
      parent: dest(to),
      favorite: to === "star" ? "1" : undefined,
      domain: defaultDomain === domains[0] ? "" : defaultDomain,
    };
    if (behavior === "Instant") enqueue(files, opts.parent, false, opts);
    else stage({ files: Array.from(files), opts });
  }
  /** Lists that were already worked out. They only change with the files. */
  const lists = React.useMemo(() => {
    const inTrash = new Map<string, boolean>();
    const hidden = (id: string, seen = 0): boolean => {
      const known = inTrash.get(id);
      if (known !== undefined) return known;
      const f = byId.get(id);
      const result = !!f && (!!f.trash || (seen < 100 && hidden(f.parent, seen + 1)));
      inTrash.set(id, result);
      return result;
    };
    return { hidden, words: new Map<string, string>(), done: new Map<string, Item[]>() };
  }, [items, byId]);
  function visible(p: string, query=q) {
    const key = JSON.stringify([p, query, order]);
    const ready = lists.done.get(key);
    if (ready) return ready;
    const list = work(p, query);
    // Every letter of a search makes a list, so only the latest few are kept.
    if (lists.done.size >= 8) lists.done.delete(lists.done.keys().next().value!);
    lists.done.set(key, list);
    return list;
  }
  function work(p: string, query: string) {
    const wanted = query.toLowerCase();
    return items
      .filter((f) => {
        if (p === "trash")
          return f.trash && f.name.toLowerCase().includes(wanted);
        if (f.trash || lists.hidden(f.parent)) return false;
        if (query) {
          let words = lists.words.get(f.id);
          if (words === undefined) lists.words.set(f.id, (words = [f.name, ...(f.tags ?? [])].join("\n").toLowerCase()));
          return words.includes(wanted);
        }
        if (p.startsWith("tag:")) return !!f.tags?.includes(p.slice(4));
        if (p === "star") return f.star;
        if (p === "recent") return !folder(f);
        if (["image", "video", "audio"].includes(p))
          return f.type.startsWith(p + "/");
        return f.parent === p;
      })
      .sort(
        (a, b) =>
          Number(folder(b)) - Number(folder(a)) ||
          (p === "recent" && !query
            ? b.time - a.time
            : order === "Reverse"
              ? collator.compare(b.name, a.name)
              : order === "Smallest"
                ? a.size - b.size
                : order === "Largest"
                  ? b.size - a.size
                  : order === "Oldest"
                    ? a.time - b.time
                    : order === "Newest"
                      ? b.time - a.time
                      : collator.compare(a.name, b.name)),
      );
  }
  function open(f: Item, i = active) {
    if (f.trash) return;
    if (folder(f)) go(f.id, i);
    else if (options.viewer !== "Disabled") show(f);
    else {
      pick([f.id]);
      tell("Previews are disabled in Dashboard settings.");
      setTimeout(() => tell(""), 2200);
    }
  }
  useEffect(() => {
    const url = new URL(location.href);
    let startHome = false;
    try {
      const prefs = JSON.parse(localStorage.getItem("host-view") || "null");
      if (prefs) {
        // Older views saved Name even when the sort menu was never used.
        if (prefs.order && (prefs.order !== "Name" || prefs.sortVersion === 2)) {
          sort(prefs.order);
        }
        scale(prefs.zoom);
        view(
          prefs.list.map((v: Layout | boolean) =>
            typeof v === "boolean"
              ? v
                ? "Details"
                : "Grid"
              : v === "Columns"
                ? "Details"
                : v,
          ),
        );
        const { theme: chosen, ...options } = prefs.options ?? {};
        update({ ...initial, ...options });
        // Themes used to be remembered by the browser only. This brings an old choice along once.
        if (PRESETS[chosen] && chosen !== "Midnight" && presetOf(theme) === "Midnight") {
          showTheme(PRESETS[chosen]);
          void fetch("/api/theme", {
            method: "PUT",
            headers: { ...headers, "content-type": "application/json" },
            body: JSON.stringify({ theme: PRESETS[chosen] }),
          }).catch(() => {});
        }
        startHome = prefs.options?.start === "Home";
        if (innerWidth >= 720) divide(!!prefs.split);
      }
    } catch {}

    const narrow = matchMedia("(max-width:719px)");
    function resize() {
      toggle(narrow.matches);
      if (narrow.matches) {
        divide(false);
        focus(0);
        pick([]);
      } else selectMode(false);
    }
    resize();
    narrow.addEventListener("change", resize);
    if (url.searchParams.get("path"))
      change([url.searchParams.get("path")!, "root"]);
    else if (startHome) change(["home", "root"]);
    void refresh().catch(() => {});
    // A tab in the background does not ask. It catches up as soon as somebody looks at it.
    const check = () => { if (!document.hidden) void refresh().catch(() => {}); };
    const timer = setInterval(check, 3500);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
      narrow.removeEventListener("change", resize);
    };
  }, []);
  const [quick,setQuick]=useState(false),[term,setTerm]=useState(""),[cursor,setCursor]=useState(0)
  const hits=quick?visible("recent",term).slice(0,7):[]
  function quickFind(){pop(null);setTerm(q);setCursor(0);setQuick(true)}
  function chooseHit(f:Item){setQuick(false); if(!folder(f)){go(f.parent,active)} open(f)}

  useEffect(() => {
    function focusSearch(e: KeyboardEvent) {
      const shortcut =
        (e.ctrlKey || e.metaKey) &&
        (e.key.toLowerCase() === "k" || e.code === "KeyK");
      const slash =
        e.key === "/" &&
        !e.ctrlKey &&
        !e.metaKey &&
        !(
          e.target instanceof HTMLElement &&
          e.target.closest("input,textarea,select,[contenteditable]")
        );
      if (
        !(shortcut || slash) ||
        e.altKey ||
        pending ||
        task ||
        preview ||
        document.querySelector(".settings,.profile,.layouts")
      )
        return;
      e.preventDefault();
      quickFind();
    }
    function key(e: KeyboardEvent) { if(quick)return;
      if (menu) {
        if (e.key === "Escape") pop(null);
        return;
      }
      if (
        pending ||
        task ||
        document.querySelector(".settings,.profile,.layouts")
      )
        return;
      if (preview) {
        if (!(
          e.target instanceof HTMLVideoElement ||
          e.target instanceof HTMLAudioElement
        )) {
          if (e.key === "ArrowRight") step(1);
          if (e.key === "ArrowLeft") step(-1);
        }
        return;
      }
      if (e.target instanceof HTMLSelectElement) return;

      if (e.key === "Escape") {
        reset();
        box.current?.blur();
      }
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLButtonElement ||
        e.target instanceof HTMLAnchorElement ||
        e.defaultPrevented
      )
        return;
      const f = find(selected[0]);
      if (e.ctrlKey && e.key === "a") {
        e.preventDefault();
        pick(visible(here).map((f) => f.id));
      }
      if (!f) return;
      if (e.key === "F2") ask(f);
      if (e.key === "Delete") {
        if (here === "trash") void purge(selected);
        else edit("trash", selected);
      }
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        open(f);
      }
    }
    function paste(e: ClipboardEvent) {
      if (pending || task || preview || document.querySelector(".settings"))
        return;
      if (
        (e.target instanceof Element &&
          e.target.closest("input,textarea,[contenteditable]")) ||
        options.paste === "Ignore"
      )
        return;
      const data = e.clipboardData;
      if (!data) return;
      if (data.files.length) {
        e.preventDefault();
        upload(data.files, here, options.paste);
        return;
      }
      const text = data.getData("text/plain");
      if (text) {
        e.preventDefault();
        upload(
          [
            new window.File([text], "Clipboard-" + Date.now() + ".txt", {
              type: "text/plain",
            }),
          ],
          here,
          options.paste,
        );
      }
    }
    window.addEventListener("keydown", focusSearch, true);
    window.addEventListener("keydown", key);
    window.addEventListener("paste", paste);
    return () => {
      window.removeEventListener("keydown", focusSearch, true);
      window.removeEventListener("keydown", key);
      window.removeEventListener("paste", paste);
    };
  });
  useEffect(() => {
    const persist = () => {
      try {
        localStorage.setItem(
          "host-view",
          JSON.stringify({ list, order, sortVersion: 2, zoom, options, split }),
        );
      } catch {}
    };
    window.addEventListener("pagehide", persist);
    return () => window.removeEventListener("pagehide", persist);
  }, [list, order, zoom, options, split]);
  function layoutFor(p: string, i: number, all: Item[]) {
    return options.adaptive
      ? all.length && all.every((f) => f.type.startsWith("image/"))
        ? "Photos"
        : all.length > 50
          ? "Details"
          : "Grid"
      : list[i];
  }
  function month(f: Item) {
    return /^(image|video)\//.test(f.type)
      ? new Date(f.time).toLocaleDateString(undefined, {
          year: "numeric",
          month: "long",
        })
      : "Other items";
  }
  function ordered(p: string, i: number) {
    const files = visible(p);
    if (layoutFor(p, i, files) !== "Photos") return files;
    const key = JSON.stringify(["photos", p, q, order]);
    const ready = lists.done.get(key);
    if (ready) return ready;
    // Grouped by number, because writing out a date for every file is slow.
    const groups = new Map<number, Item[]>();
    const rest: Item[] = [];
    for (const f of files) {
      if (!/^(image|video)\//.test(f.type)) {
        rest.push(f);
        continue;
      }
      const day = new Date(f.time);
      const group = day.getFullYear() * 12 + day.getMonth();
      if (!groups.has(group)) groups.set(group, []);
      groups.get(group)!.push(f);
    }
    const list = [...Array.from(groups.values()).flat(), ...rest];
    lists.done.set(key, list);
    return list;
  }
  const gallery = preview
    ? (here === "home" ? visible("recent") : ordered(here, active)).filter((f) => !folder(f) && !f.trash)
    : [];
  const at = gallery.findIndex((f) => f.id === preview?.id);
  function step(delta: number) {
    if (gallery.length)
      show(gallery[(at + delta + gallery.length) % gallery.length]);
  }
  const dragged = useRef<string[]>([]);
  function notifyDrop(message: string) {
    tell(message);
    setTimeout(() => tell(""), 2200);
  }
  async function drop(e: React.DragEvent, to: string, shortcut = false) {
    e.preventDefault();
    e.stopPropagation();
    const ids = dragged.current;
    dragged.current = [];
    if (e.dataTransfer.files.length) {
      if (to === "trash") return;
      upload(e.dataTransfer.files, to);
      return;
    }
    if (!ids.length || !e.dataTransfer.types.includes("host")) return;
    if (shortcut && to === "trash") {
      await edit("trash", ids);
      return;
    }
    if (shortcut && to === "star") {
      const fresh = ids.filter((id) => !find(id)?.star);
      if (!fresh.length) return notifyDrop("Already in Favorites");
      if (await edit("star", fresh)) notifyDrop("Added to Favorites");
      return;
    }
    if (dest(to) !== to) return;
    if (ids.includes(to)) return;
    const moving = ids.filter((id) => find(id)?.parent !== to);
    if (!moving.length) return notifyDrop("Already in " + name(to));
    if (await edit("move", moving, to)) notifyDrop("Moved to " + name(to));
  }
  function destination(to: string) {
    return {
      onDragOver(e: React.DragEvent<HTMLElement>) {
        e.preventDefault();
        e.stopPropagation();
        const internal = dragged.current.length > 0;
        const accepts = internal
          ? !dragged.current.includes(to) &&
            (dest(to) === to || to === "star" || to === "trash")
          : e.dataTransfer.types.includes("Files") &&
            to !== "trash" &&
            options.drop !== "Ignore";
        e.dataTransfer.dropEffect = accepts
          ? internal && to !== "star"
            ? "move"
            : "copy"
          : "none";
        e.currentTarget.classList.toggle("dropTarget", accepts);
      },
      onDragLeave(e: React.DragEvent<HTMLElement>) {
        if (!(
          e.relatedTarget instanceof Node &&
          e.currentTarget.contains(e.relatedTarget)
        ))
          e.currentTarget.classList.remove("dropTarget");
      },
      onDrop(e: React.DragEvent<HTMLElement>) {
        e.currentTarget.classList.remove("dropTarget");
        void drop(e, to, true);
      },
    };
  }
  const target = menu?.f;
  const hold = useRef<ReturnType<typeof setTimeout> | null>(null),
    suppress = useRef(0);
  function cancelHold() {
    if (hold.current) clearTimeout(hold.current);
  }
  function openActions(x: number, y: number, i: number, f?: Item) {
    focus(i);
    if (!f) pick([]);
    else if (active !== i || !chosen.has(f.id)) pick([f.id]);
    pop({ x, y, f });
  }
  function chooseFiles(privateOnly = false, destination = here) {
    stage({
      files: [],
      opts: {
        parent: dest(destination),
        domain: defaultDomain === domains[0] ? "" : defaultDomain,
        visibility: privateOnly ? "private" : undefined,
      },
    });
  }
  async function copyText(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      tell("Copied to clipboard");
    } catch {
      tell("Clipboard unavailable");
    }
    setTimeout(() => tell(""), 2200);
  }

  const choices = React.useMemo(
    () => ({ folders: items.filter((f) => folder(f) && !f.trash), domains, raw: rawDefault }),
    [items, domains, rawDefault],
  );
  // The viewer is large. It loads once the page is quiet, or right away when somebody opens a file.
  useEffect(() => {
    if (preview) return loadViewer();
    const timer = setTimeout(loadViewer, 4000);
    return () => clearTimeout(timer);
  }, [preview]);

  return (
    <Choices.Provider value={choices}>
      {" "}
      {pending && (
        <UploadDialog
          initial={pending}
          close={() => stage(null)}
          send={(files, o) =>
            enqueue(files, o.parent || "root", o.visibility === "private", o)
          }
        />
      )}
      <div
        className={"app " + "explorer " + (hide ? "hide" : "")}
        onClick={() => pop(null)}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => drop(e, here)}
      >
        <aside>
          <strong>
            <Logo />
            <span className="brandName" title={ours.name}>{ours.name}</span>
            <button className="mobile" aria-label="Close sidebar" onClick={() => toggle(true)}>
              <X />
            </button>
          </strong>
          <div className="locations">
            {places
              .filter(([id]) => id !== "trash")
              .map(([id, label, Icon], i) => (
                <div key={id}>
                  {i === 4 && <small>MEDIA</small>}
                  <button
                    className={id === here ? "on" : ""}
                    onClick={() => go(id)}
                    {...destination(id)}
                  >
                    <Icon />
                    {label}
                  </button>
                </div>
              ))}
            <small>
              FOLDERS{" "}
              <button title="New folder" onClick={() => ask()}>
                <FolderPlus />
              </button>
            </small>
            {items
              .filter((f) => folder(f) && !f.trash && f.parent === "root")
              .map((f) => (
                <button
                  key={f.id}
                  className={here === f.id ? "on" : ""}
                  onClick={() => go(f.id)}
                  {...destination(f.id)}
                >
                  <Folder weight="duotone" />
                  <span className="foldername" title={f.name}>
                    {f.name}
                  </span>
                </button>
              ))}
            {allTags.length > 0 && <small>TAGS</small>}
            {allTags.map((tag) => (
              <button key={tag} className={here === "tag:" + tag ? "on" : ""} onClick={() => go("tag:" + tag)}>
                <Tag />
                <span className="foldername" title={tag}>{tag}</span>
              </button>
            ))}
          </div>
          <div className="bottom">
            <button className={limits.bytes ? "sideUpload limited" : "sideUpload"} onClick={() => chooseFiles()}>
              <UploadSimple />
              Upload<em title={limits.files ? fileCount + " of " + limits.files + " files" : undefined}>
                {fmt(used)}{limits.bytes ? " of " + fmt(limits.bytes) : " used"}
              </em>
            </button>
            <button
              className={here === "trash" ? "on" : ""}
              onClick={() => go("trash")}
              {...destination("trash")}
            >
              <Trash />
              Trash
            </button>
            <button onClick={() => settingsRef.current?.()}>
              <GearSix />
              Settings
            </button>
          </div>
        </aside>
        <main>
          <header>
            <button
              className="mobile quickUpload"
              title="Upload"
              onClick={() => chooseFiles()}
            >
              <UploadSimple />
            </button>
            <button title="Sidebar" onClick={() => toggle(!hide)}>
              <Sidebar />
            </button>
            <label>
              <MagnifyingGlass />
              <input
                ref={box}
                placeholder="Search files"
                aria-label="Search files"
                aria-keyshortcuts="Control+k Meta+k /"
                value={q}
                onChange={(e) => {
                  search(e.target.value);
                  pick([]);
                  page([0, 0]);
                }}
              />
              <kbd
                title="Focus search (Ctrl+K or /)"
                onClick={(e) => {e.preventDefault();quickFind()}}
              >
                Ctrl K
              </kbd>
            </label>
            <ProfileMenu
              domains={domains}
              settingsRef={settingsRef}
              view={options}
              changeView={update}
              profile={profile}
              theme={theme}
              providers={providers}
            />
          </header>
          <div
            className={"bar" + (multi || selected.length ? " selecting" : "")}
          >
            <h2>{q ? "Search" : name(here)}</h2>
            {(here !== "home" || q) && <button
              className="mobile selectMode"
              onClick={() => {
                selectMode(!multi && !selected.length);
                pick([]);
              }}
            >
              {multi || selected.length ? "Done" : "Select"}
            </button>}
            {selected.length > 0 && (
              <>
                {here !== "trash" && (
                  <button title="Move to" onClick={move}>
                    <Folder />
                  </button>
                )}
                <button title="Favorite" onClick={() => edit("star", selected)}>
                  <Star />
                </button>
                <button
                  title={here === "trash" ? "Restore" : "Trash"}
                  onClick={() => edit("trash", selected)}
                >
                  {here === "trash" ? "Restore" : <Trash />}
                </button>
                {here === "trash" && (
                  <button onClick={() => purge(selected)}>Delete forever</button>
                )}
              </>
            )}
            {here === "trash" && !selected.length && items.some((f) => f.trash) && (
              <button onClick={() => purge()}>Empty Trash</button>
            )}
            {((here !== "recent" && here !== "home") || q) && (
              <SortMenu
                order={order}
                change={(v) => {
                  sort(v);
                  page([0, 0]);
                }}
              />
            )}
            {(here !== "home" || q) && <LayoutMenu
              mode={list[active]}
              choose={(v) => {
                view(list.map((l, j) => (active === j ? v : l)));
                update({ ...options, adaptive: false });
              }}
              zoom={zoom}
              scale={scale}
              options={options}
              update={update}
              split={split}
              divide={(v) => {
                divide(v);
                focus(0);
                reset();
              }}
            />}
          </div>
          <div className="panes">
            {paths.slice(0, split ? 2 : 1).map((p, i) => {
              const all = ordered(p, i),
                count = Math.ceil(all.length / 120),
                current = Math.min(pages[i], Math.max(0, count - 1)),
                rows = all.slice(current * 120, current * 120 + 120),
                mode = layoutFor(p, i, all),
                grid = mode === "Grid" || mode === "Photos";
              return (
                <section
                  key={i}
                  className={split && active === i ? "active" : ""}
                  onMouseDown={() => {
                    if (active !== i) {
                      focus(i);
                      pick([]);
                    }
                  }}
                  onDrop={(e) => drop(e, p)}
                >
                  {
                    <nav>
                      <button title="Back" onClick={() => historyNav(i, true)}>
                        <ArrowLeft />
                      </button>
                      <button
                        title="Forward"
                        onClick={() => historyNav(i, false)}
                      >
                        <ArrowRight />
                      </button>
                      <button
                        title="Up"
                        {...destination(find(p)?.parent || "root")}
                        onClick={() => go(find(p)?.parent || "root", i)}
                      >
                        <ArrowUp />
                      </button>
                      <button
                        title="All files"
                        {...destination("root")}
                        onClick={() => go("root", i)}
                      >
                        <HardDrive />
                      </button>
                      {above(p).map((f) => (
                        <React.Fragment key={f.id}>
                          <CaretRight className="crumb" />
                          <button className="crumb" title={f.name} {...destination(f.id)} onClick={() => go(f.id, i)}>
                            <span>{f.name}</span>
                          </button>
                        </React.Fragment>
                      ))}
                      <CaretRight />
                      <span className="crumbHere">{name(p)}</span>
                    </nav>
                  }
                  <div
                    key={JSON.stringify([current, p, q, order, mode])}
                    className={"scroll display" + mode}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      cancelHold();
                      if (!(e.target as Element).closest("article"))
                        openActions(e.clientX, e.clientY, i);
                    }}
                    onPointerDown={(e) => {
                      cancelHold();
                      if (
                        e.pointerType === "mouse" ||
                        (e.target as Element).closest("button")
                      )
                        return;
                      const a = (e.target as Element).closest("article");
                      const f = a ? find(a.dataset.id!) : undefined;
                      const { clientX: x, clientY: y } = e;
                      hold.current = setTimeout(() => {
                        suppress.current = Date.now() + 700;
                        openActions(x, y, i, f);
                      }, 500);
                    }}
                    onPointerMove={(e) => {
                      if (Math.abs(e.movementX) + Math.abs(e.movementY) > 6)
                        cancelHold();
                    }}
                    onPointerUp={cancelHold}
                    onPointerCancel={cancelHold}
                    onScroll={cancelHold}
                    onClickCapture={(e) => {
                      if (Date.now() < suppress.current) {
                        e.preventDefault();
                        e.stopPropagation();
                      }
                    }}
                    onClick={() => pick([])}
                  >
                    {p === "home" && !q ? (
                      <HomeView
                        files={visible("recent", "")}
                        pinned={visible("star", "")}
                        demo={profile.demo}
                        size={fmt}
                        open={(id) => open(find(id)!, i)}
                        go={(place) => go(place, i)}
                        menu={(e, id) => {
                          e.preventDefault();
                          e.stopPropagation();
                          cancelHold();
                          openActions(e.clientX, e.clientY, i, find(id));
                        }}
                        thumb={(id) => {
                          const f = find(id)!;
                          const Icon = f.type.startsWith("audio") ? MusicNotes
                            : f.type.startsWith("video") ? FilmStrip : File;
                          return options.viewer !== "Disabled" && options.thumbnails && /^(image|video)\//.test(f.type)
                            ? <FileThumb file={f} fallback={<Icon weight="duotone" />} />
                            : <Icon weight="duotone" />;
                        }}
                      />
                    ) : !rows.length && (
                      <div className="empty">
                        {q ? (
                          <MagnifyingGlass />
                        ) : p === "trash" ? (
                          <Trash />
                        ) : p === "star" ? (
                          <Star />
                        ) : (
                          <Folder weight="duotone" />
                        )}
                        <strong>
                          {q
                            ? "No matching files"
                            : p === "trash"
                              ? "Trash is empty"
                              : p === "star"
                                ? "No favorites yet"
                                : p === "root"
                                  ? "Your library is empty"
                                  : find(p)?.type === "folder"
                                    ? "This folder is empty"
                                    : "No " + name(p).toLowerCase() + " yet"}
                        </strong>
                        {q ? (
                          <button onClick={() => search("")}>
                            Clear search
                          </button>
                        ) : p === "trash" ? (
                          <span>Removed files will appear here.</span>
                        ) : p === "star" ? (
                          <button onClick={() => go("root", i)}>
                            Browse files
                          </button>
                        ) : (
                          <>
                            <span>
                              {options.drop !== "Ignore" &&
                              options.paste !== "Ignore"
                                ? "Drop files here or paste from your clipboard."
                                : options.drop !== "Ignore"
                                  ? "Drop files here to upload."
                                  : options.paste !== "Ignore"
                                    ? "Paste from your clipboard or choose files."
                                    : "Choose files to upload."}
                            </span>
                            <button
                              onClick={() => {
                                focus(i);
                                chooseFiles(false, p);
                              }}
                            >
                              <UploadSimple />
                              Choose files
                            </button>
                          </>
                        )}
                      </div>
                    )}

                    <div
                      className={grid ? "grid" : "rows"}

                      style={
                        {
                          "--zoom": zoom + "px",
                        } as React.CSSProperties
                      }
                    >
                      {rows.map((f, n) => {
                        const dir = folder(f),
                          sel = active === i && chosen.has(f.id),
                          Icon = dir
                            ? Folder
                            : f.type.startsWith("audio")
                              ? MusicNotes
                              : f.type.startsWith("video")
                                ? FilmStrip
                                : File;
                        function context(e: React.MouseEvent) {
                          e.preventDefault();
                          e.stopPropagation();
                          cancelHold();
                          openActions(e.clientX, e.clientY, i, f);
                        }
                        return (
                          <React.Fragment key={f.id}>
                            {mode === "Photos" &&
                              (n === 0 || month(rows[n - 1]) !== month(f)) && (
                                <h4>{month(f)}</h4>
                              )}
                            <article
                              data-id={f.id}
                              draggable={!f.trash}
                              tabIndex={
                                n === 0 || selected[0] === f.id ? 0 : -1
                              }
                              onKeyDown={(e) => {
                                if (
                                  e.target !== e.currentTarget ||
                                  e.altKey ||
                                  e.metaKey ||
                                  e.ctrlKey
                                )
                                  return;
                                if (e.key === "Enter" || e.key === " ") {
                                  e.preventDefault();
                                  open(f, i);
                                  return;
                                }
                                const container =
                                  e.currentTarget.parentElement!;
                                const cols =
                                  grid || mode === "Cards" || mode === "List"
                                    ? getComputedStyle(
                                        container,
                                      ).gridTemplateColumns.split(" ").length
                                    : 1;
                                const next = (
                                  {
                                    ArrowLeft: n - 1,
                                    ArrowRight: n + 1,
                                    ArrowUp: n - cols,
                                    ArrowDown: n + cols,
                                    Home: 0,
                                    End: rows.length - 1,
                                  } as Record<string, number>
                                )[e.key];
                                if (next === undefined) return;
                                e.preventDefault();
                                if (!rows[next]) return;
                                const anchor = e.shiftKey
                                  ? rows.findIndex(
                                      (row) => row.id === selected[0],
                                    )
                                  : next;
                                const start = anchor < 0 ? n : anchor;
                                const range = rows.slice(
                                  Math.min(start, next),
                                  Math.max(start, next) + 1,
                                );
                                focus(i);
                                pop(null);
                                pick(
                                  (start > next ? range.reverse() : range).map(
                                    (row) => row.id,
                                  ),
                                );
                                container
                                  .querySelectorAll("article")
                                  [next]?.focus();
                              }}
                              className={
                                (dir ? "folder " : "") + (sel ? "chosen" : "")
                              }
                              onDragStart={(e) => {
                                dragged.current = sel ? selected : [f.id];
                                e.dataTransfer.effectAllowed = "copyMove";
                                e.dataTransfer.setData(
                                  "host",
                                  JSON.stringify(dragged.current),
                                );
                              }}
                              onDragEnd={() => {
                                dragged.current = [];
                                document
                                  .querySelectorAll(".explorer .dropTarget")
                                  .forEach((el) =>
                                    el.classList.remove("dropTarget"),
                                  );
                              }}
                              {...(dir ? destination(f.id) : {})}
                              onContextMenu={context}
                              onClick={(e) => {
                                e.stopPropagation();
                                pop(null);
                                focus(i);
                                if (e.shiftKey && selected.length) {
                                  const a = Math.max(
                                    0,
                                    rows.findIndex((r) => r.id === selected[0]),
                                  );
                                  pick(
                                    rows
                                      .slice(Math.min(a, n), Math.max(a, n) + 1)
                                      .map((r) => r.id),
                                  );
                                } else if (multi || e.ctrlKey || e.metaKey)
                                  pick(
                                    sel
                                      ? selected.filter((x) => x !== f.id)
                                      : [...selected, f.id],
                                  );
                                else if (matchMedia("(pointer:fine)").matches)
                                  pick([f.id]);
                                else open(f, i);
                              }}
                              onDoubleClick={() => {
                                open(f, i);
                              }}
                            >
                              <div
                                className="thumb"
                                style={
                                  dir
                                    ? {
                                        color: [
                                          "#91b8ef",
                                          "#b8a0f4",
                                          "#efbb78",
                                          "#7ec8ba",
                                        ][f.id.charCodeAt(f.id.length - 1) % 4],
                                      }
                                    : undefined
                                }
                              >
                                {options.viewer !== "Disabled" &&
                                options.thumbnails &&
                                !f.trash &&
                                /^(image|video)\//.test(f.type) ? (
                                  <FileThumb
                                    key={f.id}
                                    file={f}
                                    fallback={<Icon weight="duotone" />}
                                  />
                                ) : (
                                  <Icon weight="duotone" />
                                )}
                                {f.share && (grid || mode === "Cards") && (
                                  <LinkSimple
                                    className="shared"
                                    aria-label="Public link"
                                  />
                                )}
                                {sel && <Check className="check" />}
                              </div>
                              <b title={f.name}>
                                {options.extensions || dir
                                  ? f.name
                                  : f.name.replace(/(?!^)\.[^.]+$/, "")}
                              </b>
                              {mode === "Cards" && (
                                <span className="cardInfo">
                                  {dir ? (
                                    "Folder"
                                  ) : (
                                    <>
                                      {cardType(f)}
                                      <span aria-hidden="true">·</span>
                                      {fmt(f.size)}
                                    </>
                                  )}
                                </span>
                              )}
                              {f.share && !grid && mode !== "Cards" && (
                                <LinkSimple className="sharedRow" aria-label="Public link" />
                              )}
                              {f.star && (
                                <Star className="star" weight="fill" />
                              )}
                              {!grid && (
                                <time>
                                  {new Date(f.time).toLocaleDateString()}
                                </time>
                              )}
                              {dir && mode === "Details" && (
                                <em aria-hidden="true" />
                              )}
                              {!dir && mode !== "Cards" && (
                                <em>{fmt(f.size)}</em>
                              )}
                              <button
                                title="Actions"
                                aria-label={"Actions for " + f.name}
                                onClick={context}
                              >
                                <DotsThree />
                              </button>
                            </article>
                          </React.Fragment>
                        );
                      })}
                    </div>
                  </div>
                  <footer>
                    {count > 1 ? (
                      <div className="pager">
                        {[-1, 1].map((d) => (
                          <React.Fragment key={d}>
                            {d === 1 && (
                              <span>
                                {current + 1} / {count}
                              </span>
                            )}
                            <button
                              aria-label={
                                d === 1 ? "Next page" : "Previous page"
                              }
                              disabled={current + d < 0 || current + d >= count}
                              onClick={() => {
                                focus(i);
                                pick([]);
                                page((old) =>
                                  old.map((x, j) =>
                                    j === i ? current + d : x,
                                  ),
                                );
                              }}
                            >
                              {d === 1 ? <ArrowRight /> : <ArrowLeft />}
                            </button>
                          </React.Fragment>
                        ))}
                      </div>
                    ) : null}
                    {(p !== "home" || q) && all.length.toLocaleString() + (all.length === 1 ? " item " : " items ")}
                    {active === i && selected.length
                      ? " · " + selected.length + " selected"
                      : ""}
                  </footer>
                </section>
              );
            })}
          </div>
        </main>
        {menu && (
          <div
            className="menu"
            // Its height depends on the file, so it is moved up once it is there.
            ref={(el) => {
              if (!el) return;
              el.style.left = Math.max(5, Math.min(menu.x, innerWidth - el.offsetWidth - 8)) + "px";
              el.style.top = Math.max(5, Math.min(menu.y, innerHeight - el.offsetHeight - 8)) + "px";
            }}
          >
            {!target ? (
              <>
                {here !== "trash" && (
                  <>
                    <button onClick={() => ask()}>
                      <FolderPlus />
                      New folder
                    </button>
                    <button onClick={() => chooseFiles()}>
                      <UploadSimple />
                      Upload files
                    </button>
                    {!profile.demo && (
                      <button onClick={() => chooseFiles(true)}>
                        <LockSimple />
                        Upload privately
                      </button>
                    )}
                  </>
                )}
                {here !== "home" && <button onClick={() => pick(visible(here).map((f) => f.id))}>
                  <Check />
                  Select all
                </button>}
              </>
            ) : (
              <>
                {!target.trash && (
                  <>
                    {selected.length <= 1 && (
                      <>
                        <button onClick={() => open(target)}>
                          <Folder />
                          Open
                        </button>
                        <button onClick={() => ask(target)}>
                          <PencilSimple />
                          Rename
                        </button>
                        <button onClick={() => copyText(target.name)}>
                          <Copy />
                          Copy name
                        </button>
                      </>
                    )}
                    <button onClick={move}>
                      <Folder />
                      Move to…
                    </button>
                    <button onClick={() => edit("star", selected)}>
                      <Star />
                      Toggle favorite
                    </button>
                    <button onClick={() => {
                      warn("");
                      dialog({ action: "tags", ids: selected, value: selected.length === 1 ? (target.tags ?? []).join(", ") : "" });
                    }}>
                      <Tag />
                      Tags…
                    </button>
                    {target.share && selected.length <= 1 && !profile.demo && typeof navigator.share === "function" && (
                      <button onClick={async () => {
                        const url = folder(target) ? linkOrigin()+"/s/"+target.share : fileLink(target, false);
                        try { await navigator.share({ url, title: target.name }); }
                        catch (err) { if ((err as Error).name !== "AbortError") await copyText(url); }
                      }}><ShareNetwork />Share…</button>
                    )}
                    {folder(target)&&selected.length===1&&!profile.demo && (target.share?<><button onClick={()=>copyText(linkOrigin()+"/s/"+target.share)}><LinkSimple/>Copy folder link</button><button onClick={()=>edit("revoke",[target.id])}><LockSimple/>Stop sharing folder</button></>:<button onClick={()=>{if(confirm("Create a public folder link? Only public items appear, including future public additions. Private and password-protected items stay hidden."))edit("publish",[target.id])}}><LinkSimple/>Share folder</button>)}
                    {!folder(target) && selected.length <= 1 && (
                      <>
                        <hr />
                        {!profile.demo &&
                          (target.share ? (
                            <>
                              <button
                                onClick={() =>
                                  copyText(fileLink(target, false))
                                }
                              >
                                <LinkSimple />
                                Copy embed link
                              </button>
                              <button
                                onClick={() =>
                                  copyText(
                                    fileLink(target, true),
                                  )
                                }
                              >
                                <LinkSimple />
                                Copy raw link
                              </button>
                              <button
                                onClick={() => edit("revoke", [target.id])}
                              >
                                <LockSimple />
                                Make private
                              </button>
                            </>
                          ) : (
                            <button
                              onClick={() => edit("publish", [target.id])}
                            >
                              <LinkSimple />
                              Create & copy public link
                            </button>
                          ))}
                        <a
                          href={
                            target.share
                              ? fileLink(target)
                              : "/share/" + target.id
                          }
                          target="_blank"
                          rel="noopener"
                        >
                          <Images />
                          View share page
                        </a>
                        <a href={src(target) + "&download"}>
                          <DownloadSimple />
                          Download
                        </a>
                      </>
                    )}
                  </>
                )}
                <hr />
                <button onClick={() => edit("trash", selected)}>
                  <Trash />
                  {target.trash ? "Restore" : "Move to trash"}
                </button>
                {target.trash && (
                  <button onClick={() => purge(selected)}>
                    <X />
                    Delete forever
                  </button>
                )}
              </>
            )}
          </div>
        )}
        {panel}
        {msg && (
          <button className="toast" onClick={() => tell("")}>
            {msg}
          </button>
        )}
        <Dialog.Root
          open={!!task}
          onOpenChange={(v) => {
            if (!v && !busy) dialog(null);
          }}
        >
          <Dialog.Portal>
            <Dialog.Backdrop className="shade" />
            <Dialog.Popup
              className="modal organizer"
              initialFocus={() =>
                document.querySelector<HTMLElement>(
                  ".organizer input,.organizer select",
                )
              }
            >
              {task && (
                <>
                  <Dialog.Title>
                    {task.action === "move"
                      ? "Move " +
                        task.ids.length +
                        (task.ids.length === 1 ? " item" : " items")
                      : task.action === "folder"
                        ? "New folder"
                        : task.action === "tags" ? "Tags" : "Rename"}
                  </Dialog.Title>
                  <Dialog.Close disabled={busy} aria-label="Close">
                    <X />
                  </Dialog.Close>
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (busy || (task.action !== "tags" && !task.value.trim())) return;
                      saving(true);
                      try {
                        if (await edit(task.action, task.ids, task.action === "tags" ? task.value.split(",") : task.value)) {
                          dialog(null);
                        } else
                          warn("Check the name or destination and try again.");
                      } catch {
                        warn("Could not reach the server.");
                      } finally {
                        saving(false);
                      }
                    }}
                  >
                    {task.action === "move" ? (
                      <select
                        aria-label="Destination"
                        value={task.value}
                        onChange={(e) =>
                          dialog({ ...task, value: e.target.value })
                        }
                      >
                        <option value="root">All files</option>
                        {items.filter(folder).map((f) => {
                          const path = pathLabel(f);
                          return (
                            path && (
                              <option key={f.id} value={f.id}>
                                {path}
                              </option>
                            )
                          );
                        })}
                      </select>
                    ) : (
                      <input
                        ref={(field) => {
                          if (field && document.activeElement !== field) {
                            field.focus();
                            field.setSelectionRange(
                              0,
                              task.value.lastIndexOf(".") > 0
                                ? task.value.lastIndexOf(".")
                                : task.value.length,
                            );
                          }
                        }}
                        aria-label={task.action === "tags" ? "Tags" : "Name"}
                        maxLength={task.action === "tags" ? 800 : 255}
                        placeholder={task.action === "tags" ? "work, screenshots" : "Folder name"}
                        value={task.value}
                        onChange={(e) =>
                          dialog({ ...task, value: e.target.value })
                        }
                      />
                    )}
                    {task.action === "tags" && (
                      <p className="tagHint">
                        Separate tags with commas.
                        {task.ids.length > 1 && " This replaces the tags on all " + task.ids.length + " items."}
                      </p>
                    )}
                    {issue && <small role="alert">{issue}</small>}
                    <div>
                      <Dialog.Close disabled={busy}>Cancel</Dialog.Close>
                      <button
                        className="primary"
                        disabled={busy || (task.action !== "tags" && !task.value.trim())}
                      >
                        {task.action === "move"
                          ? "Move here"
                          : task.action === "folder"
                            ? "Create folder"
                            : task.action === "tags" ? "Save tags" : "Rename"}
                      </button>
                    </div>
                  </form>
                </>
              )}
            </Dialog.Popup>
          </Dialog.Portal>
        </Dialog.Root>
<Dialog.Root open={quick} onOpenChange={setQuick}><Dialog.Portal><Dialog.Backdrop className="shade"/><Dialog.Popup className="modal finder">
<Dialog.Title>Search files</Dialog.Title><Dialog.Close aria-label="Close search"><X/></Dialog.Close>
<input autoFocus placeholder="Search all files and folders" aria-label="Search all files" value={term} onFocus={e=>e.target.select()} onChange={e=>{setTerm(e.target.value);setCursor(0)}} onKeyDown={e=>{
if(e.key==="Enter"&&hits[cursor]){e.preventDefault();chooseHit(hits[cursor])}
if(hits.length&&["ArrowDown","ArrowUp"].includes(e.key)){e.preventDefault();setCursor((cursor+hits.length+(e.key==="ArrowDown"?1:-1))%hits.length)}
}}/>
<small>{!hits.length?"No matching files":term?"Top matches":"Recent files"}</small>
{hits.map((f,i)=><button key={f.id} className={cursor===i?"hit current":"hit"} onClick={()=>chooseHit(f)}>{folder(f)?<Folder/>:<File/>}<span>{f.name}</span><small>{find(f.parent)?.name||"All files"}</small></button>)}
</Dialog.Popup></Dialog.Portal></Dialog.Root>
        <Dialog.Root
          open={!!preview}
          onOpenChange={(o) => {
            if (!o) show(null);
          }}
        >
          <Dialog.Portal>
            <Dialog.Backdrop className="shade" />
            <Dialog.Popup
              className={
                preview && !readerKind(preview.name,preview.type) ? "modal cinema compactFile" : preview && readerKind(preview.name,preview.type)==="audio" ? "modal cinema compactAudio" : options.viewer === "Fullscreen" ? "modal cinema fullViewer" : "modal cinema"
              }
            >
              {preview && (
                <>
                  <Dialog.Title>{preview.name}</Dialog.Title>
                  <Dialog.Close aria-label="Close viewer"><X /></Dialog.Close><div key={preview.id} className="screen">{readerKind(preview.name,preview.type) ? React.createElement("host-reader", {
                    "data-name":preview.name, "data-kind":readerKind(preview.name,preview.type),
                    "data-src":src(preview), "data-auto":options.muted?"muted":"sound"
                  }) : (
                    <div className="noPreview"><span className="typeGlyph" style={{maskImage:"url(/file-icons/"+fileIcon(preview.name,preview.type)+".svg)"}}/><p>{suffix(preview.name).slice(1).toUpperCase() || "Binary"} file</p></div>
                  )}
                  </div><div className="filmbar">{preview.share&&<button onClick={()=>copyText(fileLink(preview))}><LinkSimple/>Copy link</button>}
                    {options.navigation && gallery.length > 1 && (
                      <>
                        <button
                          aria-label="Previous file"
                          onClick={() => step(-1)}
                        >
                          ←
                        </button>
                        <small>
                          {at + 1} / {gallery.length}
                        </small>
                        <button aria-label="Next file" onClick={() => step(1)}>
                          →
                        </button>
                      </>
                    )}
                    <a href={src(preview) + "&download"}>
                      <DownloadSimple />
                      Download · {fmt(preview.size)}
                    </a>
                  </div>
                </>
              )}
            </Dialog.Popup>
          </Dialog.Portal>
        </Dialog.Root>
      </div>
    </Choices.Provider>
  );
}
