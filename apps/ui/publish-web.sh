#!/bin/sh
# Stage the full bundle before switching the directory served by Caddy or the API.
set -eu
cd "${1:-/srv/web}"
bundle="${2:-/opt/tiscord-web}"
test -s "$bundle/index.html"
slot=a
if [ "$(readlink current || true)" = a ]; then slot=b; fi
rm -rf "$slot"
cp -R "$bundle" "$slot"
test -s "$slot/index.html"
# Only public origins belong in the static bundle. Reject paths, credentials and markup.
TISCORD_API_URL="${TISCORD_API_URL:-}"
if [ -n "$TISCORD_API_URL" ]; then
  case "$TISCORD_API_URL" in *[!a-zA-Z0-9.:/-]*) echo "Invalid TISCORD_API_URL" >&2; exit 1 ;; esac
  printf '%s\n' "$TISCORD_API_URL" | grep -Eq '^https://[a-zA-Z0-9.-]+(:[0-9]{1,5})?/?$' || exit 1
  host=$(printf '%s' "$TISCORD_API_URL" | sed 's|^https://||;s|/$||')
  case "$host" in
    *:*) port="${host##*:}"; [ "$port" -ge 1 ] && [ "$port" -le 65535 ] || exit 1 ;;
  esac
  grep -q 'name="tiscord-api" content=""' "$slot/index.html"
  sed -i "s|name=\"tiscord-api\" content=\"\"|name=\"tiscord-api\" content=\"$TISCORD_API_URL\"|" "$slot/index.html"
fi
ln -sfn "$slot" next
mv -Tf next current 2>/dev/null || { rm -f next; ln -sfn "$slot" current; }
