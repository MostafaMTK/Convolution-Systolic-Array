// "What is happening in this cycle" for the ws-optimized design.
import type { Engine } from '../../sim/engine'
import type { Job } from '../../sim/jobs'
import { num } from '../../ui/format'
import type { Activity, Progress } from '../types'
import { S_DONE, S_IDLE, type Snap as Snapshot } from './state'
import { arrayStory } from './story'

export function phaseStory(s: Snapshot, job: Job): { title: string; body: string } {
  const c = s.st.ctrl
  if (!s.inp.rst_n) return { title: 'Reset', body: 'The chip is held in reset.' }
  if (c.state === S_IDLE)
    return s.inp.start
      ? { title: 'The host asks for a job', body: 'start is 1 and the controller is idle, so the job is accepted on the coming edge.' }
      : { title: 'Waiting for a job', body: 'The controller is idle with ready = 1.' }
  if (c.state === S_DONE) return { title: 'Job done', body: 'Every output word was taken. done is 1 for this cycle.' }
  return arrayStory(s, job)
}

export function activities(s: Snapshot): Activity[] {
  const a: Activity[] = []
  const { sig, st, inp } = s
  if (sig.job_accept) a.push({ block: 'Controller', role: 'ctl', text: `accepts the job (N = ${inp.cfg_image_size}, K = ${inp.cfg_kernel_size}).` })
  if (sig.take_k) a.push({ block: 'Input side', role: 'ctl', text: `writes kernel row ${st.inp.row} to image-RAM bank ${sig.ia_bank}, address ${sig.ia_addr}.` })
  if (sig.take_i) a.push({ block: 'Input side', role: 'ctl', text: `writes image row ${st.inp.row} into ring slot ${st.inp.slot} (bank ${sig.ia_bank}, address ${sig.ia_addr}).` })
  else if (sig.load_image && !sig.image_in && inp.in_valid && !sig.in_ready)
    a.push({ block: 'Input side', role: 'ctl', text: sig.ring_ok ? 'waits: the weight feeder reads this bank.' : `waits: row ${st.inp.row} would overwrite a ring row still read (free_row ${sig.free_row}).` })
  if (st.ctrl.state === 3 && !sig.decide && sig.seg_left && !st.ctrl.pending && st.ctrl.phase === 0 && !sig.cur_open && !sig.rows_ok)
    a.push({ block: 'Controller', role: 'ctl', text: `waits for image rows: the next segment needs rows below ${sig.rows_need}, ${sig.rows_done} are written.` })
  if (sig.decide) a.push({ block: 'Controller', role: 'ctl', text: `decides the next segment: rows ${st.ctrl.nx_r}..${sig.big ? `, chunk ${st.ctrl.nx_ci}` : ''}; the feeders start.` })
  if (sig.cmd_v) a.push({ block: 'Psum feeder', role: 'dp', text: `prepares stream ${sig.cmd_b ? 'B' : 'A'}, column ${sig.cmd_m}${sig.cmd_rd ? ' from a parked psum' : ''}.` })
  const reads = [0, 1, 2, 3, 4, 5, 6, 7].filter((f) => sig.px_rd_en[f])
  const chained = reads.filter((f) => !sig.fd_head[f])
  if (reads.length) a.push({ block: 'Pixel feeders', role: 'dp', text: `feeder${reads.length > 1 ? 's' : ''} ${reads.join(', ')} read${reads.length > 1 ? '' : 's'} image words${chained.length ? ' (stream B only: stream A comes from the feeder above)' : ''}.` })
  if (sig.tok_v) a.push({ block: 'Weight feeder', role: 'dp', text: `sends weight ${sig.tok_w} down the snake; the first PE with a free shadow register keeps it.` })
  let valid = 0
  for (let k = 0; k < 64; k++) valid += st.pe.pv_q[k]
  if (valid) a.push({ block: 'Array', role: 'dp', text: `${valid} of 64 PEs add a product to a real psum.` })
  if (sig.pv1) a.push({ block: 'Output writer', role: 'out', text: sig.pf1 ? `takes the final sum ${num(sig.out_p)} to the rescaler.` : `parks the psum ${num(sig.out_p)} for the next chunk.` })
  if (sig.c_en && !sig.ps_wr) a.push({ block: 'Output writer', role: 'out', text: `writes output word ${st.wr.pk[sig.gsel].pnd_w} (the oldest pending one).` })
  if (sig.os_rd_en) a.push({ block: 'Output side', role: 'out', text: `reads output word ${st.os.next_word}.` })
  if (sig.os_transfer) a.push({ block: 'Host', role: 'io', text: `takes output word ${sig.words_sent}.` })
  if (sig.done) a.push({ block: 'Controller', role: 'ctl', text: 'pulses done.' })
  return a
}

export function progress(s: Snapshot, e: Engine): Progress {
  const j = e.jobAtCycle(s.cycle)
  const job = e.test.jobs[j]
  const wout = job.N - job.K + 1
  const tiles = Math.ceil(wout / (job.K <= 4 ? 4 : 2)) * (job.K > 8 ? 4 : 1)
  const tilesDone = e.events.filter((ev) => ev.kind === 'tile_end' && ev.job === j && ev.cycle <= s.cycle).length
  const compute = e.events.find((ev) => ev.job === j && ev.kind === 'phase' && ev.label.endsWith('COMPUTE'))
  const from = compute?.cycle ?? 0
  const cyc = Math.max(0, s.cycle - from)
  const util = cyc > 0 ? (e.macsBefore(s.cycle) - e.macsBefore(from)) / (64 * cyc) : 0
  return { tilesDone: Math.min(tilesDone, tiles), tiles, sent: s.sig.words_sent, total: Math.ceil(wout * wout / 4), util, computeCycles: cyc }
}
