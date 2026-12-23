import { build } from "esbuild";

// Everything except native modules goes into the bundle, so the image needs no node_modules for it.
await build({
  entryPoints: {
    storage: "service/start.ts",
    migrate: "db/migrate.ts",
    previews: "service/previews.ts",
    import: "service/import/main.ts",
  },
  outdir: "dist",
  outExtension: { ".js": ".mjs" },
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  external: ["sharp", "pg-native"],
  banner: {
    js: 'import { createRequire as hostRequire } from "node:module"; const require = hostRequire(import.meta.url);',
  },
  logLevel: "warning",
});
