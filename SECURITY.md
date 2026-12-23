# Security

Please do not open a public issue for a security problem. Use **Security > Report a vulnerability** on the repository page instead. Say what somebody could do, how to repeat it, and which version you used.

Only the newest version gets fixes.

## What to expect

- People can never read or change each other's files. Administrators can see names and sizes and can delete files, but the app does not let them open files that belong to others. They can reset a password, which that person will notice.
- Only the owner can use buckets and backups, because those copy everybody's files.
- Whoever runs the server can read everything stored on it. Files are not encrypted on the disk. Backups are encrypted before they leave the server.
- Shared files that could run code in a browser are only ever offered as downloads. For installs with people you do not know, also give shared files their own address with `HOST_FILES_URL`.
