# Changelog

Versions follow [semantic versioning](https://semver.org). Anything you have to do by hand when updating is listed under **Before you update**.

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
