#!/usr/bin/env python3
"""Markdown summary of a LibreLane run (for the GitHub step summary)."""
import glob, json, os, sys

run = sys.argv[1] if len(sys.argv) > 1 else "config/runs/ci"
m_path = os.path.join(run, "final", "metrics.json")
print(f"## LibreLane run `{run}`\n")
if not os.path.exists(m_path):
    steps = sorted(d for d in glob.glob(os.path.join(run, "*-*")) if os.path.isdir(d))
    print("**Flow did not finish.** Last step reached: `%s`\n" % (os.path.basename(steps[-1]) if steps else "none"))
    sys.exit(0)
m = json.load(open(m_path))
keys = [
    ("Die area (um2)", "design__die__area"), ("Core area (um2)", "design__core__area"),
    ("Std cell count", "design__instance__count__stdcell"),
    ("Power total (W)", "power__total"),
    ("Setup WS (ns)", "timing__setup__ws"), ("Setup TNS", "timing__setup__tns"),
    ("Hold WS (ns)", "timing__hold__ws"), ("Hold TNS", "timing__hold__tns"),
    ("Setup violations", "timing__setup_vio__count"), ("Hold violations", "timing__hold_vio__count"),
    ("Max slew violations", "design__max_slew_violation__count"),
    ("Max cap violations", "design__max_cap_violation__count"),
    ("Magic DRC errors", "magic__drc_error__count"), ("KLayout DRC errors", "klayout__drc_error__count"),
    ("LVS errors", "design__lvs_error__count"),
    ("Antenna violating nets", "antenna__violating__nets"),
    ("Route DRC errors", "route__drc_errors"),
    ("Disconnected pins", "design__disconnected_pin__count"),
]
print("| Metric | Value |\n|---|---|")
for label, k in keys:
    print(f"| {label} | {m.get(k, '—')} |")
