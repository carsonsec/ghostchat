#!/usr/bin/env sh
set -e
DIR="$(cd "$(dirname "$0")" && pwd)"
say() { printf '\033[38;2;170;110;255m[ghostchat]\033[0m %s\n' "$*"; }
die() { printf '\033[38;2;255;95;110m[ghostchat]\033[0m %s\n' "$*" >&2; exit 1; }

IS_TERMUX=0
case "${PREFIX:-}" in *com.termux*) IS_TERMUX=1 ;; esac

if ! command -v node >/dev/null 2>&1; then
  say "Node.js not found, trying to install it..."
  if [ "$IS_TERMUX" = 1 ]; then pkg install -y nodejs
  elif command -v apt-get >/dev/null 2>&1; then sudo apt-get update && sudo apt-get install -y nodejs npm
  elif command -v pacman  >/dev/null 2>&1; then sudo pacman -Sy --noconfirm nodejs npm
  elif command -v dnf     >/dev/null 2>&1; then sudo dnf install -y nodejs
  elif command -v brew    >/dev/null 2>&1; then brew install node
  else die "Install Node.js 18+ manually (https://nodejs.org) and run this script again."; fi
fi
MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$MAJOR" -lt 18 ]; then
  die "Node.js $(node -v) is too old, GhostChat needs 18+. Debian/Ubuntu/Kali/Parrot: https://github.com/nodesource/distributions  (or use nvm)."
fi

if [ "$IS_TERMUX" = 1 ]; then BIN="$PREFIX/bin"; else BIN="$HOME/.local/bin"; fi
mkdir -p "$BIN"
chmod +x "$DIR/bin/ghostchat.js" "$DIR"/*.sh 2>/dev/null || true
printf '#!/usr/bin/env sh\nexec node "%s/bin/ghostchat.js" "$@"\n' "$DIR" > "$BIN/ghostchat"
chmod +x "$BIN/ghostchat"
ln -sf "$BIN/ghostchat" "$BIN/gchat"
say "commands installed in $BIN  (ghostchat, gchat)"

if [ -d "$DIR/.git" ] && command -v git >/dev/null 2>&1; then
  URL="$(git -C "$DIR" remote get-url origin 2>/dev/null || true)"
  if [ -n "$URL" ]; then node "$DIR/bin/ghostchat.js" config repo "$URL" >/dev/null && say "repo saved: $URL"; fi
fi

BLOCK_START='# >>> ghostchat >>>'
BLOCK_END='# <<< ghostchat <<<'
add_block() {
  rc="$1"
  [ -f "$rc" ] || touch "$rc"
  if grep -q "$BLOCK_START" "$rc" 2>/dev/null; then return 0; fi
  {
    echo ""
    echo "$BLOCK_START"
    case ":$PATH:" in *":$BIN:"*) ;; *) echo "export PATH=\"$BIN:\$PATH\"" ;; esac
    cat <<'FN'
open() {
  case "$1" in
    gchat|ghostchat) shift; ghostchat "$@" ;;
    *) command open "$@" ;;
  esac
}
FN
    echo "$BLOCK_END"
  } >> "$rc"
  say "shell integration added to $rc"
}
if [ -f "$HOME/.bashrc" ] || [ "${SHELL##*/}" != zsh ]; then add_block "$HOME/.bashrc"; fi
if [ -f "$HOME/.zshrc" ] || [ "${SHELL##*/}" = zsh ]; then add_block "$HOME/.zshrc"; fi

say "done. Open a NEW terminal (or run: . ~/.bashrc) and type:   open gchat"
say "also available: ghostchat | gchat"
[ "$IS_TERMUX" = 1 ] && say "Termux tip: run  termux-wake-lock  so background rooms survive with the screen off."
exit 0
