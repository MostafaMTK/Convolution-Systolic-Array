#!/usr/bin/env python3
"""make_gate.py <repo> <outdir> - the hardest cases in few cycles, for gate-level simulation (slow)."""
import math, os, random, sys
repo, out = sys.argv[1:3]; sys.path.insert(0, os.path.join(repo, "model")); import gold
R = random.Random(2012); TOP = 256 * 65025
rnd = lambda c: [R.randrange(256) for _ in range(c)]
def job(N, K, M=None, s=None, k=None, i=None):
    M = M or R.randint(1, 255)
    s = round(math.log2(K * K * 16256 * M / 110)) if s is None else s
    return dict(N=N, K=K, M=M, s=max(0, min(31, s)), kernel=k or rnd(K * K), image=i or rnd(N * N))
def exact(T):
    q, r = divmod(T, 65025); c = [(255, 255)] * q + ([(255, r // 255), (r % 255, 1)] if r else []); c = (c + [(0, 0)] * 256)[:256]; R.shuffle(c)
    return [w for _, w in c], [p for p, _ in c]
edge = [(TOP, 255, 31), (TOP, 255, 24), (TOP, 1, 16), (TOP, 1, 17), (0, 255, 0), (TOP, 255, 0)]
for s in (1, 4, 9, 13, 16, 20, 23, 24):                        # exact half and one below, at 0/1 and 254/255
    for q in (0, 254):
        T = math.ceil((2 * q + 1) * 2 ** s / 2)
        edge += [(T + d, 1, s) for d in (-1, 0) if T <= TOP - 65025]
gold.write_test(f"{out}/g1_round_clamp", [job(16, 16, M, s, *exact(T)) for T, M, s in edge])
gold.write_test(f"{out}/g2_job_to_job", [job(*p) for p in [(64, 2), (16, 16), (24, 16), (16, 2), (25, 15), (17, 16), (33, 4), (16, 3), (26, 5), (23, 14)]])
gold.write_test(f"{out}/g3_both_stalled", [job(*p) for p in [(25, 16), (31, 3), (27, 4), (30, 13), (41, 8)]], (40, 12), (60, 8), 7, 3)
gold.write_test(f"{out}/g4_long_freezes", [job(*p) for p in [(47, 5), (39, 16), (35, 2)]], (1, 400), (1, 900), 3, 4)
gold.write_test(f"{out}/g5_largest_sums", [job(64, 16, 255, 24, [255] * 256, [255] * 4096), job(63, 15, 254, 23, [255] * 225, [255 * ((r * 63 + c) % 3 > 0) for r in range(63) for c in range(63)])])
gold.write_test(f"{out}/g6_slow_output", [job(*p) for p in [(64, 3), (45, 7), (50, 10)]], (0, 1), (90, 10), 0, 6)
