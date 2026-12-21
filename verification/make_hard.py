#!/usr/bin/env python3
"""make_hard.py <repo> <outdir> - hard tests for the conv_accel architecture, in the kit's format.

Uses the kit's gold model (<repo>/model/gold.py), so the expected outputs are the course's own.
  geo    every legal (N, K) pair, 735 of them, in random order, no stalls
  geost  every pair again, other data, with random stalls, late starts and random bytes in the unused padding
  wpos   kernels with a single 1, at every position (K = 16 and K = 2..8): finds a wrong pixel or weight address
  arith  exact sums built to sit on rounding and clamp edges, every shift 0..31, the largest sums
  trans  many short jobs back to back, extreme size changes: state left over from the previous job
  stall  very long freezes and trickles on either stream, at the kernel sizes where the controller changes behaviour
"""
import math, os, random, sys
repo, out = sys.argv[1:3]
sys.path.insert(0, os.path.join(repo, "model"))
import gold
R = random.Random(307)
rnd = lambda c, hi=256: [R.randrange(hi) for _ in range(c)]


def mid_scale(K):
    """M, s that put typical sums of random data in the middle of 0..255."""
    M = R.choice([1, 3, 77, 128, 255, R.randint(1, 255)])
    return M, max(0, min(31, round(math.log2(K * K * 16256 * M / R.choice([60, 128, 200])))))


def job(N, K, M=None, s=None, kernel=None, image=None):
    if M is None:
        M, s = mid_scale(K)
    return dict(N=N, K=K, M=M, s=s, kernel=kernel or rnd(K * K), image=image or rnd(N * N))


def save(name, jobs, **kw):
    gold.write_test(os.path.join(out, name), jobs, **kw)


# ---- geo / geost: every (N, K)
pairs = [(N, K) for N in range(16, 65) for K in range(2, 17)]
assert len(pairs) == 735
STALL = [((20, 3), (0, 1)), ((0, 1), (20, 3)), ((30, 6), (30, 6)), ((60, 2), (5, 40)), ((5, 60), (50, 3)), ((100, 1), (50, 1)), ((10, 10), (90, 4))]
for tag in ("geo", "geost"):
    R.shuffle(pairs)
    for f in range(49):
        kw = {}
        if tag == "geost":
            a, b = STALL[f % 7]
            kw = dict(stall_in=a, stall_out=b, start_delay=R.choice([0, 1, 3, 7, 50]), seed=f + 1)
        save(f"{tag}{f:02d}", [job(N, K) for N, K in pairs[15 * f:15 * f + 15]], **kw)

import subprocess
subprocess.run([sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), "garbage_padding.py"), out, "geost"], check=True)

# ---- wpos: one weight is 1, the rest 0; M = 1, s = 0 copies the image, shifted by the weight's position
one = lambda K, p: [int(i == p) for i in range(K * K)]
pos = [(16, p) for p in range(256)] + [(K, p) for K in range(2, 9) for p in range(K * K)]
jobs = [job(R.randint(max(17, K + 1), 26), K, 1, 0, one(K, p)) for K, p in pos]
for f in range(0, len(jobs), 48):
    save(f"wpos{f // 48:02d}", jobs[f:f + 48])


# ---- arith: N = K = 16 gives one output pixel whose sum can be chosen exactly
def exact(T):
    """kernel, image (16 x 16) with sum of products = T <= 256*255*255, cells in random places."""
    q, r = divmod(T, 65025)
    cells = [(255, 255)] * q + ([(255, r // 255), (r % 255, 1)] if r else [])
    cells = (cells + [(0, 0)] * 256)[:max(256, len(cells))]
    R.shuffle(cells)
    return [w for _, w in cells], [p for p, _ in cells]


TOP = 256 * 65025
edge = []
for s in range(32):
    for M in {1, 255, 128, R.randrange(1, 256, 2), 2 ** R.randrange(8)}:
        for q in {0, 1, R.randrange(2, 253), 254, 255}:            # target out = q + 1/2 exactly, and one sum below
            T = math.ceil((2 * q + 1) * 2 ** s / (2 * M))
            edge += [(T + d, M, s) for d in (-1, 0) if 0 <= T + d <= TOP - 65025]
R.shuffle(edge)
edge = [(0, 255, 0), (TOP, 255, 31), (TOP, 255, 24), (TOP, 255, 23), (TOP, 1, 16), (TOP, 1, 17), (1, 1, 1), (1, 1, 0), (1, 255, 0), (256, 1, 0), (255, 1, 0)] + edge
jobs = [job(16, 16, M, s, *exact(T)) for T, M, s in edge if T == TOP or divmod(T, 65025)[0] <= 254]
jobs = jobs[:64 * 10]
for f in range(0, len(jobs), 64):
    save(f"arith{f // 64:02d}", jobs[f:f + 64])
full = [255]
save("arith90", [job(N, K, 255, max(0, math.ceil(math.log2(K * K * 65025 * 255 / 255.4))), full * K * K, full * N * N)
                 for N, K in [(64, 16), (63, 15), (24, 16), (31, 16), (40, 9), (16, 2), (17, 3)]])
checker = [255 * ((r + c) & 1) for r in range(64) for c in range(64)]
save("arith91", [job(64, 16, 255, 23, [255] * 256, checker), job(64, 2, 255, 0, [0, 1, 1, 0], checker), job(64, 3, 1, 0, [0] * 9, checker)])

# ---- trans: job to job
ext = [(64, 2), (16, 16), (64, 16), (16, 2), (63, 2), (17, 16), (24, 16), (25, 16), (32, 5), (33, 4)]
save("trans00", [job(*R.choice(ext[:4])) for _ in range(14)])
save("trans01", [job(*p) for p in ext + ext[::-1]])
for f in range(2, 8):                                             # short jobs: every start alignment, tiny outputs
    js = []
    for _ in range(50):
        N = R.randint(16, 20)
        js.append(job(N, R.choice([2, 3, 4, 5, 12, 13, 14, 15, 16, N if N <= 16 else 16])))
    save(f"trans{f:02d}", js, start_delay=[0, 0, 1, 2, 5, 9][f - 2], seed=f,
         stall_out=(0, 1) if f % 2 else (40, 5), stall_in=(0, 1) if f < 5 else (25, 4))
save("trans08", [job(16, 16, 255, 0, [0] * 256, [0] * 256) if i % 2 else job(16 + i % 5, 16, 255, 0, [255] * 256) for i in range(40)])

# ---- stall: freezes and trickles
K_EDGE = [2, 3, 4, 5, 8, 13, 14, 15, 16]
prof = dict(freeze_out=((0, 1), (1, 3000)), freeze_in=((1, 3000), (0, 1)), slow_out=((0, 1), (97, 12)), slow_in=((100, 6), (0, 1)),
            both=((2, 900), (2, 900)), ping=((100, 1), (50, 1)))
for i, (nm, (a, b)) in enumerate(prof.items()):
    for half in range(2):
        ks = K_EDGE[half::2]
        save(f"stall_{nm}{half}", [job(N, K) for N, K in zip([64, 25, 47, 24, 33][i % 5:] + [64, 25, 47, 24, 33], ks)], stall_in=a, stall_out=b, seed=40 + i, start_delay=i)
print(len([f for f in os.listdir(out) if f.endswith(".in")]), "tests,", sum(open(os.path.join(out, f)).read().count("job ") for f in os.listdir(out) if f.endswith(".in")), "jobs")
