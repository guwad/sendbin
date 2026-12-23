# Demo site

The dashboard for people who want to look around first. It is only static files: a service worker in the visitor's browser (`worker.ts`) answers every request, so nothing they change reaches a server. Uploading is switched off.

`npm run demo` writes it to `dist-demo`. Serve that folder over https and answer unknown addresses with `index.html`. Set `DEMO_URL` to your own address first.
