<h1><img src="docs/logo.svg" width="34" align="top" alt=""> Sendbin</h1>

A self-hosted file host. Upload from your browser, ShareX, Flameshot or a shell script, get a short link right away, and keep everything in a file browser that stays fast with tens of thousands of files.

**[Try the demo](https://demo.guw.ad).** It runs in your browser, so you can click on everything.

![The file browser](docs/files.png)

| | |
|---|---|
| ![A shared picture](docs/share.png) | ![Choosing how to share an upload](docs/upload.png) |
| ![Setting your own name, logo and colors](docs/branding.png) | ![The same site with its own name and a green theme](docs/theme.png) |

- **Files:** folders, tags, favorites, search, five layouts, two panes, previews for images, video, audio, text and Markdown
- **Sharing:** passwords, expiry, view limits, custom endings, Discord embeds and short links with click counts
- **Uploads:** any size, with pause and resume, also behind proxies that limit request size
- **People:** invites, roles, storage limits, activity history, passkeys and two-factor authentication
- **Yours:** your own name, logo, sign-in message and colors, set in the dashboard
- **Safety:** encrypted automatic backups, files on disk or in an S3 bucket, one-click move between them
- **Moving in:** import from Zipline, XBackBone, Chibisafe, a ZIP file or a folder. Old links keep working

## Install

You need Docker with Docker Compose.

1. On your server, run `git clone https://github.com/guwad/sendbin.git` and `cd sendbin`.
2. Copy `.env.example` to `.env` and set `HOST_URL` to the address people will open.
3. Run `docker compose up -d`. To build the image yourself instead, add `--build`.
4. Open that address. Create the owner account with the setup code from `docker compose logs sendbin`.

Passwords and secrets are created on first start and kept in `data/secrets`. Invite other people under Profile > Administrator > Users. There you can also let anybody ask for an account, or let anybody make one, for example on a private network such as Tailscale.

## Put it on the internet

Sendbin listens on `127.0.0.1:3481`, so nothing outside the machine can reach it until you add a reverse proxy with HTTPS. With Caddy that is:

```
files.example.com {
	reverse_proxy 127.0.0.1:3481
}
```

Caddy and nginx set-ups that pass `X-Forwarded-For` on should overwrite it with the visitor's address, which Caddy does by itself. Do not open port 3481 to the internet without a proxy.

Set `HOST_URL=https://files.example.com` in `.env` and run `docker compose up -d` again.

| Setting | Use |
|---|---|
| `HOST_URL` | The address people open. Required. |
| `HOST_LISTEN` | Where Sendbin listens. `3481` opens it to your whole network. |
| `HOST_ALLOWED_DOMAINS` | More domains that links may use, separated by commas. |
| `HOST_IP_HEADER` | A header your proxy always overwrites with the visitor's address, such as `cf-connecting-ip` behind Cloudflare, or `x-forwarded-for` with the Caddy set-up above. Limits on sign-ins and link passwords then apply to each visitor. Without it, videos and music with a view limit stop early, because every piece a player asks for counts as a view. Never name a header that visitors can set themselves. |
| `HOST_FILES_URL` | A separate address for shared files. See below. |
| `HOST_BACKUP_FOLDER` | A folder for backups. `data/backup` by default. |
| `HOST_SHAREX_ORIGIN` | An HTTPS address that skips your proxy, for ShareX files over the proxy's size limit. |

### Shared files on their own address

If people you do not know well can upload, give shared files an address of their own. A harmful file then never opens on the site where people sign in. Use another domain if you can, or a subdomain. With Caddy:

```
files-example.net {
	reverse_proxy 127.0.0.1:3482
}
```

Then set `HOST_FILES_URL=https://files-example.net` in `.env`. Links stay the same and lead to the new address by themselves. Links with a password keep using the main address.

You can also let visitors report shared files under Profile > Administrator > Upload rules.

### Large files

Cloudflare's Free and Pro plans refuse requests over 100 MB. Dashboard uploads are sent in chunks and are not affected. The shell script also sends large files in pieces. ShareX sends whole files, so larger ones need `HOST_SHAREX_ORIGIN`.

## Move from another service

Administrators can move everybody over under Profile > Administrator > Import. Sendbin reads:

| Service | What you need |
|---|---|
| Zipline 4 | The server export (JSON) and the uploads folder |
| XBackBone 3 or 4 | The database file and the storage folder. With MySQL, an export from `mysqldump` or phpMyAdmin |
| Chibisafe 7 | The database file and the uploads folder |
| YOURLS, Shlink and others | A CSV with a column for the code and one for the address |
| Anything else | A ZIP or a folder of files |

You see what will happen before anything changes, and running an import twice is safe. Old links keep working when Sendbin takes over the same address. For very large libraries, put the files in `data/import` on the server and pick them on the same page.

Everybody can bring a ZIP, a folder or a list of short links into their own library under Settings > Import. That includes the export people can download from their own Zipline or XBackBone account.

## Update

1. Read **Before you update** in the [changelog](CHANGELOG.md) for every version in between.
2. Back up.
3. Run `git pull`, `docker compose pull` and `docker compose up -d`. If you build the image yourself, run `git pull` and `docker compose up -d --build`.

Database updates run by themselves on the first start. They cannot be undone, so going back to an older version means restoring the backup you made with it.

## Back up

The owner can turn on automatic backups under Profile > Administrator > Backups. They go to an S3 bucket or a folder, every day or every week, and are encrypted before they leave the server. Save the recovery key you are shown. Nobody can open the backups without it.

To use a folder, set `HOST_BACKUP_FOLDER` in `.env` to a place on another disk or a network drive.

To restore, install Sendbin on a new server, open it and choose "Restore a backup instead" on the setup page. You need the setup code, the recovery key and enough free disk space for all files. Everybody signs in again afterwards with their old password.

Each person can also download their own files under Settings > Export.

## Keep files in a bucket

By default files are on the server's disk. Under Profile > Administrator > Storage the owner can move them to any S3 service, such as Cloudflare R2, Backblaze B2, Amazon S3, MinIO or Garage, and back again. Uploads land on the server first and move right after, so uploading keeps working when the bucket cannot be reached. Previews stay on the server. Keep the bucket private.

A bucket is not a backup. Set up backups as well.

## Develop

Node 22.23 or newer.

- `HOST_LOCAL_DEMO=1 npm run dev` starts a preview without a database or sign-in on http://localhost:3481.
- `npm test`, `npm run test:db` and `npm run test:storage` run the tests. They use temporary databases and folders.

See [contributing](CONTRIBUTING.md), the [roadmap](ROADMAP.md) and how to [report a security problem](SECURITY.md).

## License

GNU Affero General Public License, version 3 or later. See [LICENSE](LICENSE). If you change the program and let other people use your version, set `HOST_SOURCE_URL` to where they can get its source code.

The file icons are from [Phosphor](https://phosphoricons.com) (MIT). The sample photos in the preview are from [Lorem Picsum](https://picsum.photos) and [Unsplash](https://unsplash.com/license).
