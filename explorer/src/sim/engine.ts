// =============================================================================
// engine.ts - runs a whole test once, then serves any cycle instantly
// =============================================================================
// The first pass records: the traced wires of every cycle (for the waveform), the events
// (for "jump to next"), the output words, and a full snapshot every CHECK cycles.
// at(c) restores the snapshot before c and replays at most CHECK-1 cycles; stepping by one
// cycle from the current position costs one cycle.
// =============================================================================
import { Driver, type DriverState } from './driver'
import { jobOutput, pack, type Test } from './jobs'
import { comb, newSig, tick } from './model'
import { cloneState, newState, S_COMPUTE, STATE_NAMES, type Inputs, type Sig, type State } from './state'
import { unCmdTag } from './tags'

const CHECK = 64
const MAX_CYCLES = 400_000

export type EventKind =
  | 'accept' | 'phase' | 'tile_start' | 'tile_end' | 'result_out' | 'band_ready' | 'first_out' | 'done'

export interface SimEvent { cycle: number; kind: EventKind; job: number; label: string }

export interface TraceDef { name: string; width: number; get: (st: State, g: Sig, i: Inputs) => number; group: string }

/** Wires recorded on every cycle (waveform). Names match the RTL. */
export const TRACES: TraceDef[] = [
  { group: 'ports', name: 'rst_n', width: 1, get: (_s, _g, i) => i.rst_n },
  { group: 'ports', name: 'start', width: 1, get: (_s, _g, i) => i.start },
  { group: 'ports', name: 'ready', width: 1, get: (_s, g) => g.ready },
  { group: 'ports', name: 'done', width: 1, get: (_s, g) => g.done },
  { group: 'ports', name: 'in_valid', width: 1, get: (_s, _g, i) => i.in_valid },
  { group: 'ports', name: 'in_ready', width: 1, get: (_s, g) => g.in_ready },
  { group: 'ports', name: 'in_data', width: 32, get: (_s, _g, i) => i.in_data },
  { group: 'ports', name: 'out_valid', width: 1, get: (_s, g) => g.out_valid },
  { group: 'ports', name: 'out_ready', width: 1, get: (_s, _g, i) => i.out_ready },
  { group: 'ports', name: 'out_data', width: 32, get: (_s, g) => g.out_data },
  { group: 'controller', name: 'state', width: 3, get: (s) => s.ctrl.state },
  { group: 'controller', name: 'cmd_shift', width: 1, get: (_s, g) => g.cmd_shift },
  { group: 'controller', name: 'cmd_mac', width: 1, get: (_s, g) => g.cmd_mac },
  { group: 'controller', name: 'cmd_first', width: 1, get: (_s, g) => g.cmd_first },
  { group: 'controller', name: 'cmd_last', width: 1, get: (_s, g) => g.cmd_last },
  { group: 'controller', name: 'cmd_wi', width: 8, get: (_s, g) => g.cmd_wi },
  { group: 'array', name: 'tok_mac', width: 1, get: (_s, g) => g.tok_mac },
  { group: 'array', name: 'tok_w', width: 8, get: (_s, g) => g.tok_w },
  { group: 'array', name: 'macs', width: 7, get: (s) => { let n = 0; for (let k = 0; k < 64; k++) n += s.pe.mac_q[k]; return n } },
  { group: 'array', name: 'top_res_valid', width: 1, get: (_s, g) => g.top_res_valid },
  { group: 'output', name: 'row_valid', width: 1, get: (_s, g) => g.row_valid },
  { group: 'output', name: 'words_ready', width: 10, get: (_s, g) => g.words_ready },
  { group: 'output', name: 'words_sent', width: 10, get: (_s, g) => g.words_sent },
  { group: 'memory', name: 'ia_en', width: 1, get: (_s, g) => g.ia_en },
  { group: 'memory', name: 'k_wr_en', width: 1, get: (_s, g) => g.k_wr_en },
  { group: 'memory', name: 'px_rd_en', width: 8, get: (_s, g) => { let v = 0; for (let f = 0; f < 8; f++) v |= g.px_rd_en[f] << f; return v } },
  { group: 'memory', name: 'wt_rd_en', width: 1, get: (_s, g) => g.wt_rd_en },
  { group: 'memory', name: 'os_rd_en', width: 1, get: (_s, g) => g.os_rd_en },
]

export interface Snapshot { cycle: number; st: State; sig: Sig; inp: Inputs }

export class Engine {
  readonly driver: Driver
  readonly cycles: number
  readonly traces: Record<string, Uint32Array> = {}
  readonly events: SimEvent[] = []
  readonly outputs: number[][]            // output words per job, as received
  readonly expected: number[][]           // gold model output words per job
  readonly acceptCycle: number[] = []
  readonly doneCycle: number[] = []
  private lastResult = -100
  private checkpoints: { st: State; d: DriverState }[] = []

  // the cursor: state at the start of cycle `curCycle`, its inputs and wires
  private cur!: { st: State; d: DriverState }
  private curCycle = -1
  private sig = newSig()
  private combed = -1

  constructor(readonly test: Test) {
    this.driver = new Driver(test)
    this.expected = test.jobs.map((j) => pack(jobOutput(j)))
    this.outputs = test.jobs.map(() => [])
    const st = newState()
    const d = this.driver.initial()
    const g = this.sig
    const rec: number[][] = TRACES.map(() => [])
    let prevState = -1, prevTopValid = 0, prevReady = 0, oj = 0, aj = 0
    let c = 0
    for (; c < MAX_CYCLES; c++) {
      if (c % CHECK === 0) this.checkpoints.push({ st: cloneState(st), d: structuredClone(d) })
      const inp = d.cur
      comb(st, inp, g)
      for (let t = 0; t < TRACES.length; t++) rec[t].push(TRACES[t].get(st, g, inp) >>> 0)
      this.detect(c, st, g, inp, { prevState, prevTopValid, prevReady, oj, aj })
      // book-keeping for events and outputs
      if (g.job_accept) { this.acceptCycle.push(c); aj++ }
      if (g.out_valid && inp.out_ready && oj < this.outputs.length) {
        this.outputs[oj].push(g.out_data)
        if (this.outputs[oj].length === this.expected[oj].length) oj++
      }
      if (g.done) this.doneCycle.push(c)
      prevState = st.ctrl.state; prevTopValid = g.top_res_valid; prevReady = g.words_ready
      tick(st, inp, g)          // the rising edge, with this cycle's inputs
      this.driver.after(d, g)   // then the falling edge sets the next inputs
      if (this.doneCycle.length === test.jobs.length && c > this.doneCycle[this.doneCycle.length - 1] + 8) {
        c++
        break
      }
    }
    this.cycles = c
    TRACES.forEach((t, i) => (this.traces[t.name] = Uint32Array.from(rec[i])))
    this.cur = { st: newState(), d: this.driver.initial() }
  }

  private jobAt(aj: number) { return Math.max(0, aj - 1) }

  private detect(c: number, st: State, g: Sig, _inp: Inputs,
                 p: { prevState: number; prevTopValid: number; prevReady: number; oj: number; aj: number }) {
    const job = this.jobAt(p.aj + (g.job_accept ? 1 : 0))
    const ev = (kind: EventKind, label: string) => this.events.push({ cycle: c, kind, job, label })
    if (g.job_accept) {
      const j = this.test.jobs[p.aj]
      ev('accept', `Job ${p.aj + 1} accepted: N=${j.N}, K=${j.K}, M=${j.M}, s=${j.s}`)
    }
    if (st.ctrl.state !== p.prevState && p.prevState !== -1) ev('phase', `Phase → ${STATE_NAMES[st.ctrl.state]}`)
    const pe = st.pe
    if (st.ctrl.state === S_COMPUTE || pe.mac_q[0]) {
      if (pe.mac_q[0] && pe.first_q[0]) {
        const t = unCmdTag(pe.tag_q[0])
        ev('tile_start', `Tile (r0=${t.r0}, c0=${t.c0}): first MAC reaches the array`)
      }
      if (pe.mac_q[0] && pe.last_q[0]) {
        const t = unCmdTag(pe.tag_q[0])
        ev('tile_end', `Tile (r0=${t.r0}, c0=${t.c0}): last MAC in row 0`)
      }
    }
    // a tile's 8 result rows leave 2 cycles apart: one event per tile
    if (g.top_res_valid && !p.prevTopValid && c - this.lastResult > 16) {
      this.lastResult = c
      ev('result_out', 'Finished sums of a tile leave the top of the array')
    }
    if (g.words_ready !== p.prevReady && g.words_ready > 0) ev('band_ready', `Band complete: ${g.words_ready} output words ready`)
    if (g.out_valid && _inp.out_ready && p.oj < this.outputs.length && this.outputs[p.oj].length === 0)
      ev('first_out', `Job ${p.oj + 1}: first output word sent`)
    if (g.done) ev('done', `Job ${this.doneCycle.length + 1} done`)
  }

  /** State, inputs and wires of cycle c (do not mutate the result). */
  at(c: number): Snapshot {
    c = Math.max(0, Math.min(this.cycles - 1, Math.floor(c)))
    if (c !== this.curCycle) {
      if (!(this.curCycle >= 0 && c > this.curCycle && c - this.curCycle < CHECK * 2)) {
        const k = Math.floor(c / CHECK)
        const cp = this.checkpoints[k]
        this.cur = { st: cloneState(cp.st), d: structuredClone(cp.d) }
        this.curCycle = k * CHECK
      }
      this.combed = -1
      const g = this.sig
      while (this.curCycle < c) {
        const { st, d } = this.cur
        comb(st, d.cur, g)
        tick(st, d.cur, g)
        this.driver.after(d, g)
        this.curCycle++
      }
    }
    const { st, d } = this.cur
    if (this.combed !== c) { comb(st, d.cur, this.sig); this.combed = c }
    return { cycle: c, st, sig: this.sig, inp: d.cur }
  }

  /** Next / previous event (optionally of some kinds) from cycle c. */
  nextEvent(c: number, dir: 1 | -1, kinds?: EventKind[]): SimEvent | undefined {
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
