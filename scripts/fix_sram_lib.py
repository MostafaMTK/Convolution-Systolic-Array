#!/usr/bin/env python3
"""Copy the SRAM macro .lib files used by the design into config/lib with the
known max_transition bug fixed (VLSIDA/sky130_sram_macros issue #4).

The shipped files give addr0, addr1 and wmask0 a max_transition of 0.04 ns, which
no sky130 cell can meet (RSZ-0090). The vendor's fix (OpenRAM PR #306) makes it the
library default, 0.5 ns. Only those three buses are changed.

Usage: python3 scripts/fix_sram_lib.py [PDK]   (PDK defaults to ~/.ciel/.../sky130A)
"""
import glob, os, re, sys

MACROS = ["sky130_sram_2kbyte_1rw1r_32x512_8", "sky130_sram_1kbyte_1rw1r_32x256_8"]
BUSES = {"addr0", "addr1", "wmask0"}

pdk = sys.argv[1] if len(sys.argv) > 1 else sorted(
    glob.glob(os.path.expanduser("~/.ciel/ciel/sky130/versions/*/sky130A")))[0]
out_dir = os.path.join(os.path.dirname(__file__), "..", "config", "lib")
os.makedirs(out_dir, exist_ok=True)

for m in MACROS:
    name = f"{m}_TT_1p8V_25C.lib"
    src = os.path.join(pdk, "libs.ref", "sky130_sram_macros", "lib", name)
    lines = open(src).read().split("\n")
    bus, changed = None, 0
    for i, line in enumerate(lines):
        b = re.match(r"\s*bus\((\w+)\)", line)
        if b:
            bus = b.group(1)
        elif re.match(r"\s*pin\(", line) and "[" not in line:
            bus = None
        if bus in BUSES and re.search(r"max_transition\s*:\s*0\.04\s*;", line):
            lines[i] = re.sub(r"0\.04", "0.5", line)
            changed += 1
    assert changed == 3, f"{name}: expected 3 fixes, made {changed}"
    open(os.path.join(out_dir, name), "w").write("\n".join(lines))
    print(f"{name}: {changed} max_transition values 0.04 -> 0.5")
