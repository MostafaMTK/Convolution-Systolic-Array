#!/usr/bin/env bash
# planted_bugs.sh <repo> <tests dir>: plants one small bug at a time in a COPY of the base RTL; the hard tests must catch each one.
set -u; H=$(cd "$(dirname "$0")" && pwd); R=$1; T=$2; W=$(mktemp -d); miss=0
try() { # name, file, sed expression
  case "$1" in *"${ONLY:-}"*) ;; *) return;; esac
  rm -rf $W/r; mkdir $W/r; cp -r $R/rtl $R/tb $R/scripts $W/r/; cp -r $T $W/r/t
  sed -i "$3" $W/r/rtl/$2; cmp -s $W/r/rtl/$2 $R/rtl/$2 && { echo "NOT PLANTED  $1"; miss=1; return; }
  o=$(SHOW=0 timeout 300 bash $H/run_hard.sh $W/r $W/r/t rtl/files.f yes 6 2>&1)
  f=$(grep -l FAIL $W/r/t/check.txt >/dev/null && grep -oE '^t/[a-z_]+[0-9]+ job.*FAIL' $W/r/t/check.txt | sed 's#t/\([a-z]*\).*#\1#' | sort | uniq -c | tr -s ' \n' ' ')
  c=$(echo "$o" | grep -oE 'check errors: [0-9]+')
  if echo "$o" | grep -qE 'passed: ([0-9]+) of \1$' && [ "$c" = "check errors: 0" ]; then echo "MISSED       $1"; miss=1; else echo "caught       $1 | failing jobs:$f| internal $c"; fi
}
try "accumulator 23 bits instead of 24"          pe.v "s/wire \[23:0\] acc_next = .*/wire [23:0] acc_next = ((first_q ? 24'd0 : acc_q) + {8'd0, product}) \& 24'h7fffff;/"
try "rounds exact halves down"                   rescale.v "s/(33'd1 << (shift - 5'd1))/((33'd1 << (shift - 5'd1)) - 33'd1)/"
try "clamp above 254 missing (> 256)"            rescale.v "s/rounded > 33'd255/rounded > 33'd256/"
try "ring one row too large (24 -> 25)"          input_side.v "s/(row - free_row) < 7'd24/(row - free_row) < 7'd25/"
try "ignores a busy memory port"                 input_side.v "s/ && !p0_busy\[row\[0\]\]//"
try "row tail written while its port is busy"    input_side.v "s/pend_en && p0_busy\[pend_bank\]/1'b0/"
try "hold bytes not cleared between jobs"        output_side.v "s/if (job_accept)$/if (1'b0)/"
try "input hold not cleared between jobs"        input_side.v "0,/end else if (job_accept) begin/! s/hold     <= 24'd0;/hold <= hold;/"
try "output may overrun by one word"             output_side.v "s/occupied < 2'd2/occupied < 2'd3/"
try "rows released before they are written"      output_writer.v "s/rows_ready <= new_ready/rows_ready <= new_ready + 7'd1/"
try "kernel wraps one word late"                 weight_feeder.v "s/kernel_words\[5:0\] - 6'd1/kernel_words[5:0]/"
try "weight queue not emptied between jobs"      weight_feeder.v "/else if (job_accept)/,/end else/ s/fetch     <= 6'd0/fetch <= fetch/"
try "ring wrap wrong for the pixel feeders"      pixel_feeder.v "s/slot_sum >= 6'd24/slot_sum > 6'd24/"
try "bottom feeder: K=4 treated as large"        conv_accel.v "s/<= *5'd4/<= 5'd3/"
echo "missed or not planted: $miss"; rm -rf $W
