// Jobs and tests: the same data generators and output rule as model/gold.py, and a reader
// for the testbench's .in files.

export interface Job {
  N: number; K: number; M: number; s: number
  kernel: number[]      // K*K weights, row-major
  image: number[]       // N*N pixels, row-major
}

export interface Test {
  name: string
  jobs: Job[]
  stallIn: [number, number]     // P %, L cycles
  stallOut: [number, number]
  startDelay: number
  seed: number
}

export type DataKind = 'random' | 'small' | 'ones' | 'max' | 'ramp'

/** Small deterministic PRNG (mulberry32). Not Python's random: data differs from gold.py. */
export function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function makeData(kind: DataKind, count: number, r: () => number): number[] {
  switch (kind) {
    case 'random': return Array.from({ length: count }, () => Math.floor(r() * 256))
    case 'small': return Array.from({ length: count }, () => Math.floor(r() * 8))
    case 'ones': return new Array(count).fill(1)
    case 'max': return new Array(count).fill(255)
    case 'ramp': return Array.from({ length: count }, (_, v) => v % 256)
  }
}

export function makeJob(N: number, K: number, M: number, s: number, kind: DataKind, seed: number): Job {
  const r = rng(seed)
  return { N, K, M, s, kernel: makeData(kind, K * K, r), image: makeData(kind, N * N, r) }
}

export function checkJob(j: Job): string | null {
  if (j.N < 16 || j.N > 64) return 'N must be 16..64'
  if (j.K < 2 || j.K > 16) return 'K must be 2..16'
  if (j.K > j.N) return 'K must not be larger than N'
  if (j.M < 1 || j.M > 255) return 'M must be 1..255'
  if (j.s < 0 || j.s > 31) return 's must be 0..31'
  return null
}

/** The full K x K sums (not flipped): out(r,c) = sum I(r+i, c+j) * W(i, j). */
export function convSums(j: Job): number[] {
  const O = j.N - j.K + 1
  const out: number[] = []
  for (let r = 0; r < O; r++)
    for (let c = 0; c < O; c++) {
      let acc = 0
      for (let a = 0; a < j.K; a++)
        for (let bb = 0; bb < j.K; bb++) acc += j.image[(r + a) * j.N + c + bb] * j.kernel[a * j.K + bb]
      out.push(acc)
    }
  return out
}

/** min(round(acc * M / 2^s), 255), halves round up. */
export const rescale = (acc: number, M: number, s: number) => {
  const half = s === 0 ? 0 : 2 ** (s - 1)
  return Math.min(Math.floor((acc * M + half) / 2 ** s), 255)
}

export const jobOutput = (j: Job) => convSums(j).map((a) => rescale(a, j.M, j.s))

/** 4 pixels per word, first pixel in bits 7:0; unused bytes of the last word are 0. */
export function pack(px: number[]): number[] {
  const w: number[] = []
  for (let i = 0; i < px.length; i += 4) {
    let v = 0
    for (let k = 0; k < 4 && i + k < px.length; k++) v |= (px[i + k] & 255) << (8 * k)
    w.push(v >>> 0)
  }
  return w
}

export function unpack(words: number[], count: number): number[] {
  return Array.from({ length: count }, (_, p) => (words[p >> 2] >>> (8 * (p & 3))) & 255)
}

/** Reads a testbench .in file (written by model/gold.py). */
export function parseIn(name: string, text: string): Test {
  const tok = text.split(/\s+/).filter(Boolean)
  let i = 0
  const t: Test = { name, jobs: [], stallIn: [0, 1], stallOut: [0, 1], startDelay: 0, seed: 1 }
  let njobs = 0
  while (i < tok.length) {
    const key = tok[i++]
    if (key === 'stall_in') t.stallIn = [+tok[i++], +tok[i++]]
    else if (key === 'stall_out') t.stallOut = [+tok[i++], +tok[i++]]
    else if (key === 'start_delay') t.startDelay = +tok[i++]
    else if (key === 'seed') { t.seed = +tok[i++]; i++ }
    else if (key === 'jobs') { njobs = +tok[i++]; break }
  }
  for (let jn = 0; jn < njobs; jn++) {
    if (tok[i++] !== 'job') throw new Error(`${name}: job ${jn} header missing`)
    const [N, K, M, s] = [+tok[i++], +tok[i++], +tok[i++], +tok[i++]]
    const kw = Math.ceil((K * K) / 4), iw = Math.ceil((N * N) / 4)
    const words = tok.slice(i, i + kw + iw).map((h) => parseInt(h, 16) >>> 0)
    i += kw + iw
    t.jobs.push({ N, K, M, s, kernel: unpack(words.slice(0, kw), K * K), image: unpack(words.slice(kw), N * N) })
  }
  return t
}
