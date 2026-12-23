import fs from "node:fs";
import { defaults, isSharedEmbed, SHARED, type SharedEmbed } from "./embed.ts";
import { NAME } from "./brand.ts";
import { loadBrand } from "./brand-store.ts";
import { instanceDir, settingsDir } from "./space.ts";
export { settingsDir };
export function preferences() {
  const file = settingsDir() + "/embed.json";
  const { picked, ...saved } = (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {}) as Partial<typeof defaults> & { picked?: boolean };
  // Older versions saved everything, also what nobody had changed.
  if (!picked) for (const key of SHARED) if (saved[key] === defaults[key]) delete saved[key];
  const settings: typeof defaults = { ...defaults, ...sharedEmbed(), ...saved };
  return usesStandard(settings.site) ? { ...settings, site: standardSite() } : settings;
}
/** Saves somebody's settings without the ones that are the same for everybody, so those can still change. */
export function savePreferences(settings: Partial<typeof defaults>) {
  const shared = sharedEmbed();
  const own: Record<string, unknown> = { ...settings, picked: true };
  for (const key of SHARED) if (own[key] === shared[key]) delete own[key];
  if (usesStandard((settings.site ?? "").trim())) own.site = "";
  fs.mkdirSync(settingsDir(), { recursive: true });
  replace(settingsDir() + "/embed.json", own);
}
function replace(file: string, value: object) {
  fs.writeFileSync(file + ".tmp", JSON.stringify(value));
  fs.renameSync(file + ".tmp", file);
}
/** The link previews everybody starts with. */
export function sharedEmbed(): SharedEmbed {
  let value: unknown;
  try {
    value = JSON.parse(fs.readFileSync(instanceDir() + "/embed-defaults.json", "utf8"));
  } catch {}
  const { title, description, color, media } = isSharedEmbed(value) ? value : defaults;
  return { title, description, color, media };
}
export function saveSharedEmbed({ title, description, color, media }: SharedEmbed) {
  fs.mkdirSync(instanceDir(), { recursive: true });
  replace(instanceDir() + "/embed-defaults.json", { title, description, color, media });
}
const hostname = () => (process.env.BETTER_AUTH_URL ? new URL(process.env.BETTER_AUTH_URL).hostname : NAME);
/** What link previews show until somebody picks a name: the installation's own name, or else its address. */
export function standardSite() {
  const { name } = loadBrand();
  return name === NAME ? hostname() : name;
}
/** Older versions saved the standard name as if somebody had typed it. */
export const usesStandard = (site: string) => ["", "Host", NAME, hostname(), standardSite()].includes(site);

export function picture() {
  const file = settingsDir() + "/avatar.webp";
  return fs.existsSync(file)
    ? "data:image/webp;base64," + fs.readFileSync(file).toString("base64")
    : "";
}
