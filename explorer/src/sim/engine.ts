// =============================================================================
// engine.ts - runs a whole test once on one design, then serves any cycle instantly
// =============================================================================
// The first pass records: the traced wires of every cycle (for the waveform), the events
// (for "jump to next"), the output words, and a full snapshot every CHECK cycles.
// at(c) restores the snapshot before c and replays at most CHECK-1 cycles; stepping by one
// cycle from the current position costs one cycle.
// The engine knows nothing of the design's registers: the DesignDef supplies the model.
// =============================================================================
import { Driver, type DriverState } from './driver'
import { jobOutput, pack, type Test } from './jobs'
import type { DesignDef, Inputs } from '../designs/types'

const CHECK = 64
const MAX_CYCLES = 400_000

/** Event kinds: the base set; designs may add their own. */
export type EventKind =
  | 'accept' | 'phase' | 'tile_start' | 'tile_end' | 'result_out' | 'band_ready' | 'first_out' | 'done' | (string & {})

export interface SimEvent { cycle: number; kind: EventKind; job: number; label: string }

/* eslint-disable @typescript-eslint/no-explicit-any */
export interface TraceDef { name: string; width: number; get: (st: any, g: any, i: Inputs) => number; group: string }

/** One cycle of one design: registers, wires and inputs. `st` and `sig` are the design's own types. */
export interface Snapshot<S = any, G = any> { cycle: number; st: S; sig: G; inp: Inputs }
/* eslint-enable @typescript-eslint/no-explicit-any */

export class Engine {
  readonly driver: Driver
  readonly cycles: number
  readonly traces: Record<string, Uint32Array> = {}
  readonly events: SimEvent[] = []
  readonly outputs: number[][]            // output words per job, as received
  readonly expected: number[][]           // gold model output words per job
  readonly acceptCycle: number[] = []
  readonly doneCycle: number[] = []
  private checkpoints: { st: unknown; d: DriverState }[] = []

  // the cursor: state at the start of cycle `curCycle`, its inputs and wires
  private cur!: { st: unknown; d: DriverState }
  private curCycle = -1
  private sig: ReturnType<DesignDef['newSig']>
  private combed = -1

  constructor(readonly test: Test, readonly design: DesignDef) {
    const ds = design
    this.driver = new Driver(test)
    this.expected = test.jobs.map((j) => pack(jobOutput(j)))
    this.outputs = test.jobs.map(() => [])
    this.sig = ds.newSig()
    const st = ds.newState()
    const d = this.driver.initial()
    const g = this.sig
    const TR = ds.TRACES
    const rec: number[][] = TR.map(() => [])
    const detect = ds.detector(this)
    let oj = 0, aj = 0
    let c = 0
    for (; c < MAX_CYCLES; c++) {
      if (c % CHECK === 0) this.checkpoints.push({ st: ds.cloneState(st), d: structuredClone(d) })
      const inp = d.cur
      ds.comb(st, inp, g)
      for (let t = 0; t < TR.length; t++) rec[t].push(TR[t].get(st, g, inp) >>> 0)
      if (g.job_accept) {
        const j = test.jobs[aj]
        if (j) this.events.push({ cycle: c, kind: 'accept', job: aj, label: `Job ${aj + 1} accepted: N=${j.N}, K=${j.K}, M=${j.M}, s=${j.s}` })
      }
      const job = Math.max(0, aj + (g.job_accept ? 1 : 0) - 1)
      detect(c, { st, sig: g, inp }, (kind, label, j) => this.events.push({ cycle: c, kind, job: j ?? job, label }))
      if (g.job_accept) { this.acceptCycle.push(c); aj++ }
      if (g.out_valid && inp.out_ready && oj < this.outputs.length) {
        if (this.outputs[oj].length === 0) this.events.push({ cycle: c, kind: 'first_out', job: oj, label: `Job ${oj + 1}: first output word sent` })
        this.outputs[oj].push(g.out_data)
        if (this.outputs[oj].length === this.expected[oj].length) oj++
      }
      if (g.done) {
        this.events.push({ cycle: c, kind: 'done', job: this.doneCycle.length, label: `Job ${this.doneCycle.length + 1} done` })
        this.doneCycle.push(c)
      }
      ds.tick(st, inp, g)        // the rising edge, with this cycle's inputs
      this.driver.after(d, g)    // then the falling edge sets the next inputs
      if (this.doneCycle.length === test.jobs.length && c > this.doneCycle[this.doneCycle.length - 1] + 8) {
        c++
        break
      }
    }
    this.cycles = c
    TR.forEach((t, i) => (this.traces[t.name] = Uint32Array.from(rec[i])))
    this.cur = { st: ds.newState(), d: this.driver.initial() }
  }

  /** State, inputs and wires of cycle c (do not mutate the result). */
  at(c: number): Snapshot {
    const ds = this.design
    c = Math.max(0, Math.min(this.cycles - 1, Math.floor(c)))
    if (c !== this.curCycle) {
      if (!(this.curCycle >= 0 && c > this.curCycle && c - this.curCycle < CHECK * 2)) {
        const k = Math.floor(c / CHECK)
        const cp = this.checkpoints[k]
        this.cur = { st: ds.cloneState(cp.st), d: structuredClone(cp.d) }
        this.curCycle = k * CHECK
      }
      this.combed = -1
      const g = this.sig
      while (this.curCycle < c) {
        const { st, d } = this.cur
        ds.comb(st, d.cur, g)
        ds.tick(st, d.cur, g)
        this.driver.after(d, g)
        this.curCycle++
      }
    }
    const { st, d } = this.cur
    if (this.combed !== c) { ds.comb(st, d.cur, this.sig); this.combed = c }
    return { cycle: c, st, sig: this.sig, inp: d.cur }
  }

  /** Next / previous event (optionally of some kinds) from cycle c. */
  nextEvent(c: number, dir: 1 | -1, kinds?: string[]): SimEvent | undefined {
    const ok = (e: SimEvent) => !kinds || kinds.includes(e.kind)
    if (dir > 0) return this.events.find((e) => e.cycle > c && ok(e))
    for (let i = this.events.length - 1; i >= 0; i--) if (this.events[i].cycle < c && ok(this.events[i])) return this.events[i]
    return undefined
  }

  /** First event of a kind (in job `job`, at or after cycle `from`). */
  firstEvent(kind: EventKind, job = 0, from = 0): SimEvent | undefined {
    return this.events.find((e) => e.kind === kind && e.job === job && e.cycle >= from)
  }

  /** Total MACs done by the array before cycle c (prefix sums of the 'macs' trace). */
  macsBefore(c: number): number {
    if (!this.macPrefix) {
      const m = this.traces.macs
      this.macPrefix = new Float64Array(m.length + 1)
      for (let i = 0; i < m.length; i++) this.macPrefix[i + 1] = this.macPrefix[i] + m[i]
    }
    return this.macPrefix[Math.max(0, Math.min(c, this.cycles))]
  }
  private macPrefix: Float64Array | null = null

  /** The job running (or last accepted) at cycle c. */
  jobAtCycle(c: number): number {
    let j = 0
    for (let i = 0; i < this.acceptCycle.length; i++) if (this.acceptCycle[i] <= c) j = i
    return j
  }

  passed(): boolean[] {
    return this.expected.map((e, i) => e.length === this.outputs[i].length && e.every((w, k) => w === this.outputs[i][k]))
  }
}
