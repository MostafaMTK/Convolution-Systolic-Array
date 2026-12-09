// The narration above the array view (the view itself is the base design's).
import type { Job } from '../../sim/jobs'
import { unCmdTag } from '../base/tags'
import { C_FLUSH, C_RUN, F_IMAGE, F_KERNEL, type Snap as Snapshot } from './state'

export function arrayStory(snap: Snapshot, job: Job): { title: string; body: string } {
  const { st } = snap
  const c = st.ctrl
  const loading = c.fstate === F_KERNEL || c.fstate === F_IMAGE
  const meanwhile = loading ? ` Meanwhile job ${c.l_job + 1} loads its ${c.fstate === F_KERNEL ? 'kernel' : 'image'}.` : ''
  const row0 = st.pe.mac_q[0] ? unCmdTag(st.pe.tag_q[0]) : null
  if (row0) {
    const v = row0.idx - 7
    return {
      title: `Job ${c.c_job + 1}, tile (${row0.r0}, ${row0.c0}): kernel row ${row0.u}, weight W[${row0.u}][${v}] in row 0`,
      body: `Every PE in row 0 multiplies its pixel by W[${row0.u}][${v}] = ${st.pe.w_q[0]} (a ${job.K}×${job.K} kernel). Row i does the same i cycles later.${meanwhile}`,
    }
  }
  if (st.pe.res_valid_q.some(Boolean))
    return { title: 'Finished sums move up', body: `A tile is complete; its sums climb out of the top, one row per cycle, to the rescalers.${meanwhile}` }
  if (st.pe.shift_q.some(Boolean))
    return { title: 'Filling the rows with pixels', body: `Shift tokens without a MAC: each row takes 7 pixels before the first multiplication.${meanwhile}` }
  if (c.cstate === C_FLUSH) return { title: 'Flushing', body: `The last commands leave the feeders; then every image row is free.${meanwhile}` }
  if (c.cstate === C_RUN) return { title: 'Waiting for room in the output ring', body: `The next band starts when its words fit in the 256-word ring.${meanwhile}` }
  return { title: loading ? 'The array waits for the next job' : 'No job is computing', body: loading ? `Job ${c.l_job + 1} is still loading; the array starts as soon as its image is in.` : 'Step forward, or jump to the next event.' }
}
