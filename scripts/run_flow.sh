#!/usr/bin/env bash
# Full RTL-to-GDS run + checks, for a Codespace (or any Linux box with Docker).
# Usage: scripts/run_flow.sh            (log: flow_run.log, results: final/)
set -uo pipefail
cd "$(dirname "$0")/.."
export PDK_ROOT=${PDK_ROOT:-$HOME/.ciel}
PDK_HASH=8afc8346a57fe1ab7934ba5a6056ea8b43078e71
command -v iverilog >/dev/null || { sudo rm -f /etc/apt/sources.list.d/yarn.list; sudo apt-get update -qq && sudo apt-get install -y -qq iverilog; }
python3 -m librelane --version 2>/dev/null | grep -q 3.0.14 || pip install -q librelane==3.0.14 ciel
ciel enable --pdk-root "$PDK_ROOT" --pdk-family sky130 $PDK_HASH

echo "== RTL simulation"; scripts/sim.sh rtl tests/public || exit 1

echo "== LibreLane flow ($(nproc) cores) $(date -u +%H:%M)"
# --dockerized needs a TTY; `script` gives it one even when run in the background
script -qec "python3 -m librelane --dockerized --pdk-root $PDK_ROOT --pdk sky130A --manual-pdk \
  --run-tag ci --overwrite --skip KLayout.Render config/config.json" /dev/null
FLOW=$?
echo "== flow exit $FLOW $(date -u +%H:%M)"
rm -rf final; [ -d config/runs/ci/final ] && cp -r config/runs/ci/final final
python3 scripts/ci_summary.py config/runs/ci
echo "== DRC outside SRAM macros"; python3 scripts/drc_outside_macros.py config/runs/ci "$PDK_ROOT/sky130A"; DRC=$?
GLS=1; if [ -f final/nl/conv_accel.nl.v ]; then echo "== Gate-level simulation"; scripts/sim.sh gls tests/public; GLS=$?; fi
echo "== RESULT flow=$FLOW drc_outside=$DRC gls=$GLS"
[ $FLOW -eq 0 ] && [ $DRC -eq 0 ] && [ $GLS -eq 0 ]
