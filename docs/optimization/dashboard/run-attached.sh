#!/usr/bin/env bash
# Run the config-optimization dashboard in the foreground on http://localhost:8766.
# Start it from Windows as a long-running (background) task, so the wsl.exe session stays attached:
#   bash docs/optimization/dashboard/run-attached.sh
# (A detached start with setsid/nohup died when its starting shell exited, on 18 Dec.)
# Copies the latest server.py / index.html, stops an older copy (pid file), then runs the server.
SRC=$(cd "$(dirname "$0")" && pwd)
DST=$HOME/vlsi-dash-opt
mkdir -p "$DST" && cp "$SRC"/server.py "$SRC"/index.html "$DST"/
cd "$DST"
if [ -f server.pid ] && kill -0 "$(cat server.pid)" 2>/dev/null; then kill "$(cat server.pid)"; sleep 1; fi
echo $$ > server.pid
exec env VLSI_DASH_PORT=${VLSI_DASH_PORT:-8766} nice -n 15 python3 server.py
