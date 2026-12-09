// =============================================================================
// now.ts - "what is happening in this cycle" for the pipeline design
// =============================================================================
import type { Engine } from '../../sim/engine'
import type { Job } from '../../sim/jobs'
import { activities as baseActivities } from '../base/now'
import { unCmdTag } from '../base/tags'
import type { Snap as BaseSnap } from '../base/state'
import type { Activity, Progress } from '../types'
import { C_FLUSH, C_IDLE, C_RUN, F_IDLE, F_IMAGE, F_KERNEL, F_WAIT, type Snap as Snapshot } from './state'

/** What each stage holds, as one line. */
function stages(s: Snapshot): string {
  const c = s.st.ctrl
  const load = c.fstate === F_KERNEL ? `job ${c.l_job + 1} loads its kernel` : c.fstate === F_IMAGE ? `job ${c.l_job + 1} loads its image`
    : c.fstate === F_WAIT ? `job ${c.l_job + 1} is loaded and waits` : 'LOAD is free'
  const comp = c.cstate === C_RUN ? `job ${c.c_job + 1} computes` : c.cstate === C_FLUSH ? `job ${c.c_job + 1} flushes` : 'COMPUTE is idle'
  const out = c.o_count === 0 ? 'nothing to send' : `${c.o_count} job${c.o_count > 1 ? 's' : ''} in the output queue`
  return `${load}; ${comp}; ${out}.`
}

export function phaseStory(s: Snapshot, job: Job): { title: string; body: string } {
  const c = s.st.ctrl, sig = s.sig, pe = s.st.pe
  if (!s.inp.rst_n) return { title: 'Reset', body: 'The chip is held in reset: every stage is idle and every handshake output is 0.' }
  const where = stages(s)
  const row0 = pe.mac_q[0] ? unCmdTag(pe.tag_q[0]) : null
  if (row0) {
    const v = row0.idx - 7
    const also = c.fstate === F_KERNEL || c.fstate === F_IMAGE ? ' At the same time the next job streams in: the array does not wait for it.' : ''
    return {
      title: `Job ${c.c_job + 1}, tile (${row0.r0}, ${row0.c0}): multiplying by W[${row0.u}][${v}]`,
      body: `In row 0 every PE multiplies its pixel by W[${row0.u}][${v}] = ${pe.w_q[0]}; row i does the same i cycles later.${also} Now: ${where}`,
    }
  }
  if (c.cstate === C_FLUSH)
    return { title: 'Flushing', body: `Every command of job ${c.c_job + 1} was issued. For 16 cycles the last pixel reads leave the feeders; then every image row is free for the next job. Now: ${where}` }
  if (c.cstate === C_RUN && sig.band_start && !sig.room_ok)
    return { title: 'Waiting for room in the ring', body: `The next band needs ${sig.ahead} words of the 256-word output ring next to the words not yet sent. It starts when the host has taken enough. Now: ${where}` }
  if (c.fstate === F_KERNEL)
    return { title: 'Loading a kernel', body: `${sig.l_kernel_words} words of ${job.K}×${job.K} weights go into kernel slot ${c.l_slot} of the output RAM. Now: ${where}` }
  if (c.fstate === F_IMAGE)
    return { title: 'Loading an image', body: `${sig.l_image_words} words go into the image RAM. ${c.cstate !== C_IDLE ? `Job ${c.c_job + 1} still reads it, so only rows below ${c.img_rel_row} may be written.` : 'No job computes, so every row is free.'} Now: ${where}` }
  if (c.fstate === F_IDLE && c.cstate === C_IDLE && c.o_count === 0 && !s.st.os.out_valid)
    return s.inp.start
      ? { title: 'The host asks for a job', body: `start is 1 and the LOAD stage is free, so the job is accepted on the coming edge.` }
      : { title: 'Waiting for a job', body: 'Every stage is idle with ready = 1. Nothing moves until the host raises start.' }
  return { title: 'Three stages at work', body: `Now: ${where}` }
}

export function activities(s: Snapshot): Activity[] {
  const { sig, st } = s
  const a: Activity[] = []
  if (sig.take) a.push({ block: 'Controller', role: 'ctl', text: `moves job ${st.ctrl.l_job + 1} from LOAD to COMPUTE; its output starts at ring word ${st.ctrl.next_base}.` })
  if (st.ctrl.cstate === C_RUN && !sig.issue && !st.ctrl.seq_done)
    a.push({ block: 'Controller', role: 'ctl', text: sig.room_ok ? 'waits for a cycle that is a multiple of 4 to start the next band.' : 'waits: no room in the output ring for the next band.' })
  if (sig.load_image && !sig.image_in && !sig.in_ready)
    a.push({ block: 'Input side', role: 'ctl', text: !sig.row_free ? `holds in_ready low: row ${st.inp.row} is still read by the computing job.` : sig.bank_busy ? 'holds in_ready low: a feeder reads that bank this cycle.' : 'holds in_ready low: the row tail must be written first.' })
  if (sig.load_kernel && sig.k_busy && !sig.kernel_done) a.push({ block: 'Input side', role: 'ctl', text: 'holds in_ready low: the output writer uses that bank this cycle.' })
  if (st.os.done) a.push({ block: 'Output side', role: 'out', text: 'drops the finished job from its queue.' })
  // the base lines, minus the ones whose meaning changed
  const base = baseActivities(s as unknown as BaseSnap).filter((x) =>
    !(x.block === 'Controller' && x.text.startsWith('waits')) && !(x.block === 'Host' && x.text.startsWith('takes output word')) &&
    !(x.block === 'Host' && x.text.startsWith('holds start')))
  a.push(...base)
  if (sig.os_transfer) a.push({ block: 'Host', role: 'io', text: `takes output word ${sig.sent_abs} (${(sig.out_data >>> 0).toString(16).padStart(8, '0')}).` })
  return a
}

/** Progress of the job the array works on (or the last one, when idle). */
export function progress(s: Snapshot, e: Engine): Progress {
  const j = Math.max(0, s.st.ctrl.c_job)
  const job = e.test.jobs[j]
  const wout = job.N - job.K + 1
  const tiles = Math.ceil(wout / 8) ** 2
  const tilesDone = e.events.filter((ev) => ev.kind === 'tile_end' && ev.job === j && ev.cycle <= s.cycle).length
  const from = e.events.find((ev) => ev.kind === 'take' && ev.job === j)?.cycle ?? e.acceptCycle[j] ?? 0
  const cyc = Math.max(0, s.cycle - from)
  const util = cyc > 0 ? (e.macsBefore(s.cycle) - e.macsBefore(from)) / (64 * cyc) : 0
  return { tilesDone: Math.min(tilesDone, tiles), tiles, sent: wordsOf(s, e, j), total: Math.ceil(wout * wout / 4), util, computeCycles: cyc }
}

/** Words of job j already taken: absolute words sent minus the words of the jobs before it. */
function wordsOf(s: Snapshot, e: Engine, j: number): number {
  let before = 0
  for (let k = 0; k < j; k++) { const w = e.test.jobs[k].N - e.test.jobs[k].K + 1; before += Math.ceil(w * w / 4) }
  const w = e.test.jobs[j].N - e.test.jobs[j].K + 1
  return Math.max(0, Math.min(Math.ceil(w * w / 4), s.sig.sent_abs - before))
}
