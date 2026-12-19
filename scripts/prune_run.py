#!/usr/bin/env python3
"""Shrink a LibreLane run dir so it fits in the GitHub Actions cache and can be
resumed with `--from <step>` for any step after detailed routing.

Keeps every file a step's state_out.json points to (from detailed routing on), all
small files (logs, json, reports < 1 MB), and deletes other large files.
Usage: scripts/prune_run.py <run dir>
"""
import glob, json, os, sys

run = sys.argv[1]
steps = sorted((d for d in glob.glob(os.path.join(run, "[0-9]*-*")) if os.path.isdir(d)),
               key=lambda d: int(os.path.basename(d).split("-")[0]))
start = next((i for i, d in enumerate(steps) if "detailedrouting" in d), 0)

keep = set()
def collect(v):
    if isinstance(v, str):
        if os.path.isabs(v) or v.startswith(run):
            keep.add(os.path.realpath(v))
    elif isinstance(v, dict):
        for x in v.values(): collect(x)
    elif isinstance(v, list):
        for x in v: collect(x)
for d in steps[start:]:
    f = os.path.join(d, "state_out.json")
    if os.path.exists(f):
        collect(json.load(open(f)))

freed = 0
for root, _, files in os.walk(run):
    for name in files:
        p = os.path.join(root, name)
        if os.path.islink(p):
            continue
        size = os.path.getsize(p)
        if size > (1 << 20) and os.path.realpath(p) not in keep:
            os.remove(p); freed += size
print(f"pruned {freed / 2**30:.2f} GiB; kept {len(keep)} state files from {os.path.basename(steps[start]) if steps else '-'} on")
