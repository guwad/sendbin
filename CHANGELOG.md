# Changelog

Versions follow [semantic versioning](https://semver.org). Anything you have to do by hand when updating is listed under **Before you update**.

## Unreleased

- Blocked file extensions now also apply when renaming files and converting image formats
- Resumable uploads now enforce storage and file limits across concurrent starts, reject deferred upload sizes, and keep the server disk reserve while streaming
- Text and Markdown previews, HEAD requests and view-limited video playback now work when shared files use a separate address (`HOST_FILES_URL`)
- Password setup links created during an administrator import now end if that administrator loses access
- Visitors can no longer report expired, view-limited-out, password-protected or trashed-folder links, and invalid reports no longer consume the hourly report limit
- View-limited videos no longer expose preview frames without counting a view
- Member short-link imports can no longer register codes with dots, and existing dot-containing short links only redirect when owned by an administrator
- Chunked uploads now report 4xx finish errors accurately and clear stale resume URLs so retrying works
- Importing a ZIP archive or database larger than the single-file upload limit now works in the browser
- HEAD requests on short links no longer count as clicks
- Cyclic imported folders and malformed upload lock or rename requests no longer hang or fail with server errors
- Revoking or trashing a password-protected share now clears its saved password so re-sharing starts unlocked

## 1.0.2

- Fixed uploads that take longer than five minutes being cut off, which mostly hit large files from ShareX
- Fixed large files failing when saving them took longer than five minutes
- "Sign out everywhere else" now reaches every device, also with more than 100 of them
- Dashboard uploads and imports now wait out a lost connection for about two minutes instead of a few seconds
- Leftovers of interrupted backups and failed image compression are cleaned up

## 1.0.1

- Fixed uploads from ShareX, Flameshot and the shell script stopping after 10 files a day. Keys you already have work again without changes.

## 1.0.0

The first public version.

- File browser with folders, tags, favorites, search, five layouts, previews and Trash
- Shared links with passwords, expiry, view limits, custom endings and Discord embeds
- Uploads from the dashboard, ShareX, Flameshot and a shell script, with pause and resume
- Short links with click counts
- Your own colors, with nine ready-made themes, also on shared pages
- Your own name, logo and sign-in message for the whole site
- Several users with roles, invites or open sign-up with approval, storage limits, activity history and reports
- Passkeys and two-factor authentication
- Files on disk or in an S3 bucket, and encrypted automatic backups that can be restored from the setup page
- Import from Zipline, XBackBone, Chibisafe, ZIP files, folders and lists of short links
