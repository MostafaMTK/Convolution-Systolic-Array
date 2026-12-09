// The narration above the array view (the view itself is the base design's).
import type { Job } from '../../sim/jobs'
import { unCmdTag } from '../base/tags'
import { S_COMPUTE, S_FINISH, S_LOAD_KERNEL, type Snap as Snapshot } from './state'

export function arrayStory(snap: Snapshot, job: Job): { title: string; body: string } {
  const { st } = snap
  const c = st.ctrl
  if (c.state === S_LOAD_KERNEL) return { title: 'Loading the kernel', body: `The array is idle while ${job.K}×${job.K} weights go into the image RAM.` }
  const row0 = st.pe.mac_q[0] ? unCmdTag(st.pe.tag_q[0]) : null
  if (row0) {
    const v = row0.idx - 7
    return {
      title: `Tile (${row0.r0}, ${row0.c0}): kernel row ${row0.u}, weight W[${row0.u}][${v}] in row 0`,
      body: row0.u === 0
        ? `Kernel row 0: the rows were filled with pixels first. During the MACs every PE also captures the pixel of the PE below into its shadow register: the window of kernel row 1.`
        : `Kernel row ${row0.u} started by loading the shadow window: no refill. W[${row0.u}][${v}] = ${st.pe.w_q[0]}.`,
    }
  }
  if (st.pe.load_q.some(Boolean)) return { title: 'Loading the shadow window', body: 'Each PE copies its shadow pixel into x: the next kernel row starts at once.' }
  if (st.pe.drain_q.some(Boolean)) return { title: 'Sums drain up through acc', body: 'Every two cycles the top row is a finished tile row and all sums move up one row.' }
  if (st.pe.shift_q.some(Boolean)) return { title: 'Filling the rows with pixels', body: 'Kernel row 0 shifts 7 pixels into each row before its first MAC.' }
  if (c.state === S_COMPUTE) return { title: 'Waiting', body: 'For image rows, for room in the output buffer, or for the next multiple of 4.' }
  if (c.state === S_FINISH) return { title: 'Sending the last output words', body: 'Every command is issued.' }
  return { title: 'Waiting for a job', body: 'Step forward, or jump to the next event.' }
}
