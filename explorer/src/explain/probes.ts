// =============================================================================
// probes.ts - the RTL lines that "run" in a cycle, for the debugger view (shared part)
// =============================================================================
// A probe ties one line of a design's rtl/*.v (found by a unique text anchor, so it survives
// edits) to the model: is it active in this cycle, and which values does it work with?
//   comb : combinational logic (assign / always @*) that is true NOW, in this cycle
//   edge : a line of an always @(posedge clk) block that executes on the coming rising edge
// For modules with many copies (64 PEs, 8 feeders, 8 rescalers) the probes follow one copy:
// the focused PE, the feeder of its row and the rescaler of its column.
// Each design lists its own probes (src/designs/<id>/probes.ts).
// =============================================================================
import type { Snapshot } from '../sim/engine'

export interface Focus { pe: number }
export type ProbeKind = 'comb' | 'edge'

export interface Probe {
  file: string
  anchor: string
  /** which occurrence of the anchor, when it is not unique (1-based) */
  nth?: number
  kind: ProbeKind
  active: (s: Snapshot, f: Focus) => boolean
  /** inline values, as a debugger prints them */
  values?: (s: Snapshot, f: Focus) => string
  /** what this line does, in plain words */
  why: string
}

export interface PlacedProbe extends Probe { line: number }

interface ProbeSource { id: string; RTL: Record<string, string>; PROBES: Probe[] }

function lineOf(rtl: Record<string, string>, file: string, anchor: string, nth = 1): number | undefined {
  const lines = (rtl[file] ?? '').split('\n')
  let seen = 0
  for (let i = 0; i < lines.length; i++)
    if (lines[i].includes(anchor) && ++seen === nth) return i + 1
  return undefined
}

const placed = new Map<string, Map<string, PlacedProbe[]>>()
/** Probes per file, with their line numbers (probes whose anchor is missing are dropped). */
export function probesByFile(ds: ProbeSource): Map<string, PlacedProbe[]> {
  const hit = placed.get(ds.id)
  if (hit) return hit
  const m = new Map<string, PlacedProbe[]>()
  for (const p of ds.PROBES) {
    const line = lineOf(ds.RTL, p.file, p.anchor, p.nth)
    if (line === undefined) continue
    m.set(p.file, [...(m.get(p.file) ?? []), { ...p, line }])
  }
  placed.set(ds.id, m)
  return m
}

/** Anchors that are missing, or not unique when no nth is given (tests use this). */
export function brokenProbes(ds: ProbeSource): string[] {
  const bad: string[] = []
  for (const p of ds.PROBES) {
    const lines = (ds.RTL[p.file] ?? '').split('\n').filter((l) => l.includes(p.anchor)).length
    if (lines === 0 || (p.nth === undefined && lines > 1) || (p.nth !== undefined && lines < p.nth)) bad.push(`${p.file}: ${p.anchor}`)
  }
  return bad
}
