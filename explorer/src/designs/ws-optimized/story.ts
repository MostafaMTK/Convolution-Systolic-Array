// The narration above the snake array view.
import type { Job } from '../../sim/jobs'
import { S_COMPUTE, S_FINISH, S_LOAD_KERNEL, type Snap } from './state'

export function arrayStory(snap: Snap, job: Job): { title: string; body: string } {
  const { st, sig } = snap
  const c = st.ctrl
  if (c.state === S_LOAD_KERNEL) return { title: 'Loading the kernel', body: `${job.K}×${job.K} weights go into the top of the image RAM (addresses 224..255); then the first chunk is sent to the PEs as weight tokens.` }
  let valid = 0
  for (let S = 0; S < 64; S++) valid += st.pe.pv_q[S]
  if (valid)
    return {
      title: `Rows ${c.cur_r}${sig.split ? '..' + (c.cur_r + 3) : ' and ' + (c.cur_r + 1)}${sig.big ? `, kernel chunk ${c.cur_ci}` : ''}: ${valid} psums on the snake`,
      body: `Each psum gains one product per PE: its weight times the pixel passing by. Streams A and B alternate every cycle, so every PE does useful work each cycle.${sig.split ? ' K ≤ 4: the two halves of the snake work on two row pairs at once.' : ''}${sig.big ? ' K > 8: psums of chunks 0..2 are parked in the output RAM and fed back for the next chunk.' : ''}`,
    }
  if (sig.tok_v || st.pe.wv_q.some(Boolean)) return { title: 'Weight tokens travel', body: 'Tokens leave in snake order. Each hops along the snake until it reaches a PE whose shadow register is free, and stays there: token s ends in PE s, with no tag.' }
  if (c.state === S_COMPUTE && !sig.rows_ok && !c.pending && !c.cur_valid)
    return { title: 'The image streams in', body: `The image goes into a ring of 28 rows while the array computes. The next segment needs image rows below ${sig.rows_need}; ${sig.rows_done} are written.` }
  if (c.state === S_COMPUTE) return { title: 'Starting a segment', body: 'The pixel feeders started; the first psums enter the snake 16 cycles after the decision.' }
  if (c.state === S_FINISH) return { title: 'Sending the last output words', body: 'Every segment has run.' }
  return { title: 'Waiting for a job', body: 'Step forward, or jump to the next event.' }
}
