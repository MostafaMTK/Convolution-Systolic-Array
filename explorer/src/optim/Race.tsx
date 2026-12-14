// The Optimizations tab's comparisons: the five designs run on the job you picked (in this
// page, cycle-exact), each job's load / compute / drain phases on a time line, and the
// silicon results of the five LibreLane runs.
import { useEffect, useState } from 'react'
import { D, DESIGNS } from '../designs/active'
import type { DesignDef } from '../designs/types'
import { Engine } from '../sim/engine'
import type { Test } from '../sim/jobs'
import { useApp } from '../store'

// ---------------------------------------------------------------------------- engines, cached
const cache = new WeakMap<Test, Map<string, Engine>>()
/** The engine of a design on a test: the page's own for the design on screen, else built once. */
export function engineFor(test: Test, d: DesignDef): Engine {
  const cur = useApp.getState()
  if (d.id === D.id && cur.test === test) return cur.engine
  let m = cache.get(test)
  if (!m) cache.set(test, (m = new Map()))
  let e = m.get(d.id)
  if (!e) m.set(d.id, (e = new Engine(test, d)))
  return e
}
const hasEngine = (test: Test, d: DesignDef) => (d.id === D.id && useApp.getState().test === test) || !!cache.get(test)?.get(d.id)

/** Builds the engines of some designs one by one, without freezing the page. */
export function useEngines(designs: DesignDef[], run: boolean): { engines: (Engine | null)[]; busy: boolean } {
  const test = useApp((s) => s.test)
  const [, bump] = useState(0)
  const engines = designs.map((d) => (hasEngine(test, d) ? engineFor(test, d) : null))
  const busy = run && engines.some((e) => !e)
  useEffect(() => {
    if (!busy) return
    const next = designs.find((d) => !hasEngine(test, d))!
    const id = setTimeout(() => { engineFor(test, next); bump((x) => x + 1) }, 30)
    return () => clearTimeout(id)
  })
  return { engines, busy }
}

/** Cycles from the first job's acceptance to the last job's done. */
export const totalCycles = (e: Engine) => (e.doneCycle.length ? e.doneCycle[e.doneCycle.length - 1] - e.acceptCycle[0] + 1 : e.cycles)

// ---------------------------------------------------------------------------- the race
export function Race() {
  const test = useApp((s) => s.test)
  const [run, setRun] = useState(false)
  useEffect(() => setRun(false), [test])
  const { engines, busy } = useEngines(DESIGNS, run)
  const done = engines.every(Boolean)
  const totals = engines.map((e) => (e ? totalCycles(e) : 0))
  const max = Math.max(1, ...totals)
  const best = Math.min(...totals.filter((x) => x > 0))
  return (
    <section className="rounded-xl border border-sub-800 bg-sub-950/80 p-4">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 className="text-[14px] font-semibold text-sub-100">The five designs on this job</h3>
        <span className="font-mono text-[12px] text-sub-400">{test.name}: {test.jobs.map((j) => `N=${j.N} K=${j.K}`).join(', ')}</span>
        {!done && (
          <button onClick={() => setRun(true)} disabled={busy}
            className="ml-auto rounded-md border border-dp/60 px-3 py-1 text-[12.5px] font-medium text-dp hover:bg-dp/10 disabled:opacity-60">
            {busy ? `Simulating… ${engines.filter(Boolean).length} of ${DESIGNS.length}` : `Run all ${DESIGNS.length}`}
          </button>
        )}
      </div>
      <p className="mt-1 text-[12px] text-sub-400">Each design's own RTL model runs the same job in this page, cycle by cycle; cycles from the first job accepted to the last job done. Change the job at the top to race another one.</p>
      <div className="mt-3 flex flex-col gap-1.5">
        {DESIGNS.map((d, i) => (
          <div key={d.id} className="grid grid-cols-[minmax(0,15rem)_minmax(0,1fr)_7rem] items-center gap-3">
            <span className={`truncate text-[12.5px] ${d.id === D.id ? 'font-semibold text-sub-100' : 'text-sub-300'}`}>{d.dataflow}</span>
            <div className="h-4 rounded bg-sub-900">
              {totals[i] > 0 && <div className="h-4 rounded" style={{ width: `${(totals[i] / max) * 100}%`, background: d.id === D.id ? 'var(--color-dp)' : '#3a4679' }} />}
            </div>
            <span className="text-right font-mono text-[12.5px] text-sub-200">
              {totals[i] ? <>{totals[i].toLocaleString('en')}{totals[i] === best && done ? <span className="text-out"> ★</span> : null}</> : '–'}
            </span>
          </div>
        ))}
      </div>
      <Silicon />
    </section>
  )
}

/** The issue #1 LibreLane runs of each branch (both DRC checks on, 25 ns clock target): setup slack at nom tt
 *  (the graded corner), std cells, utilization, and power__total (the power the grade uses, the max_ff corner). */
const SILICON: Record<string, { slack: number; cells: number; util: number; mw: number }> = {
  base: { slack: 8.27, cells: 103338, util: 42.8, mw: 26.6 },
  pipeline: { slack: 8.93, cells: 104918, util: 43.1, mw: 27.4 },
  'base-optimized': { slack: 8.05, cells: 108456, util: 33.0, mw: 20.6 },
  'weight-stationary': { slack: 8.21, cells: 97174, util: 41.8, mw: 31.3 },
  'ws-optimized': { slack: 9.90, cells: 98443, util: 31.4, mw: 40.6 },
}
function Silicon() {
  return (
    <details className="mt-3 text-[12px] text-sub-300">
      <summary className="cursor-pointer select-none text-sub-200">Silicon results of the five designs (LibreLane)</summary>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full min-w-[520px] border-collapse font-mono text-[12px]">
          <thead><tr className="text-left text-sub-400"><th className="py-1 font-normal">design</th><th className="text-right font-normal">clock it meets</th><th className="text-right font-normal">std cells</th><th className="text-right font-normal">utilization</th><th className="text-right font-normal">power</th></tr></thead>
          <tbody>
            {DESIGNS.map((d) => {
              const s = SILICON[d.id]
              return s ? (
                <tr key={d.id} className={`border-t border-sub-800 ${d.id === D.id ? 'text-sub-100' : ''}`}>
                  <td className="py-1">{d.dataflow}</td>
                  <td className="text-right">{(25 - s.slack).toFixed(1)} ns ({Math.round(1000 / (25 - s.slack))} MHz)</td>
                  <td className="text-right">{s.cells.toLocaleString('en')}</td><td className="text-right">{s.util.toFixed(1)} %</td><td className="text-right">{s.mw} mW</td>
                </tr>
              ) : null
            })}
          </tbody>
        </table>
        <p className="mt-1 text-[11.5px] text-sub-400">All five pass LVS, Magic and KLayout DRC (both checks on, 0 errors) and gate-level simulation, with no setup or hold violation at the typical corner (the corner the project is judged at). Clock = 25 ns minus the setup slack at that corner; power is power__total, the value the grade uses. Time per job = cycles × clock period.</p>
      </div>
    </details>
  )
}

// ---------------------------------------------------------------------------- job phases on a time line
export interface Phases { a: number; t0: number; t1: number; d: number }
/** Each job's phases: accepted → first tile (loading), → last tile done (computing), → done (draining). */
export function jobPhases(e: Engine): Phases[] {
  return e.acceptCycle.map((a, j) => {
    const ts = e.events.find((x) => x.job === j && x.kind === 'tile_start')
    let t1 = -1
    for (const x of e.events) if (x.job === j && x.kind === 'tile_end') t1 = x.cycle
    const t0 = ts?.cycle ?? a
    return { a, t0, t1: Math.max(t0, t1), d: e.doneCycle[j] ?? e.cycles - 1 }
  })
}

const PH = [
  { k: 'load', color: '#e7a83c', name: 'loading (accepted → first tile)' },
  { k: 'compute', color: '#5fcf8c', name: 'computing (tiles)' },
  { k: 'drain', color: '#d46ba8', name: 'sending the last words' },
]
/** One lane per design, one bar per job: when it loaded, computed and drained. */
export function JobTimeline({ designs }: { designs: DesignDef[] }) {
  const [run, setRun] = useState(false)
  const { engines, busy } = useEngines(designs, run)
  const cycle = useApp((s) => s.cycle)
  const ready = engines.every(Boolean)
  if (!ready) return (
    <button onClick={() => setRun(true)} disabled={busy}
      className="rounded-md border border-dp/60 px-3 py-1.5 text-[12.5px] font-medium text-dp hover:bg-dp/10 disabled:opacity-60">
      {busy ? 'Simulating…' : `Simulate this job on ${designs.map((d) => d.dataflow).join(' and ')}`}
    </button>
  )
  const all = engines as Engine[]
  const t0 = Math.min(...all.map((e) => e.acceptCycle[0] ?? 0))
  const span = Math.max(...all.map((e) => (e.doneCycle[e.doneCycle.length - 1] ?? e.cycles) - t0)) || 1
  const x = (c: number) => `${((c - t0) / span) * 100}%`
  return (
    <div className="flex flex-col gap-3">
      {designs.map((d, i) => {
        const e = all[i]
        const ph = jobPhases(e)
        const mine = d.id === D.id
        return (
          <div key={d.id}>
            <div className="mb-1 flex items-baseline gap-2 text-[12px]">
              <span className={mine ? 'font-semibold text-sub-100' : 'text-sub-300'}>{d.dataflow}</span>
              <span className="font-mono text-sub-400">{totalCycles(e).toLocaleString('en')} cycles</span>
              {mine && <span className="text-[11px] text-sub-500">click a bar to go there</span>}
            </div>
            <div className="relative" style={{ height: ph.length * 16 }}>
              {ph.map((p, j) => (
                <div key={j} className="absolute inset-x-0" style={{ top: j * 16, height: 12 }}>
                  {[[p.a, p.t0, 0], [p.t0, p.t1, 1], [p.t1, p.d, 2]].map(([s, f, k]) => (
                    <div key={k} title={`job ${j + 1}: ${PH[k].name}, cycles ${s}–${f} (${f - s})`}
                      className={`absolute h-3 rounded-sm ${mine ? 'cursor-pointer hover:brightness-125' : ''}`}
                      style={{ left: x(s), width: `max(2px, ${((f - s) / span) * 100}%)`, background: PH[k].color, opacity: 0.85 }}
                      onClick={mine ? () => useApp.getState().setCycle(s) : undefined} />
                  ))}
                  <span className="absolute -left-1 -translate-x-full font-mono text-[10px] leading-3 text-sub-400">j{j + 1}</span>
                </div>
              ))}
              {mine && cycle >= t0 && cycle - t0 <= span && <div className="pointer-events-none absolute inset-y-0 w-px bg-sub-100" style={{ left: x(cycle) }} />}
            </div>
          </div>
        )
      })}
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11.5px] text-sub-300">
        {PH.map((p) => <span key={p.k} className="flex items-center gap-1.5"><span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: p.color }} />{p.name}</span>)}
      </div>
    </div>
  )
}
