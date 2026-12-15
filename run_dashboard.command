#!/usr/bin/env bash
# macOS: start the auto-reply console on http://127.0.0.1:8765
set -euo pipefail
cd "$(dirname "$0")"

PY=".venv/bin/python"
if [ ! -x "$PY" ]; then
  PY="$(command -v python3)"
fi

if [ ! -d web/dist ]; then
  echo "web/dist missing - run: cd web && npm install && npm run build"
fi

"$PY" -u -B dashboard.py &
sleep 1
open "http://127.0.0.1:8765" || true
wait
