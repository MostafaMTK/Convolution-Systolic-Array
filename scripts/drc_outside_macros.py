#!/usr/bin/env python3
"""Count DRC violations inside and outside the SRAM macros.

Reads every DRC marker database (.lyrdb / .xml, KLayout format, as written by both
Magic.DRC and KLayout.DRC) of a LibreLane run, and the macro outlines from
config/config.json (instance location + LEF SIZE). Exits 1 if any violation is
outside the macros. Since issue #1 there is no DRC waiver: Magic checks the macros
through the PDK abstract views (MAGIC_DRC_MAGLEFS) and both checks stop the flow, so
this is a cross-check that the signoff DRC reports are 0 inside and outside the macros.

Usage: scripts/drc_outside_macros.py <run dir> [PDK]
"""
import collections, glob, json, os, re, sys

run = sys.argv[1]
pdk = sys.argv[2] if len(sys.argv) > 2 else sorted(
    glob.glob(os.path.expanduser("~/.ciel/ciel/sky130/versions/*/sky130A")) +
    glob.glob(os.path.expanduser("~/.ciel/sky130A")))[0]
cfg = json.load(open("config/config.json"))

boxes = []
for macro, m in cfg["MACROS"].items():
    lef = m["lef"][0].replace("pdk_dir::", pdk + "/")
    w, h = map(float, re.search(r"SIZE\s+([\d.]+)\s+BY\s+([\d.]+)", open(lef).read()).groups())
    for inst, i in m["instances"].items():
        x, y = i["location"]
        if i["orientation"] in ("E", "W", "FE", "FW", "R90", "R270"):
            w, h = h, w
        boxes.append((inst, x, y, x + w, y + h))

def inside(x, y):
    return any(x0 - 0.5 <= x <= x1 + 0.5 and y0 - 0.5 <= y <= y1 + 0.5 for _, x0, y0, x1, y1 in boxes)

# Streamed scan (the reports can be several GB): each marker is
# <item>...<category>'rule'</category>...<value>shape: (x,y;...)</value>...</item>
ITEM = re.compile(r"<item>.*?<category>'?([^<']*)'?</category>.*?<value>[^(<]*\((-?[\d.]+),(-?[\d.]+)", re.S)

def scan(path):
    n_in = n_out = 0
    rules = collections.Counter()
    buf = ""
    with open(path, encoding="utf-8", errors="replace") as f:
        while True:
            chunk = f.read(1 << 24)
            buf += chunk
            last = buf.rfind("</item>")
            if last < 0 and chunk:
                continue
            part, buf = (buf, "") if not chunk else (buf[: last + 7], buf[last + 7:])
            for rule, x, y in ITEM.findall(part):
                if inside(float(x), float(y)):
                    n_in += 1
                else:
                    n_out += 1
                    rules[rule] += 1
            if not chunk:
                return n_in, n_out, rules

dbs = sorted(f for f in glob.glob(os.path.join(run, "*drc*", "**", "*"), recursive=True)
             if f.endswith((".lyrdb", ".xml")) and "drc" in os.path.basename(f).lower())
bad = 0
for db in dbs:
    n_in, n_out, out_rules = scan(db)
    print(f"{os.path.relpath(db, run)}: {n_in} inside macros, {n_out} outside")
    for r, c in out_rules.most_common(10):
        print(f"    {c:8d}  {r}")
    bad += n_out
print("macros:", ", ".join(f"{b[0]} ({b[1]:.0f},{b[2]:.0f})-({b[3]:.0f},{b[4]:.0f})" for b in boxes))
if not dbs:
    print("no DRC reports found"); sys.exit(1)
sys.exit(1 if bad else 0)
