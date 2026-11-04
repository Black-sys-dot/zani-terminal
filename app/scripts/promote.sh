#!/usr/bin/env bash
# Promote an installed version to the production "current" slot.
# User data (user-data/ and project .zani/) is never modified.
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ROOT="$HOME/.local/share/zani-harness"
VERSIONS="$ROOT/versions"
BIN_DIR="$HOME/.local/bin"
ICON_ROOT="$HOME/.local/share/icons/hicolor"
DESKTOP_DIR="$HOME/.local/share/applications"

VERSION="${1:-}"
if [[ -z "$VERSION" ]]; then
  echo "Usage: promote.sh <v1|v2>" >&2
  exit 1
fi

DEST="$VERSIONS/$VERSION"
if [[ ! -x "$DEST/zani-harness-app" ]]; then
  echo "Version is not installed: $VERSION" >&2
  echo "Install it first with: $APP_DIR/scripts/install-desktop.sh --version $VERSION" >&2
  exit 1
fi

if pgrep -f "^$DEST/zani-harness-app" >/dev/null 2>&1; then
  echo "Warning: $VERSION is running. It will keep running until closed; new launches use it after this promotion." >&2
fi

# Atomically switch the production pointer.
ln -sfn "$DEST" "$ROOT/current.tmp"
mv -Tf "$ROOT/current.tmp" "$ROOT/current"
ln -sfn "$ROOT/current/zani-harness-app" "$BIN_DIR/zani-harness"

# Use this version's icons for the production entry.
for size in 16 32 64 128 256 512; do
  src="$DEST/.zani-icons/icon-$size.png"
  [[ -f "$src" ]] || src="$APP_DIR/resources/icon-$size.png"
  [[ -f "$src" ]] || continue
  dir="$ICON_ROOT/${size}x${size}/apps"
  mkdir -p "$dir"
  install -m 0644 "$src" "$dir/zani-harness.png"
done
src="$DEST/.zani-icons/icon.png"
[[ -f "$src" ]] || src="$APP_DIR/resources/icon.png"
mkdir -p "$ICON_ROOT/1024x1024/apps"
install -m 0644 "$src" "$ICON_ROOT/1024x1024/apps/zani-harness.png"

cat > "$DESKTOP_DIR/zani-harness.desktop" <<EOF
[Desktop Entry]
Type=Application
Version=1.0
Name=Zani Harness
GenericName=Agent Terminal Harness
Comment=Run and manage CLI agents in a desktop terminal harness
Exec=$BIN_DIR/zani-harness %U
Icon=zani-harness
Terminal=false
Categories=Development;
Keywords=zani;harness;agent;terminal;cli;cursor;claude;codex;
StartupNotify=true
StartupWMClass=zani-harness
EOF
chmod +x "$DESKTOP_DIR/zani-harness.desktop"

# Remove the dev entry for the version that is now production. Its dev-data is
# user data and is intentionally left alone.
rm -f "$DESKTOP_DIR/zani-harness-$VERSION.desktop" "$BIN_DIR/zani-harness-$VERSION"

if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database "$DESKTOP_DIR" >/dev/null 2>&1 || true
fi
if command -v gtk-update-icon-cache >/dev/null 2>&1; then
  gtk-update-icon-cache -f -t "$HOME/.local/share/icons/hicolor" >/dev/null 2>&1 || true
fi

echo "Promoted $VERSION to production."
echo "  App code:  $DEST"
echo "  Current:   $ROOT/current -> $DEST"
echo "  User data: $ROOT/user-data (untouched)"
echo "  Projects' .zani data (untouched)"
