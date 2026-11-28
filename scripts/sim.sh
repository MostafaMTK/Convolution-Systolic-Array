#!/usr/bin/env bash
# RTL or gate-level simulation of every test in a folder, then check.py.
# Usage: scripts/sim.sh rtl|gls [tests/public]
set -euo pipefail
MODE=${1:-rtl}; TESTS=${2:-tests/public}
PDK=${PDK:-$(ls -d ~/.ciel/ciel/sky130/versions/*/sky130A | head -1)}
MACROS=$(ls "$PDK"/libs.ref/sky130_sram_macros/verilog/*.v)
CELLS="$PDK/libs.ref/sky130_fd_sc_hd/verilog"
if [ "$MODE" = rtl ]; then
  iverilog -g2005 -s tb_conv_accel -o sim.vvp -c rtl/files.f tb/tb_conv_accel.v $MACROS
else
  iverilog -g2012 -DFUNCTIONAL -DUNIT_DELAY=#1 -s tb_conv_accel -o sim.vvp \
    tb/tb_conv_accel.v final/nl/conv_accel.nl.v \
    "$CELLS/primitives.v" "$CELLS/sky130_fd_sc_hd.v" $MACROS
fi
for t in "$TESTS"/*.in; do vvp -n sim.vvp +test="${t%.in}"; done | grep -Ev " (Reading|Writing) " || true
python3 scripts/check.py "$TESTS"
