#!/usr/bin/env bash
# (Re)start the config-optimization dashboard in Ubuntu-VLSI: http://localhost:8766
# (the old dashboard, vlsi-dash, uses 8765 and is left as it was).
# Copies the files from the Windows project folder, stops the old server (pid file), starts a new one.
# NOTE (18 Dec): a server started this way died when the calling wsl.exe session ended. Prefer run-attached.sh,
# started as a long-running task; use this script only from a shell that stays open.
set -u
SRC=$(cd "$(dirname "$0")" && pwd)
DST=$HOME/vlsi-dash-opt
mkdir -p "$DST"
cp "$SRC"/server.py "$SRC"/index.html "$DST"/
cd "$DST"
if [ -f server.pid ] && kill -0 "$(cat server.pid)" 2>/dev/null; then kill "$(cat server.pid)"; sleep 1; fi
python3 -m py_compile server.py || exit 1
VLSI_DASH_PORT=${VLSI_DASH_PORT:-8766} setsid nohup nice -n 15 python3 server.py > server.log 2>&1 < /dev/null &
echo $! > server.pid
echo "dashboard pid $(cat server.pid) on http://localhost:${VLSI_DASH_PORT:-8766}"
