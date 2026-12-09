// =============================================================================
// cases.ts - every situation each memory user handles, and when it happens
// =============================================================================
// Each case is read off the simulation's signals for one cycle (active), so "show me"
// jumps to a real cycle of the job. findCases scans a job once and remembers, per case,
// every cycle it happens in.
// =============================================================================
import type { Engine, Snapshot } from '../sim/engine'
import type { Unit } from './layout'

export interface Case {
  unit: Unit
  id: string
  title: string
  explain: string
  /** where in the RTL this is handled */
  code: { file: string; find: string }
  active: (s: Snapshot) => boolean
  /** what kind of job shows the case, when this one does not */
  hint?: string
}

export const anyOf = (a: ArrayLike<number>, f: (x: number, i: number) => boolean) => { for (let i = 0; i < a.length; i++) if (f(a[i], i)) return true; return false }
export const loading = (s: Snapshot) => !!(s.sig.load_kernel || s.sig.load_image)


export interface Found { first: number; count: number; cycles: number[] }

const cache = new WeakMap<Engine, Map<string, Found>>()
export const caseKey = (c: Case) => `${c.unit}:${c.id}`

/** Every cycle of the job each case happens in (computed once per job). */
export function findCases(e: Engine, CASES: Case[]): Map<string, Found> {
  const hit = cache.get(e)
  if (hit) return hit
  const out = new Map<string, Found>(CASES.map((c) => [caseKey(c), { first: -1, count: 0, cycles: [] }]))
  for (let c = 0; c < e.cycles; c++) {
    const s = e.at(c)
    for (const k of CASES) if (k.active(s)) {
      const f = out.get(caseKey(k))!
      if (f.first < 0) f.first = c
      f.count++
      f.cycles.push(c)
    }
  }
  cache.set(e, out)
  return out
}
