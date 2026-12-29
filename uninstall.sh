#!/usr/bin/env sh
DIR="$(cd "$(dirname "$0")" && pwd)"
case "${PREFIX:-}" in *com.termux*) BIN="$PREFIX/bin" ;; *) BIN="$HOME/.local/bin" ;; esac
rm -f "$BIN/ghostchat" "$BIN/gchat"
for rc in "$HOME/.bashrc" "$HOME/.zshrc"; do
  [ -f "$rc" ] || continue
  awk '/# >>> ghostchat >>>/{s=1} !s{print} /# <<< ghostchat <<</{s=0}' "$rc" > "$rc.gc.tmp" && mv "$rc.gc.tmp" "$rc"
done
pkill -f "ghostchat.js --daemon" 2>/dev/null || true
[ "$1" = "--purge" ] && rm -rf "$HOME/.ghostchat" && echo "local data deleted"
echo "GhostChat removed. You can delete the folder $DIR"
