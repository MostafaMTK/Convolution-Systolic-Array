// Which job of the test the array is working on at a snapshot. One job at a time (base): the
// last accepted. Designs that overlap jobs keep a shadow `ctrl.c_job` (the computing job).
import type { Engine, Snapshot } from '../sim/engine'

export function arrayJobIndex(s: Snapshot, e: Engine): number {
  const cj = (s.st as { ctrl?: { c_job?: number } }).ctrl?.c_job
  return typeof cj === 'number' ? Math.max(0, cj) : e.jobAtCycle(s.cycle)
}
export const arrayJob = (s: Snapshot, e: Engine) => e.test.jobs[arrayJobIndex(s, e)]
