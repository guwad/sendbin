const forever = [{ key: "cache-control", value: "public, max-age=31536000, immutable" }];
// Pages where somebody is signed in. Other sites cannot put them in a frame, and they only talk to Host itself.
// The page's own inline scripts carry no code from users. Shared pages set stricter rules themselves.
const guarded = [
  {
    key: "content-security-policy",
    value:
      "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; " +
      "media-src 'self' blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  },
  { key: "x-frame-options", value: "DENY" },
  { key: "referrer-policy", value: "same-origin" },
  { key: "permissions-policy", value: "camera=(), microphone=(), geolocation=()" },
];

/** @type {import("next").NextConfig} */
export default {
  poweredByHeader: false,
  // The Docker image only carries the files the server actually uses.
  output: process.env.HOST_STANDALONE === "1" ? "standalone" : undefined,
  // Host makes its own previews. This also turns off the public address that resizes pictures.
  images: { unoptimized: true },
  headers: async () => [
    ...["/", "/dashboard", "/login", "/setup", "/register", "/invite/:token"].map((source) => ({ source, headers: guarded })),
    ...["/player.js", "/share-actions.js"].map((source) => ({ source, has: [{ type: "query", key: "v" }], headers: forever })),
    { source: "/file-icons/:name", headers: [{ key: "cache-control", value: "public, max-age=604800" }] },
  ],
};
