#!/usr/bin/env bash
# Builds the shared frontend bundle consumed by saas_api.py and dashboard.py.
set -euo pipefail
cd "$(dirname "$0")"
if [ ! -d node_modules ]; then
  npm install
fi
npm run build
echo "built -> $(pwd)/dist"
