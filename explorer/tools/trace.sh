#!/usr/bin/env bash
# Writes iverilog reference traces (VCD) of one design's real RTL for the explorer's model tests.
# Usage (from explorer/): bash tools/trace.sh <design> [test ...]
#   design: base | pipeline | base-optimized | weight-stationary | ws-optimized   (a folder of ../designs)
#   test:   a path under ../tests without the extension; default: public/p1 .. public/p6
# Output: traces/<design>/<test>.vcd, plus the test's .in and .exp files.
set -euo pipefail
HERE=$(cd "$(dirname "$0")/.." && pwd)
REPO=$(cd "$HERE/.." && pwd)
DESIGN=${1:?usage: trace.sh <design> [test ...]}
shift
SRC="$REPO/designs/$DESIGN"
[ -d "$SRC/rtl" ] || { echo "no design folder $SRC" >&2; exit 1; }
OUT="$HERE/traces/$DESIGN"
PDK=${PDK:-$(ls -d ~/.ciel/ciel/sky130/versions/*/sky130A | head -1)}
V="$PDK/libs.ref/sky130_sram_macros/verilog"
mkdir -p "$OUT"
cd "$SRC"
iverilog -g2005 -s tb_conv_accel -o "$OUT/sim.vvp" -c rtl/files.f tb/tb_conv_accel.v \
  "$V/sky130_sram_1kbyte_1rw1r_32x256_8.v" "$V/sky130_sram_2kbyte_1rw1r_32x512_8.v"
TESTS=${*:-public/p1 public/p2 public/p3 public/p4 public/p5 public/p6}
for t in $TESTS; do
  name=$(basename "$t")
  ( cd "$OUT" && vvp -n sim.vvp +test="$REPO/tests/$t" +out="$OUT/$name.out" +vcd \
      | grep -Ev " (Reading|Writing) " | grep '\[TB\]' || true
    mv tb_conv_accel.vcd "$name.vcd" )
  cp "$REPO/tests/$t.in" "$REPO/tests/$t.exp" "$OUT/"
done
ls -la "$OUT"
