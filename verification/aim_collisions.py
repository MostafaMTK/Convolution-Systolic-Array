#!/usr/bin/env python3
"""aim_collisions.py <repo> <outdir> <tests> <seed> - tests aimed at the overlapped version's image-RAM sharing.

Each test alternates a large job (N 58..64, so the last tiles reach past row or column 63) with a small one, and
starts it so that the next job's first image rows arrive while the large job computes its LAST band. Before the
fix in rtl/overlapped/pixel_feeder.v, reads past row 63 wrapped to rows 0..6 and could meet that write in the same
cycle (the SRAM model prints "Writing and reading ... simultaneously"). Run with overlap_checks.v, which counts
such collisions: 3,000 tests gave 50 collisions in 45 tests before the fix and 0 after (21 Dec 2026).
"""
import os, random, sys
from multiprocessing import Pool
repo, out, files, seed = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
sys.path.insert(0, os.path.join(repo, "model"))
import gold


def one(f):
    R = random.Random(seed * 7919 + f); jobs = []
    N = R.randint(58, 64); K = R.choice([2, 3, 4, 5, 6, 7, 8, 12, 15, 16]); k2 = R.choice([2, 3, 4, 5])
    W = N - K + 1; B = (W + 7) // 8; P = (K + 7 + 3) // 4 * 4; band = B * K * P   # bands, period, cycles per band
    lo = (B - 1) * band                                                             # start of the last band
    d = R.randint(lo, lo + band) - (k2 * k2 + 3) // 4 - R.randint(0, 40)          # start delay: land in it
    for _ in range(3):
        for n, k in [(N, K), (R.choice([16, 17, 18, 19, 23, 33, 61, 64]), k2)]:
            M = R.randint(1, 255); s = max(0, min(31, (k * k * 16256 * M // 110).bit_length() - 1))
            jobs.append(dict(N=n, K=k, M=M, s=s, kernel=[R.randrange(256) for _ in range(k * k)],
                             image=[R.randrange(256) for _ in range(n * n)]))
    st_in = R.choice([(0, 1), (0, 1), (R.randint(1, 50), R.randint(1, 12)), (R.randint(60, 95), R.randint(2, 20))])
    st_out = R.choice([(0, 1), (0, 1), (R.randint(1, 30), R.randint(1, 5))])
    gold.write_test(f"{out}/aim{f:04d}", jobs, st_in, st_out, max(0, d), f + 1)
    return len(jobs)


if __name__ == "__main__":
    os.makedirs(out, exist_ok=True)
    with Pool(12) as p:
        print(sum(p.imap_unordered(one, range(files), 8)), "jobs in", files, "tests")
