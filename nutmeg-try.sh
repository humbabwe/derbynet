#!/bin/bash
# NutmegDerby: run it on this computer to try it out (Linux Mint / Ubuntu).
#
#   bash nutmeg-try.sh          start NutmegDerby at http://localhost:8000/nutmeg.php
#   bash nutmeg-try.sh --reset  throw away the practice database and start fresh
#
# Everything it makes (settings and the practice database) lives in
# ~/nutmeg-try, apart from the code.  Needs PHP:
#   sudo apt install -y php-cli php-sqlite3 php-gd

set -e
HERE="$(cd "$(dirname "$0")" && pwd)"
DATA="$HOME/nutmeg-try"
PORT=8000
URL="http://localhost:$PORT"

if ! command -v php >/dev/null || ! php -m | grep -qi pdo_sqlite; then
  echo "PHP isn't installed yet. Run this first, then try again:"
  echo "  sudo apt install -y php-cli php-sqlite3 php-gd"
  exit 1
fi

if [ "$1" = "--reset" ]; then
  rm -rf "$DATA"
  echo "Practice database removed."
fi
mkdir -p "$DATA/config" "$DATA/data"

# DerbyNet's build normally makes this page header from a template (it isn't
# in git).  Without it, DerbyNet's own pages (setup, settings...) won't load.
if [ ! -f "$HERE/website/inc/banner.inc" ]; then
  sed 's/@BRANCH@/nutmeg-derby/g' "$HERE/templates/banner.inc" >"$HERE/website/inc/banner.inc"
fi

# PHP's built-in server doesn't hand environment variables to DerbyNet, so a
# tiny router tells it where the practice config and database live.
cat >"$DATA/router.php" <<'EOF'
<?php
$base = dirname(__FILE__);
$_SERVER['DERBYNET_CONFIG_DIR'] = $base . '/config';
$_SERVER['DERBYNET_DATA_DIR'] = $base . '/data';
$path = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
if (substr($path, -1) == '/') $path .= 'index.php';
$file = $_SERVER['DOCUMENT_ROOT'] . $path;
if (substr($path, -4) == '.php' && is_file($file)) {
  chdir(dirname($file));
  $_SERVER['SCRIPT_NAME'] = $path;
  $_SERVER['PHP_SELF'] = $path;
  require $file;
  return true;
}
return false;
EOF

php -S "localhost:$PORT" -t "$HERE/website" "$DATA/router.php" >"$DATA/server.log" 2>&1 &
SERVER=$!
trap 'kill $SERVER 2>/dev/null' EXIT
sleep 1
if ! kill -0 $SERVER 2>/dev/null; then
  echo "Couldn't start the server. Is something else using port $PORT?"
  cat "$DATA/server.log"
  exit 1
fi

# First run: make the practice database
if [ ! -f "$DATA/config/config-database.inc" ]; then
  echo "Setting up a practice database..."
  JAR="$DATA/cookies.txt"
  post() { curl -s -c "$JAR" -b "$JAR" "$URL/action.php" "$@"; }
  ok=1
  post --data-urlencode action=setup.nodata \
       --data-urlencode "connection_string=sqlite:$DATA/data/practice.sqlite3" \
       --data-urlencode dbuser= --data-urlencode dbpass= | grep -q '"success"' || ok=0
  post -d action=role.login -d name=RaceCoordinator -d password=doyourbest >/dev/null
  post -d action=database.execute -d script=schema | grep -q '"success"' || ok=0
  rm -f "$JAR"
  if [ $ok = 0 ]; then
    rm -f "$DATA/config/config-database.inc"
    echo "Setting up the practice database didn't work. Details are in $DATA/server.log"
    exit 1
  fi
fi

echo
echo "NutmegDerby is running:  $URL/nutmeg.php"
echo "Log in as RaceCoordinator, password: doyourbest"
echo "Press Ctrl+C here to stop it."
command -v xdg-open >/dev/null && xdg-open "$URL/login.php" >/dev/null 2>&1 || true
wait $SERVER
