#!/bin/bash
# NutmegDerby: run it on this computer to try it out (Linux Mint / Ubuntu).
#
#   bash nutmeg-try.sh          start NutmegDerby at http://localhost:8000/nutmeg.php
#   bash nutmeg-try.sh --reset  throw away the practice database and start fresh
#
# The work is done by nutmeg-try.php (shared with nutmeg-try.bat on Windows).

if ! command -v php >/dev/null || ! php -m | grep -qi pdo_sqlite; then
  echo "PHP isn't installed yet. Run this first, then try again:"
  echo "  sudo apt install -y php-cli php-sqlite3 php-gd"
  exit 1
fi
exec php "$(dirname "$0")/nutmeg-try.php" "$@"
