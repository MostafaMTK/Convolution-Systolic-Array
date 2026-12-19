#!/usr/bin/env bash
# RTL or gate-level simulation of every test in a folder, then check.py.
# Usage: scripts/sim.sh rtl|gls [tests/public] [overlapped]
#   overlapped: the overlapped-jobs version (rtl/files_overlapped.f, final_overlapped/) instead of the base
set -euo pipefail
MODE=${1:-rtl}; TESTS=${2:-tests/public}; V=${3:+_$3}
[ -f "rtl/files$V.f" ] || { echo "no such version: $3" >&2; exit 2; }
PDK=${PDK:-$(ls -d ~/.ciel/ciel/sky130/versions/*/sky130A | head -1)}
MACROS=$(ls "$PDK"/libs.ref/sky130_sram_macros/verilog/*.v)
CELLS="$PDK/libs.ref/sky130_fd_sc_hd/verilog"
# Grading uses Icarus 12.0, the apt version (FAQ, 14 Dec). Icarus 13 inside the LibreLane nix-shell fails
# on the SRAM models, so the apt binary is called by its full path.
IVERILOG=${IVERILOG:-/usr/bin/iverilog}; VVP=${VVP:-/usr/bin/vvp}
case "$("$IVERILOG" -V 2>&1 | head -1 || true)" in *"version 12.0"*) ;; *) echo "warning: $IVERILOG is not Icarus 12.0, the grading version" >&2 ;; esac
if [ "$MODE" = rtl ]; then
  "$IVERILOG" -g2005 -s tb_conv_accel -o sim.vvp -c "rtl/files$V.f" tb/tb_conv_accel.v $MACROS
else
  "$IVERILOG" -g2012 -DFUNCTIONAL -DUNIT_DELAY=#1 -s tb_conv_accel -o sim.vvp \
    tb/tb_conv_accel.v "final$V/nl/conv_accel.nl.v" \
    "$CELLS/primitives.v" "$CELLS/sky130_fd_sc_hd.v" $MACROS
fi
for t in "$TESTS"/*.in; do "$VVP" -n sim.vvp +test="${t%.in}"; done | grep -Ev " (Reading|Writing) " || true
python3 scripts/check.py "$TESTS"
