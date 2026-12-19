#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
DEPLOY=$(mktemp -d)
trap 'rmdir "$DEPLOY"' EXIT
# Two consecutive publishes and a failed one must leave a complete, readable bundle.
mkdir "$DEPLOY/bundle" "$DEPLOY/web"
publish() { sh apps/ui/publish-web.sh "$DEPLOY/web" "$DEPLOY/bundle"; }
echo first > "$DEPLOY/bundle/index.html"
publish
[[ $(cat "$DEPLOY/web/current/index.html") == first ]]
echo second > "$DEPLOY/bundle/index.html"
publish
[[ $(cat "$DEPLOY/web/current/index.html") == second ]]
: > "$DEPLOY/bundle/index.html"
if publish; then exit 1; fi
[[ $(cat "$DEPLOY/web/current/index.html") == second ]]
echo third > "$DEPLOY/bundle/index.html"
publish
[[ $(cat "$DEPLOY/web/current/index.html") == third ]]
rm "$DEPLOY/web/current" "$DEPLOY/web/"{a,b}/index.html "$DEPLOY/bundle/index.html"
rmdir "$DEPLOY/web/"{a,b} "$DEPLOY/web" "$DEPLOY/bundle"
echo "Web bundle switch passed"
