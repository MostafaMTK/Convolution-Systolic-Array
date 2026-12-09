// =============================================================================
// history.ts - one pass over a job: every RAM write (who, when, which word) and how
// busy each memory user is per cycle; the memory view reads this to say who put a byte
// where, and to draw each unit's activity strip.
// =============================================================================
import type { Engine } from '../sim/engine'
import type { Access, Unit } from './layout'
import type { MemoryMap } from './types'

export interface Write extends Access {
  cycle: number
  /** writer: the output word index (not just its buffer slot) */
  word?: number
}

export interface History {
  writes: Write[]
  /** every access (reads too), in cycle order */
  all: Write[]
  /** accesses per cycle, per unit */
  activity: Record<Unit, Uint8Array>
}

const cache = new WeakMap<Engine, History>()

export function historyOf(e: Engine, M: MemoryMap): History {
  const hit = cache.get(e)
  if (hit) return hit
  const units: Unit[] = ['input', 'feeder', 'weight', 'writer', 'output']
  const activity = Object.fromEntries(units.map((u) => [u, new Uint8Array(e.cycles)])) as Record<Unit, Uint8Array>
  const writes: Write[] = []
  const all: Write[] = []
  for (let c = 0; c < e.cycles; c++) {
    const s = e.at(c)
    for (const a of M.traffic(s)) {
      activity[a.unit][c]++
      let word: number | undefined
      if (a.unit === 'writer') word = M.writeWord(a, s)
      if (a.unit === 'output') word = s.st.os.next_word
      const rec = { ...a, cycle: c, word }
      all.push(rec)
      if (a.kind === 'write') writes.push(rec)
    }
    // the stages after a read are part of the unit's work too
    if (M.busy) for (const u of M.busy(s)) activity[u][c]++
    else {
      if (s.st.os.in_flight) activity.output[c]++
      if (s.st.wf.s1_read) activity.weight[c]++
    }
  }
  const h = { writes, all, activity }
  cache.set(e, h)
  return h
}

/** The last write before cycle c that touched byte `byte` of (ram, bank, addr). */
export function lastWrite(h: History, ram: 'img' | 'out', bank: number, addr: number, byte: number, c: number): Write | undefined {
  for (let i = h.writes.length - 1; i >= 0; i--) {
    const w = h.writes[i]
    if (w.cycle >= c) continue
    if (w.ram === ram && w.bank === bank && w.addr === addr && (w.mask! >> byte) & 1) return w
  }
  return undefined
}

/** Which bytes have been written before cycle c, per (ram, bank, addr): a 4-bit mask. */
export function writtenBefore(h: History, c: number): Map<string, number> {
  const m = new Map<string, number>()
  for (const w of h.writes) {
    if (w.cycle >= c) break
    const k = `${w.ram}:${w.bank}:${w.addr}`
    m.set(k, (m.get(k) ?? 0) | w.mask!)
  }
  return m
}

/** The address the unit last touched in a memory region, at or before cycle c (to centre a memory dump on). */
export function lastAddr(h: History, unit: string, ram: 'img' | 'out', lo: number, hi: number, c: number): number | undefined {
  for (let i = h.all.length - 1; i >= 0; i--) {
    const a = h.all[i]
    if (a.cycle > c || a.unit !== unit || a.ram !== ram || a.addr < lo || a.addr > hi) continue
    return a.addr
  }
  return undefined
}
