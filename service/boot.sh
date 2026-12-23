set -eu
if test "$1" = prepare; then
  # First start of a new install: folders and secrets, never replaced afterwards.
  umask 077
  mkdir -p /run/host /srv/host/.private-library/transfers /backup
  for name in db auth; do
    test -s "/run/host/$name" ||
      node -e 'process.stdout.write(require("crypto").randomBytes(32).toString("hex"))' > "/run/host/$name"
  done
  # PostgreSQL reads its password as another user. The folder itself stays private to Docker.
  chmod 750 /run/host
  chown root:node /run/host
  # 999 is PostgreSQL in its official image.
  chown 999:node /run/host/db
  chmod 440 /run/host/db
  chown node:node /run/host/auth
  chmod 700 /srv/host/.private-library
  chown node:node /srv/host/.private-library /srv/host/.private-library/transfers
  chown node:node /backup 2>/dev/null || true
  exit 0
fi
# Files are only for Host itself, not for other accounts on this machine.
umask 077
export HOST_DATABASE_URL="postgresql://host:$(cat /run/host/db)@db:5432/host"
export BETTER_AUTH_SECRET="$(cat /run/host/auth)"
# A restored backup brings its own secret, because authenticator codes are locked with it.
if test -s .private-library/auth-secret; then
  export BETTER_AUTH_SECRET="$(cat .private-library/auth-secret)"
fi
if test -n "${HOST_URL:-}"; then
  export BETTER_AUTH_URL="${HOST_URL%/}"
fi
export HOST_TUS_DIR="${HOST_TUS_DIR:-/srv/host/.private-library/transfers}"
# Database updates finish before anything is served.
case "$*" in
  *run.mjs*) node dist/migrate.mjs ;;
esac
if test "$1" = import; then
  shift
  exec node --disable-warning=ExperimentalWarning dist/import.mjs "$@"
fi
exec "$@"
