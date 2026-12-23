import { build } from "esbuild";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";

// Writes the demo as static files. See README.md in this folder.
const out = "dist-demo";
const origin = process.env.DEMO_URL || "https://demo.guw.ad";
fs.rmSync(out, { recursive: true, force: true });
fs.cpSync("public", out, { recursive: true, filter: (file) => path.basename(file) !== "samples" });
fs.mkdirSync(out + "/demo-files/thumbs", { recursive: true });
const sizes = {};
for (const folder of ["public/samples", "demo/files"])
  for (const name of fs.readdirSync(folder)) {
    const file = path.join(folder, name);
    if (name.endsWith(".webp")) {
      fs.copyFileSync(file, out + "/demo-files/thumbs/" + name);
      continue;
    }
    fs.copyFileSync(file, out + "/demo-files/" + name);
    sizes[name] = fs.statSync(file).size;
    if (name.endsWith(".jpg"))
      await sharp(file).resize(480, 480, { fit: "inside" }).webp({ quality: 76 }).toFile(`${out}/demo-files/thumbs/${name}.webp`);
  }
fs.copyFileSync("docs/files.png", out + "/preview.png");

const standIns = {
  name: "stand-ins",
  setup({ onResolve }) {
    onResolve({ filter: /^next\/dynamic$/ }, () => ({ path: path.resolve("demo/dynamic.tsx") }));
    onResolve({ filter: /\/(preferences|theme-store|brand-store|domains)$/ }, () => ({ path: path.resolve("demo/stand-ins.ts") }));
  },
};
async function bundle(version) {
  const options = {
    bundle: true, minify: true, target: "es2022", jsx: "automatic", plugins: [standIns], outdir: out, logLevel: "warning",
    loader: { ".woff2": "file" }, assetNames: "[name]-[hash]", chunkNames: "part-[hash]",
    define: { "process.env.NODE_ENV": '"production"', VERSION: JSON.stringify(version), SIZES: JSON.stringify(sizes) },
  };
  await build({ ...options, entryPoints: ["demo/main.tsx", "demo/demo.css"], format: "esm", splitting: true });
  await build({ ...options, entryPoints: ["demo/worker.ts"], format: "iife" });
}
// The version follows the content, so nobody ends up with a mix of old and new parts.
await bundle("");
const hash = createHash("sha256");
for (const name of ["main.js", "demo.css", "worker.js"]) hash.update(fs.readFileSync(out + "/" + name));
const version = hash.digest("hex").slice(0, 10);
for (const name of fs.readdirSync(out)) if (name.startsWith("part-")) fs.rmSync(out + "/" + name);
await bundle(version);

// The colors are part of the page, so it does not flash white first.
const colors = await build({
  stdin: { contents: 'export { STANDARD, themeCss } from "./app/theme"', resolveDir: ".", loader: "ts" }, bundle: true, format: "esm", write: false,
});
const { STANDARD, themeCss } = await import("data:text/javascript;base64," + Buffer.from(colors.outputFiles[0].contents).toString("base64"));
fs.writeFileSync(
  out + "/index.html",
  fs.readFileSync("demo/index.html", "utf8").replaceAll("%VERSION%", version).replaceAll("%ORIGIN%", origin).replace("%THEME%", () => themeCss(STANDARD)),
);
console.log("Demo written to " + out + ", version " + version);
