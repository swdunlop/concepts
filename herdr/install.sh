#!/usr/bin/env bash
set -euo pipefail

SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HOME_DIR="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"

mkdir -p "$HOME_DIR/mods" "$HOME_DIR/layouts"

ln -sfn "$SRC/mods/concepts" "$HOME_DIR/mods/concepts"
ln -sfn "$SRC/mods/concepts-tabs" "$HOME_DIR/mods/concepts-tabs"
ln -sfn "$SRC/layouts/concepts.json" "$HOME_DIR/layouts/concepts.json"

echo "Linked concepts Herdr mods and layout into $HOME_DIR"
