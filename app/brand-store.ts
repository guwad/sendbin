import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { NAME, setBrand, type Brand } from "./brand.ts";
import { instanceDir } from "./space.ts";

const file = (name: string) => path.join(instanceDir(), name);
export const logoFile = () => file("brand-logo.png");

/** Reads the name, message and logo of this installation, and lets the pages use them. */
export function loadBrand(): Brand {
  let saved: Partial<Brand> = {};
  try {
    saved = JSON.parse(fs.readFileSync(file("brand.json"), "utf8"));
  } catch {}
  const found: Brand = {
    name: typeof saved.name === "string" && saved.name ? saved.name : NAME,
    message: typeof saved.message === "string" ? saved.message : "",
    logo: "",
  };
  try {
    // Part of the address, so a new picture shows up right away.
    found.logo = createHash("sha256").update(fs.readFileSync(logoFile())).digest("hex").slice(0, 12);
  } catch {}
  setBrand(found);
  return found;
}
export function saveBrand(name: string, message: string, logo?: Buffer | null) {
  fs.mkdirSync(instanceDir(), { recursive: true });
  const write = (target: string, data: string | Buffer) => {
    fs.writeFileSync(target + ".tmp", data);
    fs.renameSync(target + ".tmp", target);
  };
  if (logo) write(logoFile(), logo);
  else if (logo === null) fs.rmSync(logoFile(), { force: true });
  write(file("brand.json"), JSON.stringify({ name: name === NAME ? "" : name, message }));
  return loadBrand();
}
/** The picture for browser tabs. */
export const iconAddress = (logo = loadBrand().logo) => (logo ? "/brand-logo?v=" + logo : "/icon.svg");
