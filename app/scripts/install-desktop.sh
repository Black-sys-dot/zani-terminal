#!/usr/bin/env bash
# Install Zani Harness without touching user data.
#
# Layout:
#   ~/.local/share/zani-harness/
#     versions/v1/        installed application code
#     versions/v2/        next version (dev or promoted)
#     current -> versions/v1
#     user-data/          stable Electron user data (never deleted here)
#     dev-data/v2/        isolated user data for a dev build
#
# Project data lives in each project's .zani/ and is never touched here.
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SOURCE="$APP_DIR/release/linux-unpacked"
ROOT="$HOME/.local/share/zani-harness"
VERSIONS="$ROOT/versions"
BIN_DIR="$HOME/.local/bin"
ICON_ROOT="$HOME/.local/share/icons/hicolor"
DESKTOP_DIR="$HOME/.local/share/applications"

MODE="prod"
VERSION=""
NAME=""
LAUNCHER=""

usage() {
  cat <<'EOF'
Usage: install-desktop.sh [options]

  --version ID     version directory to install (default: v1)
  --dev            install as a development entry; does not change "current"
                   and uses isolated user data under dev-data/<version>
  --name NAME      desktop entry display name
  --launcher NAME  launcher/desktop file basename
  -h, --help       show this help

Production install (default) updates the "current" symlink and the normal
Zani Harness launcher. User data under user-data/ and every project's .zani/
are never removed or overwritten by this script.
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --version)
      VERSION="${2:-}"
      shift 2
      ;;
    --dev)
      MODE="dev"
      shift
      ;;
    --name)
      NAME="${2:-}"
      shift 2
      ;;
    --launcher)
      LAUNCHER="${2:-}"
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

if [[ -z "$VERSION" ]]; then
  if [[ "$MODE" == "dev" ]]; then VERSION="v2"; else VERSION="v1"; fi
fi
if [[ -z "$NAME" ]]; then
  if [[ "$MODE" == "dev" ]]; then NAME="Zani Harness ($VERSION)"; else NAME="Zani Harness"; fi
fi
if [[ -z "$LAUNCHER" ]]; then
  if [[ "$MODE" == "dev" ]]; then LAUNCHER="zani-harness-$VERSION"; else LAUNCHER="zani-harness"; fi
fi

if [[ ! -x "$SOURCE/zani-harness-app" ]]; then
  echo "Build the app first:" >&2
  echo "  cd \"$APP_DIR\" && NODE_ENV=development npm run dist:linux" >&2
  exit 1
fi

DEST="$VERSIONS/$VERSION"
ICON_NAME="$LAUNCHER"
DESKTOP_FILE="$DESKTOP_DIR/$LAUNCHER.desktop"

mkdir -p "$VERSIONS" "$ROOT/user-data" "$BIN_DIR" "$DESKTOP_DIR"

# One-time migration from the pre-versioned flat install. Only application
# files are moved; user-data/, dev-data/ and versions/ are skipped.
if [[ -f "$ROOT/resources/app.asar" ]]; then
  mkdir -p "$VERSIONS/v1"
  shopt -s dotglob nullglob
  for entry in "$ROOT"/*; do
    base="$(basename "$entry")"
    case "$base" in
      versions|user-data|dev-data|current|current.tmp) continue ;;
    esac
    if [[ ! -e "$VERSIONS/v1/$base" ]]; then
      mv "$entry" "$VERSIONS/v1/"
    fi
  done
  shopt -u dotglob nullglob
fi

# Replace only this version's application directory.
rm -rf "$DEST"
cp -a "$SOURCE" "$DEST"
mkdir -p "$DEST/.zani-icons"
cp -a "$APP_DIR"/resources/icon*.png "$DEST/.zani-icons/" 2>/dev/null || true

# Install this channel's icon under its own name.
for size in 16 32 64 128 256 512; do
  src="$APP_DIR/resources/icon-$size.png"
  [[ -f "$src" ]] || continue
  dir="$ICON_ROOT/${size}x${size}/apps"
  mkdir -p "$dir"
  install -m 0644 "$src" "$dir/$ICON_NAME.png"
done
mkdir -p "$ICON_ROOT/1024x1024/apps"
install -m 0644 "$APP_DIR/resources/icon.png" "$ICON_ROOT/1024x1024/apps/$ICON_NAME.png"

if [[ "$MODE" == "dev" ]]; then
  DEV_DATA="$ROOT/dev-data/$VERSION"
  PROJECT_DIR="$(cd "$APP_DIR/.." && pwd)"
  mkdir -p "$DEV_DATA"
  if [[ ! -f "$DEV_DATA/app-state.json" ]]; then
    printf '{\n  "project": "%s"\n}\n' "$PROJECT_DIR" > "$DEV_DATA/app-state.json"
  fi

  cat > "$BIN_DIR/$LAUNCHER" <<EOF
#!/usr/bin/env bash
export ZANI_USER_DATA="$DEV_DATA"
export ZANI_APP_CHANNEL="$VERSION"
exec "$DEST/zani-harness-app" --class="$ICON_NAME" "\$@"
EOF
  chmod +x "$BIN_DIR/$LAUNCHER"

  EXEC_LINE="$BIN_DIR/$LAUNCHER %U"
  KEYWORDS="zani;harness;agent;terminal;dev;$VERSION;"
  GENERIC="Agent Terminal Harness (development)"
  COMMENT="Development build of Zani Harness ($VERSION)"
  WM_CLASS="$ICON_NAME"

  echo "Installed development entry: $NAME"
  echo "  App code:  $DEST"
  echo "  User data: $DEV_DATA"
  echo "  Launcher:  $BIN_DIR/$LAUNCHER"
  echo "  Production current/ and user-data/ were not changed."
  echo "Promote when ready: $APP_DIR/scripts/promote.sh $VERSION"
else
  ln -sfn "$DEST" "$ROOT/current.tmp"
  mv -Tf "$ROOT/current.tmp" "$ROOT/current"
  ln -sfn "$ROOT/current/zani-harness-app" "$BIN_DIR/$LAUNCHER"

  EXEC_LINE="$BIN_DIR/$LAUNCHER %U"
  KEYWORDS="zani;harness;agent;terminal;cli;cursor;claude;codex;"
  GENERIC="Agent Terminal Harness"
  COMMENT="Run and manage CLI agents in a desktop terminal harness"
  WM_CLASS="zani-harness"

  echo "Installed production version: $VERSION"
  echo "  App code:  $DEST"
  echo "  Current:   $ROOT/current -> $DEST"
  echo "  User data: $ROOT/user-data (preserved)"
fi

cat > "$DESKTOP_FILE" <<EOF
[Desktop Entry]
Type=Application
Version=1.0
Name=$NAME
GenericName=$GENERIC
Comment=$COMMENT
Exec=$EXEC_LINE
Icon=$ICON_NAME
Terminal=false
Categories=Development;
Keywords=$KEYWORDS
StartupNotify=true
StartupWMClass=$WM_CLASS
EOF
chmod +x "$DESKTOP_FILE"

if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database "$DESKTOP_DIR" >/dev/null 2>&1 || true
fi
if command -v gtk-update-icon-cache >/dev/null 2>&1; then
  gtk-update-icon-cache -f -t "$HOME/.local/share/icons/hicolor" >/dev/null 2>&1 || true
fi
