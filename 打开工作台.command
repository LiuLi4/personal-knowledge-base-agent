#!/bin/zsh
# Reopen the current local session without saving a secret in a bookmark.
set -eu
cd "${0:A:h}"
session="${PKB_AGENT_HOME:-$HOME/.pkb-agent}/session.json"
if [[ -f "$session" && ! -L "$session" ]]; then
  url=$(/usr/bin/plutil -extract url raw -o - "$session" 2>/dev/null || true)
  pid=$(/usr/bin/plutil -extract pid raw -o - "$session" 2>/dev/null || true)
  if [[ "$pid" == <1-> && "$url" =~ '^http://127\.0\.0\.1:[0-9]{1,5}/#session=[0-9a-f]{64}$' ]] && kill -0 "$pid" 2>/dev/null; then
    exec /usr/bin/open "$url"
  fi
fi
export PATH="$PATH:/usr/local/bin:/opt/homebrew/bin"
exec node cli.mjs serve
