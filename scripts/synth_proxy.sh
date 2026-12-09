#!/usr/bin/env bash
# synth_proxy.sh <repo>: flop count + stdcell area estimate (sky130_fd_sc_hd tt)
cd "$1"
PDK=$(ls -d ~/.ciel/ciel/sky130/versions/*/sky130A | head -1)
LIB=$PDK/libs.ref/sky130_fd_sc_hd/lib/sky130_fd_sc_hd__tt_025C_1v80.lib
Y=${YOSYS:-yosys}
FILES=$(grep -v '^ *$' rtl/files.f | tr '\n' ' ')
MAC="$PDK/libs.ref/sky130_sram_macros/verilog/sky130_sram_1kbyte_1rw1r_32x256_8.v $PDK/libs.ref/sky130_sram_macros/verilog/sky130_sram_2kbyte_1rw1r_32x512_8.v"
$Y -q -l /tmp/synth_$$.log -p "read_verilog -lib $MAC; read_verilog $FILES; synth -flatten -top conv_accel; dfflibmap -liberty $LIB; abc -liberty $LIB; opt_clean; tee -o /tmp/stat_$$.txt stat -liberty $LIB" >/dev/null 2>&1
grep -E 'Chip area|cells$' /tmp/stat_$$.txt | head -3
grep -E 'sky130_fd_sc_hd__(df|ed|sdf)' /tmp/stat_$$.txt | awk '{s+=$1} END {print "flops", s}'
