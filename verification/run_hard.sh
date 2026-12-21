#!/usr/bin/env bash
# run_hard.sh <repo> <tests dir> <files list> <checks yes|no> <parallel> [icarus]
# Internal checks: hard_checks.v (base version) by default; CHECKS=overlap_checks.v for the overlapped version.
# Compiles once, runs every test, then the course's check.py. Verilator by default (fast); "icarus" = the grading simulator.
# SRAM models: $SRAM, or <repo>/sram by default.
: "${SRAM:=$(cd "$1" && pwd)/sram}"
set -u; R=$(cd "$1" && pwd); T=$(cd "$2" && pwd); F=$3; C=$4; J=$5; TOOL=${6:-verilator}
H=$(cd "$(dirname "$0")" && pwd); B=$(mktemp -d); cd "$R"
TOP=tb_conv_accel; X=(); [ "$C" = yes ] && { TOP=hard_top; X=("$H/${CHECKS:-hard_checks.v}"); }
if [ "$TOOL" = icarus ]; then
  iverilog -g2005 -s $TOP -o $B/sim.vvp -c "$F" tb/tb_conv_accel.v "${X[@]}" "$SRAM"/*.v || exit 2
  RUN="vvp -n $B/sim.vvp"
else                                   # unknown values become random bits: a design that relies on an X fails
  # Verilator needs a real falling edge for the reset (Icarus counts X -> 0 as one): copy of the testbench, 1 ns of rst_n = 1 first
  sed 's/rst_n = 1.b0;/rst_n = 1'"'"'b1; initial #1 rst_n = 1'"'"'b0;/' tb/tb_conv_accel.v > $B/tb.v; grep -q 'initial #1 rst_n' $B/tb.v || exit 2
  verilator --binary --timing -O3 --x-initial unique --x-assign unique -Wno-fatal -Wno-lint -Wno-style --top-module $TOP \
    -j 6 -Mdir $B/v $(cat "$F") $B/tb.v "${X[@]}" "$SRAM"/*.v -o sim > $B/build.log 2>&1 || { grep Error $B/build.log; exit 2; }
  RUN="$B/v/sim +verilator+rand+reset+2 +verilator+seed+${SEED:-7}"
fi
rm -f "$T"/*.out "$T"/*.log
ls -S "$T"/*.in | sed 's/\.in$//' | xargs -P "$J" -I{} sh -c "nice -n 12 $RUN +test={} > {}.log 2>&1"
python3 scripts/check.py "$T" > "$T/check.txt"; tail -1 "$T/check.txt"
grep ' job .*FAIL' "$T/check.txt" | sed "s#$T/##" | head -${SHOW:-8}
echo "SRAM read/write conflicts: $(cat "$T"/*.log | grep -c WARNING); internal check errors: $(cat "$T"/*.log | grep -c 'CHK\] ERROR'); check reports clean: $(cat "$T"/*.log | grep -c 'CHK\] errors 0 ')"
[ "$C" = yes ] && cat "$T"/*.log | grep 'CHK\] errors' | sed 's#port 0 #port #' | tr -dc '0-9 ,|\n' | awk -F'[|,]' '{for(i=2;i<=7;i++)s[i]+=$i} END{print "corner cycles reached: ring full " s[2] ", output full " s[3] ", tail blocked " s[4] ", weight denied " s[5] ", weight on port 0 " s[6] ", skid used " s[7]}'
rm -rf "$B"
