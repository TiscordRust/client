#!/usr/bin/env bash
# Compatibility entry point for existing installations, including LIVEKIT_UDP_START.
set -euo pipefail
installer="$(mktemp)"
trap 'rm -f "$installer"' EXIT
curl -fsSL "https://raw.githubusercontent.com/TiscordRust/server/${TISCORD_BRANCH:-main}/install.sh" -o "$installer"
bash "$installer" "$@"
