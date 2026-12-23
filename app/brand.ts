/** The name of the program. Settings, headers and stored data do not depend on it. */
export const NAME = "Sendbin";
export const SLUG = NAME.toLowerCase().replace(/[^a-z0-9]+/g, "-");
/**
 * Where the source code of this version is. The license asks everybody who changes this program and
 * lets others use it to offer their version, so point HOST_SOURCE_URL at your own copy if you do.
 */
export const SOURCE = "https://github.com/guwad/sendbin";

/** What an administrator made of it. Empty values mean the program's own. */
export type Brand = { name: string; message: string; logo: string };
const key = Symbol.for("host.brand");
const shared = globalThis as unknown as Record<symbol, Brand | undefined>;

/** Only the server calls this. Pages carry the result along for the browser. */
export const setBrand = (brand: Brand) => void (shared[key] = brand);
export function brand(): Brand {
  const data = typeof document === "undefined" ? undefined : document.documentElement.dataset;
  if (data) return { name: data.brand || NAME, message: data.message || "", logo: data.logo || "" };
  return { name: shared[key]?.name || NAME, message: shared[key]?.message ?? "", logo: shared[key]?.logo ?? "" };
}
/** For file names, such as downloaded scripts. */
export const brandSlug = () =>
  brand().name.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30) || SLUG;
