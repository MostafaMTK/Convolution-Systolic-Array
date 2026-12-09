// The pipeline design in the Optimizations tab: overlapped jobs, step by step.
import { OptimView } from '../../optim/OptimView'
import { OverlapDemo, QueueDemo, ReleaseDemo, StageDemo } from '../../optim/demos/pipe'
import type { OptimDesign } from '../../optim/types'

export const OPTIM: OptimDesign = {
  headline: 'The base datapath with jobs overlapped: the next job loads while this one computes and the last one drains.',
  intro: 'The array, feeders and memories are the base design\'s; what changes is that up to three jobs are in the chip at once, one per stage (LOAD, COMPUTE, OUTPUT). A single job takes as long as on the base; the gain shows on jobs back to back: p4 (three jobs) 3,808 → 3,583 cycles, the reference workload p6 23,501 → 22,348.',
  steps: [
    {
      id: 'overlap', title: 'Load the next job while this one computes',
      problem: 'The base raises ready only in IDLE: the next job\'s kernel and image wait until the current job\'s last word is sent.',
      idea: 'Three stages, each holding a different job: LOAD takes the next kernel and image while COMPUTE runs the array and OUTPUT sends the previous job\'s last words.',
      gain: 'The loading of job n + 1 hides behind job n. Below, the job you picked runs on the base and on the pipeline (real simulations).',
      Demo: OverlapDemo,
      sim: { label: 'See the next kernel load during a compute', view: 'overview', find: (s) => !!s.sig.k_wr_en && s.sig.l_slot !== s.sig.c_slot && s.st.ctrl.cstate !== 0, preset: 'p4' },
    },
    {
      id: 'stages', title: 'Each stage keeps its own copy of the job',
      problem: 'With one set of N, K, M, s registers and one kernel area, the next job would overwrite what the running job still uses.',
      idea: 'Each stage copies the job\'s numbers when the job moves in, and the kernel has two slots (output RAM 128 and 160): the loading job writes one while the computing job reads the other.',
      gain: 'Jobs of any sizes can follow each other with no hazard, for the cost of a few registers and 32 words of free output RAM.',
      Demo: StageDemo,
      sim: { label: 'See the two kernel slots in use', view: 'memory', memUnit: 'input', find: (s) => !!s.sig.k_wr_en && s.sig.l_slot !== s.sig.c_slot && s.st.ctrl.cstate !== 0, preset: 'p4' },
    },
    {
      id: 'release', title: 'Image rows are released as soon as no tile needs them',
      problem: 'The next image goes into the same image RAM, so it could only start once the whole current job is computed.',
      idea: 'The controller releases image rows band by band: a row below the band in work is never read again, and the next job\'s rows can be written there.',
      gain: 'The next image streams in during the compute, so the next job starts computing soon after this one ends.',
      Demo: ReleaseDemo,
      sim: { label: 'See the next image load during a compute', view: 'memory', memUnit: 'input', find: (s) => !!s.sig.load_image && s.st.ctrl.cstate !== 0, preset: 'p4' },
    },
    {
      id: 'queue', title: 'One output ring, words numbered across jobs',
      problem: 'In the base each job restarts its output words at 0; two jobs could not share the buffer.',
      idea: 'Output words get absolute numbers in the one 256-word ring, and the output side keeps a queue of up to two job ends (e0_end, e1_end): it raises done for one job and goes on with the next with no gap.',
      gain: 'The output of job n overlaps the compute of job n + 1, without a second buffer.',
      Demo: QueueDemo,
      sim: { label: 'See two jobs in the output queue', view: 'memory', memUnit: 'output', find: (s) => s.st.os.q_count > 1, preset: 'p4' },
    },
  ],
}

export const Optim = () => <OptimView data={OPTIM} />
