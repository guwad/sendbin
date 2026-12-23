# Contributing

Bug reports and pull requests are welcome. For anything larger, open an issue first so we can agree on the direction.

You need Node 22.23 or newer. The tests start their own temporary database.

```
npm ci
HOST_LOCAL_DEMO=1 npm run dev   # a preview without a database or sign-in, on http://localhost:3481
npm run check                   # types
npm test && npm run test:db && npm run test:storage
```

- `app/` is the website, `service/` is the storage service that receives and serves files, `db/` is the database.
- After changing `db/schema.ts`, run `npx drizzle-kit generate --dialect postgresql --schema ./db/schema.ts --out ./db/migrations --name what_changed`. Never edit an old migration.
- The website and the storage service run in one container. Only the storage service writes to libraries.
- Text in the app is short and plain, and optional features stay out of the way until somebody turns them on.

By contributing you agree that your work is published under the AGPL-3.0-or-later license.
