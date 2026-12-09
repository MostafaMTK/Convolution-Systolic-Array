// =============================================================================
// types.ts - what a design gives the Optimizations tab
// =============================================================================
// Each design lists its optimizations as steps, in the order they build on each other.
// A step says what was slow (problem), what the design does instead (idea) and what it
// buys (gain, with measured numbers), shows the idea in a small interactive demo, and can
// jump into the real simulation at a cycle where it happens (sim).
// =============================================================================
import type { ComponentType } from 'react'
import type { Snapshot } from '../sim/engine'
import type { MemUnit, View } from '../store'

export interface SimJump {
  /** the button's words, e.g. "See a shadow capture" */
  label: string
  view: View
  memUnit?: MemUnit
  /** true at the cycles where the step happens */
  find: (s: Snapshot) => boolean
  /** a public test that shows it, for jobs that do not (e.g. K > 8 only) */
  preset: string
}

export interface OptimStep {
  id: string
  title: string
  /** what costs cycles, area or power without it */
  problem: string
  /** what the design does instead */
  idea: string
  /** what it buys, with numbers */
  gain: string
  Demo?: ComponentType
  sim?: SimJump
}

export interface OptimDesign {
  /** one line: what this design is, relative to the base */
  headline: string
  intro: string
  steps: OptimStep[]
}
