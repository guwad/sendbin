import { build } from "esbuild";
import { createHash } from "node:crypto";
import fs from "node:fs";

// Bundles the viewer. Addresses carry a checksum, so browsers can keep these files until they change.
await build({ entryPoints: ["app/player.js"], bundle: true, minify: true, outfile: "public/player.js" });
const address = (name) =>
  JSON.stringify("/" + name + "?v=" + createHash("sha256").update(fs.readFileSync("public/" + name)).digest("hex").slice(0, 10));
fs.writeFileSync(
  "app/assets.ts",
  `// Written by service/viewer.mjs. Do not edit.
export const PLAYER = ${address("player.js")}
export const SHARE_ACTIONS = ${address("share-actions.js")}
`,
);
