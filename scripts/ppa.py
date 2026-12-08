#!/usr/bin/env python3
"""ppa.py - the grading numbers of one run (project handout, Evaluation).

Usage: python3 scripts/ppa.py <final/metrics.json> <ref check log> [label]

  <ref check log>: output of `scripts/check.py tests/ref` (lines "...job n ...: PASS, C cycles")

  Time   = ref cycles x (CLOCK_PERIOD - tt setup worst slack)
  Area   = stdcell area + macro area          (die area not counted)
  Energy = power__total x Time
Prints a markdown table row plus the flow-cleanliness numbers.
"""
import json
import re
import sys

TT = "corner:nom_tt_025C_1v80"


def main():
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    m = json.load(open(sys.argv[1]))
    label = sys.argv[3] if len(sys.argv) > 3 else "run"
    cycles = [int(c) for c in re.findall(r"job \d+ .*: PASS, (\d+) cycles", open(sys.argv[2]).read())]
    period = float(json.load(open("config/config.json"))["CLOCK_PERIOD"])  # not in metrics.json
    ws = m.get(f"timing__setup__ws__{TT}", m.get("timing__setup__ws"))
    eff = period - ws
    total = sum(cycles)
    time_ns = total * eff
    area = m["design__instance__area__stdcell"] + m["design__instance__area__macros"]
    power = m["power__total"]
    energy_uj = power * time_ns * 1e-9 * 1e6
    flops = m.get("design__instance__count__class:sequential_cell", "?")
    print(f"## PPA: {label}\n")
    print("| cycles (K=3 / K=16 / total) | eff. period ns | time ms | stdcell mm2 | macro mm2 | area mm2 | power mW | energy uJ | flops |")
    print("|---|---|---|---|---|---|---|---|---|")
    cyc = " / ".join(str(c) for c in cycles) + f" / {total}"
    print(f"| {cyc} | {eff:.2f} | {time_ns / 1e6:.4f} | {m['design__instance__area__stdcell'] / 1e6:.3f} | "
          f"{m['design__instance__area__macros'] / 1e6:.3f} | {area / 1e6:.3f} | {power * 1e3:.2f} | "
          f"{energy_uj:.2f} | {flops} |")
    print("\n| check | value |\n|---|---|")
    for k in ["design__lvs_error__count", "antenna__violating__nets", "route__drc_errors",
              f"timing__setup_vio__count__{TT}", f"timing__hold_vio__count__{TT}",
              f"timing__hold__ws__{TT}", "magic__drc_error__count", "klayout__drc_error__count",
              "design__max_slew_violation__count", "design__max_cap_violation__count"]:
        print(f"| {k} | {m.get(k, '-')} |")


if __name__ == "__main__":
    main()
