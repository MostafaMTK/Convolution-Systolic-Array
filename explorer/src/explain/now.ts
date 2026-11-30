// =============================================================================
// now.ts - "what is happening in this cycle", in plain words, from live values
// =============================================================================
import type { Engine, Snapshot } from '../sim/engine'
import type { Job } from '../sim/jobs'
import { S_COMPUTE, S_DONE, S_FINISH, S_IDLE, S_LOAD_IMAGE, S_LOAD_KERNEL } from '../sim/state'
import { unCmdTag, unPosTag } from '../sim/tags'
import { num } from '../ui/format'

export interface Activity { block: string; role: 'ctl' | 'mem' | 'dp' | 'out' | 'io'; text: string }

/** One paragraph about the phase the job is in. */
export function phaseStory(s: Snapshot, job: Job): { title: string; body: string } {
  const c = s.st.ctrl, sig = s.sig, pe = s.st.pe
  if (!s.inp.rst_n) return { title: 'Reset', body: 'The chip is held in reset: every control register keeps its start value, and every handshake output is 0.' }
  switch (c.state) {
    case S_IDLE:
      return s.inp.start
        ? { title: 'The host asks for a job', body: `start is 1 with N = ${s.inp.cfg_image_size}, K = ${s.inp.cfg_kernel_size}, M = ${s.inp.cfg_scale}, s = ${s.inp.cfg_shift}. The controller is idle and ready, so the job is accepted on the coming clock edge.` }
        : { title: 'Waiting for a job', body: 'The controller is idle with ready = 1. Nothing moves until the host raises start.' }
    case S_LOAD_KERNEL:
      return { title: 'Loading the kernel', body: `The host streams the ${job.K} × ${job.K} kernel: ${sig.kernel_words} words of 4 weights. Each goes straight into the kernel area of the output RAM. The array is idle.` }
    case S_LOAD_IMAGE:
      return { title: 'Loading the image', body: `${sig.image_words} words carry the ${job.N} × ${job.N} image, packed 4 pixels per word. The row realigner rewrites them so each image row starts on a fresh word: even rows in bank 0, odd rows in bank 1. The array is idle.` }
    case S_DONE:
      return { title: 'Job done', body: 'Every output word was taken by the host. done is 1 for this one cycle; the controller returns to IDLE next.' }
  }
  const row0 = pe.mac_q[0] ? unCmdTag(pe.tag_q[0]) : null
  if (row0) {
    const v = row0.idx - 7
    return {
      title: `Tile (${row0.r0}, ${row0.c0}): multiplying by W[${row0.u}][${v}]`,
      body: `The array computes the 8 × 8 output pixels whose top-left is out[${row0.r0}][${row0.c0}]. In row 0 every PE multiplies its pixel by W[${row0.u}][${v}] = ${pe.w_q[0]}, and PE(0, j) holds I[${row0.r0 + row0.u}][${row0.c0 + v} + j]. Row i does the same thing i cycles later: that is the skew.`,
    }
  }
  if (pe.res_valid_q.some(Boolean))
    return { title: 'Finished sums climb out of the array', body: 'A tile is complete. Each PE copied its sum into its result register; the sums move up one row per cycle and leave from the top, toward the rescalers.' }
  if (pe.shift_q.some(Boolean) || pe.mac_q.some(Boolean))
    return { title: 'Filling the rows with pixels', body: 'Shift-only tokens: before the first multiplication of a kernel row, each array row takes 7 pixels from its feeder so all 8 PEs hold one.' }
  if (c.state === S_FINISH)
    return { title: 'Finishing', body: `Every command was issued. The output side still streams words to the host: ${sig.words_sent} of ${sig.total_words} sent.` }
  if (c.state === S_COMPUTE && sig.band_start && !sig.room_ok)
    return { title: 'Waiting for room', body: 'The next band of 8 output rows needs room in the circular output buffer. It starts when the host has taken enough words.' }
  return { title: 'Computing', body: 'Commands travel toward the array: the weight feeder and the pixel feeders need two cycles to fetch their data from SRAM.' }
}

/** One line per block that does something in this cycle. */
export function activities(s: Snapshot): Activity[] {
  const a: Activity[] = []
  const { sig, st, inp } = s
  if (inp.start && !sig.job_accept && st.ctrl.state !== S_IDLE) a.push({ block: 'Host', role: 'io', text: 'holds start = 1: the next job waits until the chip is idle.' })
  if (sig.job_accept) a.push({ block: 'Controller', role: 'ctl', text: `accepts the job (N = ${inp.cfg_image_size}, K = ${inp.cfg_kernel_size}) on the coming edge.` })
  if (sig.take_k) a.push({ block: 'Input side', role: 'ctl', text: `takes kernel word ${st.inp.k_count} (weights ${st.inp.k_count * 4} to ${st.inp.k_count * 4 + 3}) and writes it to output RAM bank ${sig.k_wr_bank}, address ${sig.k_wr_addr}.` })
  if (sig.ia_en) {
    const c0 = st.inp.col & ~3
    a.push({ block: 'Input side', role: 'ctl', text: `takes image word ${st.inp.i_count}; writes image row ${st.inp.row}, columns ${c0} to ${c0 + 3}, to bank ${sig.ia_bank}, address ${sig.ia_addr}${sig.ia_mask !== 15 ? ' (only some bytes)' : ''}.` })
  }
  if (sig.ib_en) a.push({ block: 'Input side', role: 'ctl', text: `writes the tail of a row to bank ${sig.ib_bank}, address ${sig.ib_addr} (one cycle after its first part).` })
  if (sig.issue) {
    const c = st.ctrl
    const what = sig.is_mac ? `shift + MAC with W[${c.u}][${c.idx - 7}]` : sig.is_shift ? 'shift only (fill)' : 'nothing (padding)'
    a.push({ block: 'Controller', role: 'ctl', text: `issues a command for tile (${c.r0}, ${c.c0}), kernel row ${c.u}, step ${c.idx}: ${what}.` })
  } else if (st.ctrl.state === S_COMPUTE && !st.ctrl.seq_done)
    a.push({ block: 'Controller', role: 'ctl', text: sig.room_ok ? 'waits for a cycle that is a multiple of 4 to start the next band.' : 'waits: no room in the output buffer for the next band.' })
  const reads = [0, 1, 2, 3, 4, 5, 6, 7].filter((f) => sig.px_rd_en[f])
  if (reads.length) a.push({ block: 'Pixel feeders', role: 'dp', text: `${reads.length > 1 ? 'feeders' : 'feeder'} ${reads.join(', ')} read ${reads.length > 1 ? 'image words' : 'an image word'} (4 pixels each).` })
  if (sig.wt_rd_en) a.push({ block: 'Weight feeder', role: 'dp', text: `reads kernel word ${sig.cmd_wi >> 2} (weights ${sig.cmd_wi} to ${sig.cmd_wi + 3}).` })
  if (sig.tok_mac || sig.tok_shift) a.push({ block: 'Weight feeder', role: 'dp', text: sig.tok_mac ? `sends a MAC token with w = ${sig.tok_w} into the top row.` : 'sends a shift-only token into the top row.' })
  let macs = 0
  for (let n = 0; n < 64; n++) macs += st.pe.mac_q[n]
  if (macs) a.push({ block: 'Array', role: 'dp', text: `${macs} of 64 PEs multiply-accumulate.` })
  if (sig.top_res_valid) {
    const t = sig.top_res_tag[0] >= 0 ? unPosTag(sig.top_res_tag[0]) : null
    a.push({ block: 'Array', role: 'dp', text: `the finished sums of output row ${t ? t.r : '?'} leave the top (${num(sig.top_res[0])}, ${num(sig.top_res[1])}, ...).` })
  }
  if (sig.row_valid) a.push({ block: 'Rescalers', role: 'out', text: `hand 8 output pixels to the writer: ${Array.from(sig.row_pixels).join(', ')}.` })
  if ((sig.wa_en && !sig.k_wr_en) || sig.wb_en) a.push({ block: 'Output writer', role: 'out', text: `writes ${(sig.wa_en ? 1 : 0) + (sig.wb_en ? 1 : 0)} word${sig.wa_en && sig.wb_en ? 's' : ''} into the output buffer, with byte masks.` })
  if (st.wr.ready_update) a.push({ block: 'Output writer', role: 'out', text: `a band is complete: ${st.wr.new_ready} words will be ready to send.` })
  if (sig.os_rd_en) a.push({ block: 'Output side', role: 'out', text: `reads output word ${st.os.next_word} from bank ${sig.os_rd_bank}.` })
  if (sig.os_transfer) a.push({ block: 'Host', role: 'io', text: `takes output word ${sig.words_sent} (${(sig.out_data >>> 0).toString(16).padStart(8, '0')}).` })
  else if (sig.out_valid) a.push({ block: 'Host', role: 'io', text: 'is not ready: the output word waits (back-pressure).' })
  if (sig.done) a.push({ block: 'Controller', role: 'ctl', text: 'pulses done: the job is complete.' })
  return a
}

export interface Progress { tilesDone: number; tiles: number; sent: number; total: number; util: number; computeCycles: number }

/** Job progress and how busy the PEs have been since the job started computing. */
export function progress(s: Snapshot, e: Engine): Progress {
  const j = e.jobAtCycle(s.cycle)
  const job = e.test.jobs[j]
  const wout = job.N - job.K + 1
  const tiles = Math.ceil(wout / 8) ** 2
  const tilesDone = e.events.filter((ev) => ev.kind === 'tile_end' && ev.job === j && ev.cycle <= s.cycle).length
  const start = e.firstEvent('phase', j, e.acceptCycle[j] ?? 0)
  const compute = e.events.find((ev) => ev.job === j && ev.kind === 'phase' && ev.label.endsWith('COMPUTE'))
  const from = compute?.cycle ?? start?.cycle ?? 0
  const cyc = Math.max(0, s.cycle - from)
  const util = cyc > 0 ? (e.macsBefore(s.cycle) - e.macsBefore(from)) / (64 * cyc) : 0
  return { tilesDone: Math.min(tilesDone, tiles), tiles, sent: s.sig.words_sent, total: Math.ceil(wout * wout / 4), util, computeCycles: cyc }
}

