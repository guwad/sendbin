import { defaults, type SharedEmbed } from "../app/embed";
import type { Theme } from "../app/theme";

export type Item = {
  id: string; name: string; type: string; size: number; parent: string; time: number;
  star?: boolean; trash?: boolean; tags?: string[]; share?: string; shareExpiresAt?: number; maxViews?: number; views?: number;
  embed?: { title?: string; description?: string; color?: string; media?: boolean }; embedMode?: string;
  /** The file behind it. Folders have none. */
  sample?: string;
};
type Person = {
  id: string; name: string; email: string; role: "owner" | "admin" | "user"; disabled: boolean; pending: boolean; twoFactor: boolean;
  days: number; files: number; bytes: number; storageLimit: number | null; fileLimit: number | null;
};
export type Happened = {
  id: number; at: string; userName: string; actorName: string | null; kind: string; subject: string | null; count: number;
  mine: boolean; ip: string | null; agent: string | null;
};

const types: Record<string, string> = {
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", avif: "image/avif",
  mp4: "video/mp4", webm: "video/webm", mp3: "audio/mpeg", wav: "audio/wav", flac: "audio/flac", ogg: "audio/ogg", m4a: "audio/mp4",
  pdf: "application/pdf",
};
const text = /^(txt|md|log|json|csv|xml|ya?ml|toml|ini|css|jsx?|tsx?|py|rs|go|java|c|h|cpp|sh|sql|html?|svg)$/;
/** Like on a real installation, types a browser should not show are only ever a download. */
export function typeOf(name: string) {
  const ext = name.split(".").pop()!.toLowerCase();
  return Object.hasOwn(types, ext) ? types[ext] : text.test(ext) ? "text/plain" : "application/octet-stream";
}

const ago = (days: number) => Date.now() - days * 86400000;

const folders: [string, string, string, number][] = [
  ["f-shots", "Screenshots", "root", 1],
  ["f-2026", "2026", "f-shots", 3],
  ["f-rec", "Recordings", "root", 2],
  ["f-trip", "Mountain trip", "root", 6],
  ["f-docs", "Documents", "root", 9],
];
// file, name, folder, days ago, more
const samples: [string, string, string, number, Partial<Item>?][] = [
  ["notes.md", "Read me first.md", "root", 0.01, { share: "readme", star: true }],
  ["29.jpg", "north ridge.jpg", "root", 0.02, { share: "ridge", star: true, tags: ["travel"] }],
  ["clip.mp4", "Trip highlights.mp4", "root", 0.05, { share: "highlights" }],
  ["83.jpg", "pine forest.jpg", "root", 0.3, { tags: ["work"] }],
  ["250.jpg", "camera.jpg", "root", 0.8, { share: "camera" }],
  ["junglist.mp3", "junglist demo.mp3", "root", 1.1, { share: "junglist" }],
  ["10.jpg", "forest lake.jpg", "root", 1.6, { tags: ["travel", "print"] }],
  ["367.jpg", "reading.jpg", "root", 2.2, { star: true }],
  ["clip.mp4", "Second take.mp4", "f-rec", 2.3],
  ["server.log", "server.log", "f-docs", 2.4, { share: "log" }],
  ["example.json", "settings.json", "f-docs", 5],
  ["106.jpg", "blossom.jpg", "f-trip", 6, { share: "blossom", tags: ["print"] }],
  ["191.jpg", "road.jpg", "f-trip", 6.1, { share: "road" }],
  ["57.jpg", "old town.jpg", "f-trip", 6.2, { share: "old-town" }],
  ["103.jpg", "boots.jpg", "f-trip", 6.3, { share: "boots" }],
  ["145.jpg", "Screenshot 2026-12-14.jpg", "f-shots", 8],
  ["76.jpg", "Screenshot 2026-12-11.jpg", "f-shots", 11],
  ["274.jpg", "Screenshot 2026-11-30.jpg", "f-2026", 22],
  ["292.jpg", "Screenshot 2026-11-21.jpg", "f-2026", 31],
  ["49.jpg", "old wallpaper.jpg", "root", 40, { trash: true }],
];
const events: [string, string | null, number, number, string][] = [
  ["signin", null, 1, 0.01, "You"],
  ["upload", "north ridge.jpg", 3, 0.02, "You"],
  ["share", "Trip highlights.mp4", 1, 0.05, "You"],
  ["upload", "invoice.pdf", 12, 0.4, "Mara"],
  ["link-add", "docs", 1, 1.2, "You"],
  ["signin-failed", null, 4, 1.9, "Jon"],
  ["rules", null, 1, 3, "You"],
  ["invite", "Member", 1, 33, "You"],
];

/** What everybody starts with. */
export function fresh(sizes: Record<string, number>) {
  const person = { disabled: false, pending: false, twoFactor: false, files: 0, bytes: 0, storageLimit: null, fileLimit: null };
  return {
    at: Date.now(),
    items: [
      ...folders.map(([id, name, parent, days]): Item => ({
        id, name, parent, type: "folder", size: 0, time: ago(days), ...(id === "f-trip" ? { share: "trip", star: true } : {}),
      })),
      ...samples.map(([file, name, parent, days, more], i): Item => ({
        id: "s-" + i, name, parent, type: typeOf(name), size: sizes[file] ?? 0, time: ago(days), sample: file, ...more,
      })),
    ],
    people: [
      { ...person, id: "you", name: "You", email: "you@example.org", role: "owner", days: 90 },
      { ...person, id: "p-mara", name: "Mara", email: "mara@example.org", role: "admin", twoFactor: true, days: 71, files: 1284, bytes: 9.4e9 },
      { ...person, id: "p-jon", name: "Jon", email: "jon@example.org", role: "user", days: 33, files: 207, bytes: 1.1e9, storageLimit: 5120 },
      { ...person, id: "p-ada", name: "Ada", email: "ada@example.org", role: "user", disabled: true, pending: true, days: 0.2 },
    ] as Person[],
    events: events.map(([kind, subject, count, days, name], i): Happened => ({
      id: 100 - i, at: new Date(ago(days)).toISOString(), userName: name, actorName: null, kind, subject, count, mine: name === "You", ip: null, agent: null,
    })),
    invites: [] as { id: string; role: string; expiresAt: string }[],
    links: [
      { code: "docs", destination: "https://example.org/a/very/long/address/that/nobody/wants/to/type", clicks: 48, createdAt: new Date(ago(1.2)).toISOString(), expiresAt: null as string | null },
      { code: "party", destination: "https://example.org/event", clicks: 7, createdAt: new Date(ago(5)).toISOString(), expiresAt: new Date(ago(-9)).toISOString() },
    ],
    reports: [{
      id: "r1", reason: "copyright", message: "I took this photo.", at: new Date(ago(0.6)).toISOString(), owner: "You", ownerId: "you",
      item: "s-4", name: "camera.jpg", size: sizes["250.jpg"] ?? 0, share: "camera", locked: false,
    }],
    rules: { limit: 0, blocked: [] as string[], chunk: 25, storage: 0, files: 0, reports: true, signup: "invite" },
    brand: { name: "", message: "", logo: "" },
    theme: undefined as Theme | undefined,
    own: undefined as Theme | undefined,
    embed: { title: defaults.title, description: defaults.description, color: defaults.color, media: defaults.media } as SharedEmbed,
    prefs: {} as Partial<typeof defaults>,
    avatar: "",
    backup: { last: ago(0.3), every: 1, keep: 7 },
  };
}
export type State = ReturnType<typeof fresh>;
export let state: State = fresh({});
export const use = (next: State) => void (state = next);
