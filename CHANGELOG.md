# Changelog

Versions follow [semantic versioning](https://semver.org). Anything you have to do by hand when updating is listed under **Before you update**.

## Unreleased

**Security**

- Blocked file types can no longer be uploaded with a slash or a dot behind the ending
- Resetting a password also stops sign-ins with the old one that are not finished yet, such as one that waits for an authenticator code
- Visitors and members no longer see database queries or paths on the server when something breaks

**Fixes**

- A backup folder that cannot be read or found for a moment, such as on a network drive, no longer makes the clean-up delete good backups
- A full disk during a backup, or a database restart during a backup or an upload, no longer restarts the whole server
- A failed backup is shown as failed, also when the disk is too full to save that
- A large dashboard upload that was complete just when the server restarted no longer counts as saved without being there
- Uploads that lost the connection right at the end are no longer sent a second time
- An upload is refused when its folder, or one around it, was deleted in the meantime, instead of disappearing with it
- Half-written files that a restart left behind are cleared after a day

## 1.0.3

**Before you update**

- Resumable uploads through the API now have to say how large the file is when they start. The dashboard, ShareX, Flameshot and the shell script are not affected.
- A member's short link no longer works at an address that stands for the whole site, such as `robots.txt` or `favicon.ico`. Links that belong to an administrator still do.

**Security**

- Blocked file types can no longer be brought back by renaming a file or converting a picture
- Members can no longer import short links with dots in them
- Setup links from an administrator's import stop working when that administrator loses access
- Videos with a view limit no longer show a preview picture without counting a view
- Links that have expired, have a password or are in a deleted folder can no longer be reported from outside, and invalid reports no longer use up the hourly limit

**Fixes**

- Starting many uploads at once can no longer go past a storage or file limit
- Uploads stop before the server's disk is full, also when their size is not known, and say "Server is full"
- Uploads from ShareX and other tools no longer hang now and then after a file was refused
- Large dashboard uploads say why they failed, for example when a custom link is already used
- With a separate address for files, view-limited videos play to the end, and other sites can load shared files in pieces
- ZIP files and databases above the file size limit can be imported in the browser
- Link previews and checks no longer count as clicks on a short link when they only ask for the headers
- Folders that contain each other no longer break an import or freeze the server
- Ending a link or moving a file to Trash also removes the link's password, so a new link starts without one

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
