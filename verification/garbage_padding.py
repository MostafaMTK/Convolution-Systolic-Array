#!/usr/bin/env python3
"""garbage_padding.py <tests dir> [name prefix] - sets the unused bytes of the last kernel and image word of every job to random values.
The gold model writes 0 there; the design must ignore them."""
import glob, random, sys
R = random.Random(99)
for p in sorted(glob.glob(sys.argv[1] + "/" + "".join(sys.argv[2:]) + "*.in")):
    L = open(p).read().split("\n"); i = 5
    while i < len(L) and L[i].startswith("job "):
        N, K = map(int, L[i].split()[1:3]); i += 1
        for n in (K * K, N * N):
            i += (n + 3) // 4
            if n % 4:
                L[i - 1] = "%08x" % (int(L[i - 1], 16) | (R.getrandbits(32) >> 8 * (n % 4) << 8 * (n % 4)))
    assert i >= len(L) - 1
    open(p, "w", newline="\n").write("\n".join(L))
