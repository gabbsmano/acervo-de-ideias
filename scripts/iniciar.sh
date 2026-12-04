#!/bin/sh
# Liga o bot.
set -eu
cd "$(dirname "$0")/.."
. scripts/ambiente.sh
command -v npm >/dev/null 2>&1 || { echo "Instale o Node.js 22 ou mais novo (https://nodejs.org)." >&2; exit 1; }
exec npm start
