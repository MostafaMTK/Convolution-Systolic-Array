#!/usr/bin/env python3
"""Live dashboard of the config optimization of base-optimized (Ubuntu-VLSI, WSL).

Serves index.html and /api/state on http://localhost:8766. Reads only real files:
  ~/flow-logs/opt/plan.json          stages, batches, verdicts, decisions (written by the operator)
  ~/flow-logs/opt/<name>-screen.log  screening run (LibreLane to step 56, then GLS)
  ~/flow-logs/opt/<name>-finish.log  confirmation (resume from step 57 to the end)
  ~/flow-logs/opt/batch-mem.log      free RAM per batch
  ~/opt-base-optimized/config/runs/  step folders (current step, step times)
  ~/opt-base-optimized/opt/          gls/<name>/, finish/<name>.txt, metrics/, provenance.txt, collect.py
  ~/csa/config/runs/local            the baseline run (step times for progress estimates)
Standard library only; one /proc sample every 5 s, the page state cached for 4 s.
Start: ./start.sh
"""
import calendar, collections, glob, http.server, importlib.util, json, math, os, re, shutil, socketserver, threading, time

HOME = os.path.expanduser("~")
HERE = os.path.dirname(os.path.abspath(__file__))
PORT = int(os.environ.get("VLSI_DASH_PORT", "8766"))
W = f"{HOME}/opt-base-optimized"
LOG = f"{HOME}/flow-logs/opt"
BASE_RUN = f"{HOME}/csa/config/runs/local"
PLAN = os.environ.get("OPT_PLAN", f"{LOG}/plan.json")
SAMPLE_S = 5
HISTORY = collections.deque(maxlen=1440)  # 1440 x 5 s = 2 h
CORES = os.cpu_count() or 1
TICK = os.sysconf("SC_CLK_TCK")
SUITES = ("public", "team", "ref")
STEPS = {"screen": (1, 56), "finish": (57, 76), "full": (1, 76)}
GLS_EST_S = 13 * 60  # only used before a measured GLS duration exists


def read(path, default=""):
    try:
        with open(path, encoding="utf-8", errors="replace") as f:
            return f.read()
    except OSError:
        return default


def tilde(p):
    return p.replace(HOME, "~") if p else p


def iso(ts):
    try:
        return calendar.timegm(time.strptime(ts, "%Y-%m-%dT%H:%M:%SZ"))
    except (ValueError, TypeError):
        return None


# ---------------------------------------------------------------- resources

def meminfo():
    m = {}
    for line in read("/proc/meminfo").splitlines():
        k, v = line.split(":", 1)
        m[k] = int(v.split()[0]) // 1024
    return m


def cpu_total():
    v = list(map(int, read("/proc/stat").split("\n")[0].split()[1:]))
    return sum(v), v[3] + v[4]


def sampler():
    t0, i0 = cpu_total()
    while True:
        time.sleep(SAMPLE_S)
        t1, i1 = cpu_total()
        busy = 1 - (i1 - i0) / max(t1 - t0, 1)
        m = meminfo()
        HISTORY.append({"t": time.time(), "cpu_cores": round(busy * CORES, 2),
                        "ram_used_mb": m["MemTotal"] - m["MemAvailable"], "ram_free_mb": m["MemAvailable"],
                        "swap_used_mb": m.get("SwapTotal", 0) - m.get("SwapFree", 0)})
        t0, i0 = t1, i1


def proc_list():
    """(pid, args, cwd, seconds, rss_mb) of every process; cheap enough every 4 s"""
    out = []
    up = float(read("/proc/uptime").split()[0])
    page = os.sysconf("SC_PAGE_SIZE")
    for d in os.listdir("/proc"):
        if not d.isdigit():
            continue
        args = read(f"/proc/{d}/cmdline").replace("\0", " ").strip()
        if not args:
            continue
        try:
            cwd = os.readlink(f"/proc/{d}/cwd")
        except OSError:
            cwd = ""
        st = read(f"/proc/{d}/stat")
        try:
            f = st[st.rfind(")") + 2:].split()
            secs = int(up - int(f[19]) / TICK)
            rss = int(read(f"/proc/{d}/statm").split()[1]) * page // 2**20
        except (IndexError, ValueError):
            secs, rss = 0, 0
        out.append((int(d), args, cwd, secs, rss))
    return out


def batch_mem():
    """lowest free RAM per batch, from batch-mem.log ('== batch <names> (<iso>)' then 'HH:MM:SS avail_MB=N')"""
    out, cur = [], None
    lines = []
    for f in sorted(glob.glob(f"{LOG}/*mem.log")):  # batch-mem.log (batch.sh), finish-mem.log (finish runs)
        lines += read(f).splitlines() + ["== end"]
    for line in lines:
        if line == "== end":
            cur = None
            continue
        m = re.match(r"== batch (.*?) \((\S+Z)\)", line)
        if m:
            cur = {"batch": m.group(1).replace(", -j", " -j").strip(), "start": m.group(2), "min_free_mb": None, "samples": 0}
            out.append(cur)
            continue
        m = re.search(r"avail_MB=(\d+)", line)
        if m and cur:
            v = int(m.group(1))
            cur["samples"] += 1
            cur["min_free_mb"] = v if cur["min_free_mb"] is None else min(cur["min_free_mb"], v)
    out.sort(key=lambda b: b["start"])
    return out[-20:]


# ---------------------------------------------------------------- baseline step times

def step_dirs(run):
    ds = glob.glob(os.path.join(run, "[0-9]*-*/"))
    return sorted(ds, key=lambda p: int(os.path.basename(p[:-1]).split("-")[0]))


def runtime_s(text):
    m = re.match(r"(\d+):(\d+):(\d+(?:\.\d+)?)", text.strip())
    return int(m.group(1)) * 3600 + int(m.group(2)) * 60 + float(m.group(3)) if m else None


BASE_STEPS = {}  # step number -> (name, seconds)
for _d in step_dirs(BASE_RUN):
    _n = int(os.path.basename(_d[:-1]).split("-")[0])
    BASE_STEPS[_n] = (os.path.basename(_d[:-1]), runtime_s(read(_d + "runtime.txt")) or 0.0)


def base_time(a, b):
    return sum(BASE_STEPS.get(i, ("", 0))[1] for i in range(a, b + 1))


# ---------------------------------------------------------------- results (collect.py, read-only)

_spec = importlib.util.spec_from_file_location("collect", f"{W}/opt/collect.py")
collect = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(collect)
_RES_CACHE = {}


def provenance():
    """name -> (base, own changes); later lines win (a config re-made)"""
    out = {}
    for line in read(f"{W}/opt/provenance.txt").splitlines():
        p = line.split("\t")
        if len(p) == 3:
            base = p[1].replace("from ", "").strip()
            base = None if base == "config/config.json" else re.sub(r"^config/opt-(.*)\.json$", r"\1", base)
            out[p[0]] = (base, [] if p[2] == "no change" else [x.strip() for x in p[2].split(", ") if x.strip()])
    return out


def changes(name, prov):
    """every change from config/config.json, following the --from chain"""
    seen, ch = set(), []
    while name in prov and name not in seen:
        seen.add(name)
        base, own = prov[name]
        ch = own + ch
        name = base
    merged = {}
    for c in ch:  # a later override of the same key wins
        merged[c.split("=", 1)[0]] = c
    return list(merged.values())


def metrics_for(name):
    """collect.py's row for a candidate, from its step-56 state or its saved snapshot; cached by mtime"""
    if name == "baseline":
        st, cfg = None, None
        snap = f"{W}/opt/metrics/baseline.json"
    else:
        st = collect.state56(f"{W}/config/runs/opt-{name}")
        cfg = f"{W}/config/opt-{name}.json"
        snap = f"{W}/opt/metrics/{name}.json"
    src = st if st and os.path.exists(st) else snap if os.path.exists(snap) else None
    if not src:
        return None
    key = tuple(os.path.getmtime(p) if os.path.exists(p) else 0 for p in
                (src, f"{W}/opt/gls/{name}/result.txt", f"{W}/opt/finish/{name}.txt"))
    c = _RES_CACHE.get(name)
    if c and c[0] == key:
        return c[1]
    try:
        if src == snap:
            data = json.load(open(snap))
        else:
            data = {"period": float(json.load(open(cfg))["CLOCK_PERIOD"]), "metrics": json.load(open(st))["metrics"]}
        r = collect.row(name, data)
    except (OSError, ValueError, KeyError) as e:
        r = {"name": name, "error": f"metrics unreadable: {e!r}"}
    _RES_CACHE[name] = (key, r)
    return r


# ---------------------------------------------------------------- one item (screen / finish / full)

def exit_line(text, kind):
    m = None
    for m in re.finditer(r"== (?:screen|finish|full) \S+ exit (\d+) after (\d+) min(?: \((\S+Z)\))?", text):
        pass
    return m


def gls_state(gdir, alive_procs):
    """GLS progress of one folder: suites done from their logs, the running suite from .out times"""
    if not os.path.isdir(gdir):
        return None
    lists = {s: sorted(os.path.basename(p)[:-3] for p in glob.glob(f"{gdir}/tests/{s}/*.in")) for s in SUITES}
    total = sum(len(v) for v in lists.values())
    sim = next((a for _, a, c, _, _ in alive_procs if c == gdir and "scripts/sim.sh" in a), None)
    vvp = next((a for _, a, c, _, _ in alive_procs if c == gdir and re.search(r"\bvvp\b", a)), None)
    cur_suite = None
    if sim:
        m = re.search(r"sim\.sh gls (\S+)", sim)
        cur_suite = (m.group(1) if m else "tests/public").rstrip("/").split("/")[-1]
    cur_test = None
    if vvp:
        m = re.search(r"\+test=\S*/(\S+)", vvp)
        cur_test = m.group(1) if m else None
    passed, failed, done = 0, [], 0
    suites = []
    for s in SUITES:
        txt = read(f"{gdir}/gls-{s}.log")
        res = re.findall(r"(?m)^tests/" + s + r"/(\S+): (PASS|FAIL)\s*$", txt)
        if res and s != cur_suite:
            p = sum(1 for _, r in res if r == "PASS")
            passed += p
            failed += [f"{s}/{t}" for t, r in res if r == "FAIL"]
            done += len(res)
            suites.append({"name": s, "count": len(lists[s]), "state": "done", "passed": p})
        elif s == cur_suite:
            vv = f"{gdir}/sim.vvp"
            n = 0
            if os.path.exists(vv):
                t0 = os.path.getmtime(vv)
                n = sum(1 for t in lists[s] if t != cur_test and os.path.exists(f"{gdir}/tests/{s}/{t}.out")
                        and os.path.getmtime(f"{gdir}/tests/{s}/{t}.out") >= t0)  # the running test opens its .out first
            done += n
            suites.append({"name": s, "count": len(lists[s]), "state": "running", "simulated": n})
        else:
            suites.append({"name": s, "count": len(lists[s]), "state": "waiting"})
    result = read(f"{gdir}/result.txt").strip()
    nl = f"{gdir}/final/nl/conv_accel.nl.v"  # copied once when gls.sh starts
    started = os.path.getmtime(nl) if os.path.exists(nl) else None
    finished = os.path.getmtime(f"{gdir}/result.txt") if result else None
    return {"suite": cur_suite, "test": cur_test, "done": done, "passed": passed, "failed": failed, "total": total,
            "suites": suites, "result": result, "running": bool(sim),
            "seconds": (finished or time.time()) - started if started else None}


def item_state(it, procs, gls_avg):
    name, kind = it["name"], it.get("kind", "screen")
    log = os.path.expanduser(it.get("log") or f"{LOG}/{name}-{kind}.log")
    run = os.path.expanduser(it.get("run") or f"{W}/config/runs/opt-{name}")
    gdir = os.path.expanduser(it.get("gls") or f"{W}/opt/gls/{name}")
    text = read(log)
    m0 = re.search(r"== \w+ \S+: (\S+Z)", text)
    start = iso(m0.group(1)) if m0 else None
    ex = exit_line(text, kind)
    tag = os.path.basename(run)
    alive = [p for p in procs if f"--run-tag {tag} " in p[1] + " " or f"/opt/{kind}.sh {name} " in p[1] + " "
             or (kind != "finish" and p[2] == gdir)]
    flow_alive = any("librelane" in p[1] or "nix-shell" in p[1] for p in alive if p[2] != gdir)
    a, b = STEPS[kind]
    out = {"name": name, "kind": kind, "log": tilde(log), "run": tilde(run), "start": start}
    # steps of this run (finish: only those from 57)
    steps = []
    for d in step_dirs(run):
        n = int(os.path.basename(d[:-1]).split("-")[0])
        if a <= n <= b:
            steps.append((n, os.path.basename(d[:-1]), os.path.exists(d + "state_out.json"), d))
    if not text:
        out.update(status="queued", phase="queued")
        return out
    if ex:
        rc = int(ex.group(1))
        end = iso(ex.group(3)) if ex.group(3) else os.path.getmtime(log)
        out["flow_exit"] = rc
        out["flow_seconds"] = (end - start) if start and end else int(ex.group(2)) * 60
    if not ex:
        phase = "flow" if flow_alive else ("waiting" if alive else "stopped")  # waiting: held by opt/gate.py
    elif kind == "finish":
        res = read(f"{W}/opt/finish/{name}.txt").strip()
        out["signoff"] = res
        phase = "done" if "signoff=" in res else ("checks" if alive else "stopped")
    elif out["flow_exit"] != 0:
        phase = "failed"
    else:
        g = gls_state(gdir, procs)
        out["gls"] = g
        phase = "done" if g and g["result"] else ("gls" if g and g["running"] else ("gls" if alive else "stopped"))
    if kind == "full" and ex and phase == "done":
        pass
    out["phase"] = phase
    # current step, time in step, progress
    done_steps = [s for s in steps if s[2]]
    cur = steps[-1] if steps and not steps[-1][2] and phase == "flow" else None
    now = time.time()
    if cur:
        cfg = cur[3] + "config.json"  # written when the step starts; the folder's ctime moves with every new file
        t_step = os.path.getmtime(cfg) if os.path.exists(cfg) else os.path.getctime(cur[3])
        out["step"] = {"num": cur[0], "name": cur[1], "of": b, "seconds": now - t_step,
                       "base_seconds": BASE_STEPS.get(cur[0], ("", None))[1]}
    elif done_steps:
        out["step"] = {"num": done_steps[-1][0], "name": done_steps[-1][1], "of": b, "seconds": None, "done": True}
    total_base = base_time(a, b)
    last_done = done_steps[-1][0] if done_steps else a - 1
    done_base = base_time(a, last_done)
    if cur:
        done_base += min(out["step"]["seconds"], 0.95 * (out["step"]["base_seconds"] or 0))
    flow_frac = 1.0 if ex else (done_base / total_base if total_base else 0)
    out["flow_frac"] = round(min(flow_frac, 1.0), 3)
    if phase in ("flow", "waiting", "gls", "checks"):
        out["elapsed"] = now - start if start else None
    else:  # finished: the flow's own time plus its GLS
        out["elapsed"] = (out.get("flow_seconds") or 0) + ((out.get("gls") or {}).get("seconds") or 0) or None
    # remaining time: baseline step times, scaled by how fast this run went so far (only once it has a sample)
    rem = None
    if phase in ("flow", "waiting") and start and done_base > 60:
        speed = min(max((now - start) / done_base, 0.5), 4.0)
        rem = (total_base - done_base) * speed + (gls_avg if kind == "screen" else 0)
    elif phase == "gls" and out.get("gls"):
        g = out["gls"]
        rem = max(gls_avg - (g["seconds"] or 0), 60)
    elif phase == "checks":
        rem = 60
    out["remaining_s"] = rem
    out["progress"] = 1.0 if phase == "done" else round(
        (0.75 * flow_frac + 0.25 * ((out["gls"]["done"] / max(out["gls"]["total"], 1)) if out.get("gls") else 0))
        if kind == "screen" else flow_frac, 3)
    # last error lines of a failed or stopped run
    if phase in ("failed", "stopped") or (kind == "finish" and "signoff=FAIL" in out.get("signoff", "")):
        errs = re.findall(r"(?m)^.*(?:\bERROR\b|\[ERROR|Traceback|failed).*$", text)
        out["error"] = (errs[-1].strip()[:300] if errs else "no ERROR line in the log")
    return out


# ---------------------------------------------------------------- the page state

def load_plan():
    try:
        return json.load(open(PLAN)), None
    except FileNotFoundError:
        return {"stages": []}, "plan.json not written yet"
    except ValueError as e:
        return {"stages": []}, f"plan.json unreadable: {e}"


def gls_average():
    ds = []
    for r in glob.glob(f"{W}/opt/gls/*/result.txt"):
        g = os.path.dirname(r)
        if os.path.basename(g) == "baseline" or not os.path.isdir(g + "/tests"):
            continue
        nl = g + "/final/nl/conv_accel.nl.v"
        if os.path.exists(nl):
            ds.append(os.path.getmtime(r) - os.path.getmtime(nl))
    ds = [d for d in ds if 60 < d < 7200]
    return (sum(ds) / len(ds), True) if ds else (GLS_EST_S, False)


def pct(v, b):
    return round(100 * (v - b) / b, 2) if isinstance(v, (int, float)) and isinstance(b, (int, float)) and b else None


_CACHE = {"t": 0, "v": None}
_LOCK = threading.Lock()


def state():
    with _LOCK:
        if time.time() - _CACHE["t"] < 4 and _CACHE["v"]:
            return _CACHE["v"]
        v = build()
        _CACHE.update(t=time.time(), v=v)
        return v


def build():
    now = time.time()
    plan, plan_err = load_plan()
    procs = proc_list()
    gls_avg, gls_measured = gls_average()
    prov = provenance()
    verdicts = plan.get("verdicts", {})
    # stages and items
    stages, items_all = [], {}
    for s in plan.get("stages", []):
        uniq, seen_it = [], set()  # plan.json may list the same run twice in a stage: show it once
        for it in s.get("items", []):
            k = (it["name"], it.get("kind", "screen"))
            if k not in seen_it:
                seen_it.add(k)
                uniq.append(it)
        its = [item_state(it, procs, gls_avg) for it in uniq]
        for it in its:
            items_all[(it["name"], it["kind"])] = it
        if s.get("status") in ("skipped", "done"):
            st = s["status"]
        elif not its:
            st = "next"
        elif any(i["phase"] in ("flow", "waiting", "gls", "checks") for i in its):
            st = "running"
        elif all(i["phase"] in ("done", "failed") for i in its):
            st = "done"
        elif any(i["phase"] == "stopped" for i in its):
            st = "stopped"
        else:
            st = "next"
        stages.append({"id": s.get("id"), "title": s.get("title"), "note": s.get("note", ""), "status": st,
                       "est_min": s.get("est_min"), "items": its})
    running_stages = [s for s in stages if s["status"] == "running"]
    current = running_stages[0] if running_stages else next((s for s in stages if s["status"] in ("next", "stopped")), None)
    # time left: the running stages' slowest item, then every waiting stage's estimate
    left, left_known = 0.0, True
    for s in stages:
        if s["status"] == "running":
            rs = [i["remaining_s"] for i in s["items"] if i["phase"] in ("flow", "waiting", "gls", "checks")]
            if any(r is None for r in rs):
                left_known = False
            left += max([r for r in rs if r is not None], default=0)
        elif s["status"] in ("next", "stopped") and s.get("est_min"):
            left += s["est_min"] * 60
    started = iso(plan.get("started"))
    # results
    base = metrics_for("baseline")
    names = set()
    for p in glob.glob(f"{W}/config/runs/opt-*"):
        names.add(os.path.basename(p)[4:])
    for p in glob.glob(f"{W}/opt/metrics/*.json"):
        names.add(os.path.basename(p)[:-5])
    names.discard("baseline")
    rows = []
    for n in sorted(names):
        r = metrics_for(n)
        if r and "error" not in r:
            r = dict(r)
            r["changes"] = changes(n, prov)
            for k in ("eff_ns", "time_ms", "area_mm2", "power_mW", "energy_uJ"):
                r[k + "_pct"] = pct(r[k], base[k]) if base else None
            r["TAE"] = round(math.exp(r["J"] - base["J"]), 4) if base else None
            r["TAE_pct"] = round(100 * (r["TAE"] - 1), 2) if base else None
            rows.append(r)
    fallback = plan.get("fallback")
    ok = [r for r in rows if r["gates"] == "ok" and r["gls"] == "PASS" and "FAIL" not in str(r["signoff"])
          and verdicts.get(r["name"], {}).get("verdict") not in ("rejected", "failed")]
    ok.sort(key=lambda r: r["J"])
    best = ok[:3]
    fb = next((r for r in rows if r["name"] == fallback), None)
    if fb and fb not in best:
        best.append(fb)
    # every config tried
    tried = []
    seen = set()
    for s in plan.get("stages", []):
        for it in s.get("items", []):
            if it.get("kind", "screen") != "screen" or it["name"] in seen:
                continue
            seen.add(it["name"])
            ist = items_all.get((it["name"], "screen"), {})
            r = next((x for x in rows if x["name"] == it["name"]), None)
            v = verdicts.get(it["name"], {})
            if v:
                status, reason = v.get("verdict"), v.get("reason", "")
            elif ist.get("phase") in ("flow", "waiting", "gls"):
                status, reason = "running", ist["phase"]
            elif ist.get("phase") == "queued":
                status, reason = "queued", ""
            elif ist.get("phase") == "failed":
                status, reason = "failed", ist.get("error", "flow failed")
            elif ist.get("phase") == "stopped":
                status, reason = "stopped", ist.get("error", "")
            elif r and r["gates"] != "ok":
                status, reason = "rejected", r["gates"]
            elif r and r["gls"] != "PASS":
                status, reason = "rejected", "GLS " + r["gls"]
            else:
                status, reason = "screened", "waiting for the decision"
            tried.append({"name": it["name"], "stage": s.get("title"), "changes": changes(it["name"], prov),
                          "status": status, "reason": reason,
                          "TAE_pct": r["TAE_pct"] if r else None, "eff_ns": r["eff_ns"] if r else None,
                          "log": tilde(f"{LOG}/{it['name']}-screen.log")})
    # events: the operator's, and from the logs
    events = [dict(e, source="plan") for e in plan.get("events", [])]
    for (n, k), it in items_all.items():
        if it.get("start"):
            events.append({"t": it["start"], "text": f"{k} {n} started", "log": it["log"]})
        if "flow_exit" in it:
            events.append({"t": (it["start"] or 0) + (it.get("flow_seconds") or 0),
                           "text": f"{k} {n}: LibreLane exit {it['flow_exit']} after {round((it.get('flow_seconds') or 0) / 60)} min",
                           "level": "error" if it["flow_exit"] else "", "log": it["log"]})
        g = it.get("gls")
        if g and g.get("result"):
            events.append({"t": os.path.getmtime(f"{W}/opt/gls/{n}/result.txt"), "text": f"GLS {n}: {g['result']}",
                           "level": "error" if "FAIL" in g["result"] else "", "log": tilde(f"{LOG}/{n}-gls.log")})
        if it.get("signoff"):
            events.append({"t": os.path.getmtime(f"{W}/opt/finish/{n}.txt"), "text": f"finish {n}: {it['signoff']}",
                           "level": "error" if "FAIL" in it["signoff"] else "", "log": it["log"]})
        if it.get("error"):
            events.append({"t": os.path.getmtime(os.path.expanduser(it["log"])), "text": f"{k} {n}: {it['error']}",
                           "level": "error", "log": it["log"]})
    for e in events:
        if isinstance(e.get("t"), str):
            e["t"] = iso(e["t"]) or 0
    events.sort(key=lambda e: -(e.get("t") or 0))
    m = meminfo()
    du = shutil.disk_usage(HOME)
    # running configs, for the per-run table
    running = [i for s in stages for i in s["items"] if i["phase"] in ("flow", "waiting", "gls", "checks", "stopped")
               and not (i["phase"] == "stopped"  # a stopped run with a verdict (stopped, rejected, failed) is over
                        and verdicts.get(i["name"], {}).get("verdict") in ("stopped", "rejected", "failed"))]
    dedup = {}
    for i in running:  # one row per run, even if two stages list it
        dedup.setdefault((i["name"], i["kind"]), i)
    running = list(dedup.values())
    for i in running:
        i["changes"] = changes(i["name"], prov) if i["kind"] != "full" else ["config/config.json as committed"]
    heavy = [p for p in procs if re.search(r"openroad|yosys|magic|klayout|netgen|vvp|iverilog|librelane", p[1])]
    return {
        "now": now, "plan_error": plan_err, "deadline": plan.get("deadline"), "started": started,
        "elapsed_s": now - started if started else None,
        "left_s": left if stages else None, "left_known": left_known, "gls_avg_s": gls_avg, "gls_measured": gls_measured,
        "current": {"title": current["title"], "status": current["status"]} if current else None,
        "stages": stages, "running": running, "fallback": fallback,
        "baseline": base, "best": best, "tried": tried, "events": events[:40], "decisions": plan.get("decisions", [])[-20:],
        "system": {"cores": CORES, "load": read("/proc/loadavg").split()[:3], "ram_total_mb": m["MemTotal"],
                   "ram_free_mb": m["MemAvailable"], "swap_total_mb": m.get("SwapTotal", 0),
                   "swap_used_mb": m.get("SwapTotal", 0) - m.get("SwapFree", 0),
                   "disk_free_gb": round(du.free / 2**30, 1), "disk_used_gb": round(du.used / 2**30, 1),
                   "heavy_procs": len(heavy), "heavy_rss_mb": sum(p[4] for p in heavy)},
        "history": list(HISTORY)[::2] if len(HISTORY) > 720 else list(HISTORY), "batch_mem": batch_mem(),
    }


class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def send(self, code, body, ctype):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path.startswith("/api/state"):
            try:
                self.send(200, json.dumps(state()).encode(), "application/json")
            except Exception as e:  # keep serving; the page shows the error
                import traceback
                self.send(500, json.dumps({"error": repr(e), "trace": traceback.format_exc()[-1500:]}).encode(), "application/json")
        elif self.path in ("/", "/index.html"):
            self.send(200, open(os.path.join(HERE, "index.html"), "rb").read(), "text/html; charset=utf-8")
        else:
            self.send(404, b"not found", "text/plain")


class Server(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True


if __name__ == "__main__":
    threading.Thread(target=sampler, daemon=True).start()
    Server(("0.0.0.0", PORT), Handler).serve_forever()
