// "What is happening in this cycle" for the base-optimized design.
import type { Engine } from '../../sim/engine'
import type { Job } from '../../sim/jobs'
import { num } from '../../ui/format'
import { progress as baseProgress } from '../base/now'
import type { Snap as BaseSnap } from '../base/state'
import { unCmdTag, unPosTag } from '../base/tags'
import type { Activity, Progress } from '../types'
import { S_COMPUTE, S_DONE, S_FINISH, S_IDLE, S_LOAD_KERNEL, type Snap as Snapshot } from './state'

export function phaseStory(s: Snapshot, job: Job): { title: string; body: string } {
  const c = s.st.ctrl, sig = s.sig, pe = s.st.pe
  if (!s.inp.rst_n) return { title: 'Reset', body: 'The chip is held in reset.' }
  switch (c.state) {
    case S_IDLE:
      return s.inp.start
        ? { title: 'The host asks for a job', body: 'start is 1 and the controller is idle, so the job is accepted on the coming edge.' }
        : { title: 'Waiting for a job', body: 'The controller is idle with ready = 1.' }
    case S_LOAD_KERNEL:
      return { title: 'Loading the kernel', body: `${sig.kernel_words} words of ${job.K}×${job.K} weights go into the kernel area of the image RAM (addresses 192 and up, both banks). There is no image phase: the image will stream in while the array computes.` }
    case S_DONE:
      return { title: 'Job done', body: 'Every output word was taken. done is 1 for this cycle.' }
  }
  const imgIn = sig.image_done ? 'The whole image is in.' : `Image rows in the ring: ${sig.rows_done} of ${job.N}; more keep arriving.`
  const row0 = pe.mac_q[0] ? unCmdTag(pe.tag_q[0]) : null
  if (row0) {
    const v = row0.idx - 7
    return {
      title: `Tile (${row0.r0}, ${row0.c0}): multiplying by W[${row0.u}][${v}]`,
      body: `In row 0 every PE multiplies its pixel by W[${row0.u}][${v}] = ${pe.w_q[0]}. ${row0.u === 0 ? 'Kernel row 0 filled the rows with pixels first.' : 'This kernel row started from the shadow window: no refill.'} ${imgIn}`,
    }
  }
  if (pe.drain_q.some(Boolean)) return { title: 'Sums drain up', body: `The finished sums climb through acc, one row every two cycles, and leave at the top. ${imgIn}` }
  if (c.state === S_FINISH) return { title: 'Finishing', body: `Every command was issued: ${sig.words_sent} of ${sig.total_words} words sent.` }
  if (c.state === S_COMPUTE && sig.row_start && !sig.rows_ok)
    return { title: 'Waiting for image rows', body: `The next kernel row needs image rows up to ${sig.rows_needed - 1}; ${sig.rows_done} are in.` }
  if (c.state === S_COMPUTE && sig.band_start && !sig.room_ok)
    return { title: 'Waiting for room', body: 'The output buffer holds two bands; the next band waits until the one two before it is read out.' }
  return { title: 'Computing', body: `Commands travel toward the array. ${imgIn}` }
}

export function activities(s: Snapshot): Activity[] {
  const a: Activity[] = []
  const { sig, st, inp } = s
  if (inp.start && !sig.job_accept && st.ctrl.state !== S_IDLE) a.push({ block: 'Host', role: 'io', text: 'holds start = 1: the next job waits until the chip is idle.' })
  if (sig.job_accept) a.push({ block: 'Controller', role: 'ctl', text: `accepts the job (N = ${inp.cfg_image_size}, K = ${inp.cfg_kernel_size}).` })
  if (sig.take_k) a.push({ block: 'Input side', role: 'ctl', text: `writes kernel word ${sig.k_wr_word} to address ${192 + sig.k_wr_word} of both image banks.` })
  if (sig.ia_en) a.push({ block: 'Input side', role: 'ctl', text: `writes image row ${st.inp.row} (ring slot ${st.inp.slot}), bank ${sig.ia_bank}, address ${sig.ia_addr}.` })
  if (sig.ib_en) a.push({ block: 'Input side', role: 'ctl', text: `writes the tail of a row to bank ${sig.ib_bank}, address ${sig.ib_addr}.` })
  if (sig.load_image && !sig.image_in && !sig.in_ready) a.push({ block: 'Input side', role: 'ctl', text: sig.ring_room ? 'waits: a read uses port 0 of that bank.' : 'waits: the ring is full.' })
  if (sig.issue) {
    const c = st.ctrl
    const what = [sig.is_load && 'load', sig.is_shift && 'shift', sig.is_mac && 'MAC', sig.is_cap && 'capture', sig.is_bot && 'bottom read'].filter(Boolean).join(' + ') || 'nothing (padding)'
    a.push({ block: 'Controller', role: 'ctl', text: `issues tile (${c.r0}, ${c.c0}), kernel row ${c.u}, step ${c.idx}: ${what}.` })
  } else if (st.ctrl.state === S_COMPUTE && !st.ctrl.seq_done)
    a.push({ block: 'Controller', role: 'ctl', text: !sig.rows_ok ? 'waits for image rows.' : !sig.room_ok && sig.band_start ? 'waits for room in the output buffer.' : 'waits for a cycle that is a multiple of 4.' })
  const reads = [0, 1, 2, 3, 4, 5, 6, 7].filter((f) => sig.px_rd_en[f])
  if (reads.length) a.push({ block: 'Pixel feeders', role: 'dp', text: `feeder${reads.length > 1 ? 's' : ''} ${reads.join(', ')} read image words.` })
  if (sig.bt_rd1_en || sig.bt_rd0_en) a.push({ block: 'Bottom feeder', role: 'dp', text: `reads image row ${(st.fd.next_row[7] + 8) & 127} for the row below the array.` })
  if (sig.wt_req && sig.wt_gnt) a.push({ block: 'Weight feeder', role: 'dp', text: `fetches kernel word ${sig.wt_word} through bank ${sig.wt_bank}, port ${sig.wt_port}.` })
  let macs = 0
  for (let n = 0; n < 64; n++) macs += st.pe.mac_q[n]
  if (macs) a.push({ block: 'Array', role: 'dp', text: `${macs} of 64 PEs multiply-accumulate.` })
  if (st.pe.load_q.some(Boolean)) a.push({ block: 'Array', role: 'dp', text: 'rows load their shadow window: a new kernel row without a refill.' })
  if (sig.top_res_valid) {
    const t = sig.top_res_tag[0] >= 0 ? unPosTag(sig.top_res_tag[0]) : null
    a.push({ block: 'Array', role: 'dp', text: `finished sums of output row ${t ? t.r : '?'} are at the top (${num(sig.top_res[0])}, ...).` })
  }
  if (sig.row_valid) a.push({ block: 'Rescalers', role: 'out', text: `hand 8 pixels to the writer: ${Array.from(sig.row_pixels).join(', ')}.` })
  if (sig.wr_en) a.push({ block: 'Output writer', role: 'out', text: `writes address ${sig.wr_addr} of the output buffer.` })
  if (sig.os_rd_en) a.push({ block: 'Output side', role: 'out', text: `reads output row ${sig.rows_read}, word ${st.os.rd_w}.` })
  if (sig.os_transfer) a.push({ block: 'Host', role: 'io', text: `takes output word ${sig.words_sent}.` })
  else if (sig.out_valid) a.push({ block: 'Host', role: 'io', text: 'is not ready: the output word waits.' })
  if (sig.done) a.push({ block: 'Controller', role: 'ctl', text: 'pulses done.' })
  return a
}

export const progress = (s: Snapshot, e: Engine): Progress => baseProgress(s as unknown as BaseSnap, e)
