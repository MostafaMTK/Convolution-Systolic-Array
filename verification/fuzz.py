#!/usr/bin/env python3
"""fuzz.py <repo> <outdir> <files> <seed> - random tests in the course's format, over the full legal range."""
import os, random, sys
from multiprocessing import Pool
repo, out, files, seed = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
sys.path.insert(0, os.path.join(repo, "model"))
import gold
def one(f):
    R = random.Random(seed * 100003 + f); jobs = []
    for _ in range(R.randint(5, 30)):
        N = R.choice([R.randint(16, 64), R.randint(16, 24), R.choice([16, 17, 23, 24, 25, 63, 64])]); K = R.randint(2, 16)
        M = R.choice([1, 255, R.randint(1, 255)]); s = R.choice([R.randint(0, 31), max(0, min(31, (K * K * 120 * 128 * M // 128).bit_length()))])
        hi = R.choice([256, 256, 8, 2]); lo = R.choice([0, 0, 0, 250 if hi == 256 else 0])
        jobs.append(dict(N=N, K=K, M=M, s=s, kernel=[R.randrange(lo, max(hi, lo + 1)) for _ in range(K * K)], image=[R.randrange(256) for _ in range(N * N)]))
    st = lambda: R.choice([(0, 1), (R.randint(1, 99), R.randint(1, 8)), (R.randint(1, 10), R.randint(1, 300))])
    gold.write_test(f"{out}/fuzz{f:04d}", jobs, st(), st(), R.choice([0, 0, 1, 5, 40]), f + 1)
    return len(jobs)
if __name__ == "__main__":
    os.makedirs(out, exist_ok=True)
    with Pool(6) as p: print(sum(p.imap_unordered(one, range(files))), "jobs in", files, "tests")
