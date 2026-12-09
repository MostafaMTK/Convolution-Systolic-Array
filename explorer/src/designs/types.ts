// =============================================================================
// types.ts - what one design (one RTL version of the accelerator) gives the explorer
// =============================================================================
// The explorer shell (transport, waveform, block-diagram renderer, code panel, explainer)
// is shared. Everything that knows the registers of one particular RTL lives in its folder
// under src/designs/<id>/ and is handed to the shell as one DesignDef:
//   - the cycle-accurate model (comb / tick over its own State and Sig)
//   - the traced wires and the event detector
//   - the block diagram (blocks and wires of its conv_accel.v)
//   - the array view, the explanations, the code probes and the guided tour
// =============================================================================
import type { ComponentType, LazyExoticComponent } from 'react'
import type { Engine, Snapshot, TraceDef, SimEvent } from '../sim/engine'
import type { Job } from '../sim/jobs'
import type { Block, Link } from '../graph/overview'
import type { Hover } from '../explain/types'
import type { Probe } from '../explain/probes'
import type { View } from '../store'
import type { WiringLayout } from '../graph/wiring'
import type { LogicDesign } from '../logic/bind'
import type { MemoryDesign } from '../memory/types'

/** Top-level input ports for one cycle (the same pins on every design). */
export interface Inputs {
  rst_n: number
  cfg_image_size: number
  cfg_kernel_size: number
  cfg_scale: number
  cfg_shift: number
  start: number
  in_data: number
  in_valid: number
  out_ready: number
}

/** The wires every design has (the chip's output pins and the handshakes), read by the shell. */
export interface PortSig {
  ready: number; in_ready: number; done: number; job_accept: number
  out_valid: number; out_data: number
}

export interface Activity { block: string; role: 'ctl' | 'mem' | 'dp' | 'out' | 'io'; text: string }
export interface Progress { tilesDone: number; tiles: number; sent: number; total: number; util: number; computeCycles: number; unit?: string }
export interface Question { text: string; answer: number; why: string }
export interface TourSetup { cycle: number; view: View; select?: string | null; pe?: number | null; code?: string | null }
export interface TourStep { title: string; body: string; setup: (e: Engine) => TourSetup }

/** Per-cycle event detection, with whatever memory of the previous cycles it needs. */
export type Detector = (c: number, snap: { st: any; sig: any; inp: Inputs }, emit: (kind: string, label: string, job?: number) => void) => void // eslint-disable-line @typescript-eslint/no-explicit-any

/** A button of the transport's "jump to" menu. */
export interface Jump { label: string; kinds?: string[] }

/** A probe-focus selector shown above a file in the debugger (which PE / feeder / column). */
export interface FocusPicker { file: string; label: string; row: boolean; col: boolean }

/* eslint-disable @typescript-eslint/no-explicit-any */
export interface DesignDef<S = any, G extends PortSig = any> {
  id: string
  /** short name for the picker */
  name: string
  /** one-line subtitle under the title */
  tagline: string
  /** a paragraph for the design picker */
  about: string

  // ---- the model
  newState: () => S
  newSig: () => G
  cloneState: (s: S) => S
  comb: (st: S, inp: Inputs, g: G) => G
  tick: (st: S, inp: Inputs, g: G) => void
  /** the controller phase shown in the transport (index into STATE_NAMES) */
  phaseOf: (st: S) => number
  STATE_NAMES: string[]
  PHASE_COLOR: string[]
  /** what the controller does in each phase (the phase card) */
  PHASE_WHAT: string[]
  PHASE_CYCLE: string
  /** wires recorded on every cycle; must include 'state', 'macs', 'out_data' */
  TRACES: TraceDef[]
  /** a fresh event detector for one engine run */
  detector: (e: Engine) => Detector
  JUMPS: Jump[]

  // ---- the RTL
  RTL: Record<string, string>
  TAB_ORDER: string[]
  /** how each overview block appears in conv_accel.v: the first line of its instance */
  INSTANCE_START: Record<string, string>
  FOCUS: FocusPicker[]
  PROBES: Probe[]
  /** the file the code panel opens on, per view */
  defaultFile: { overview: string; array: string; pe: string }

  // ---- the block diagram
  BLOCKS: Block[]
  LINKS: Link[]
  /** colour of PE n in the little grid inside the array block */
  miniCell: (s: Snapshot, n: number) => 'mac' | 'res' | 'shift' | null

  // ---- the array view and the teaching layer
  ArrayView: ComponentType | LazyExoticComponent<ComponentType>
  arrayTab: string
  GLOSSARY: Record<string, { term: string; def: string }>
  meaning: (wire: string) => string | undefined
  phaseStory: (s: Snapshot, job: Job) => { title: string; body: string }
  activities: (s: Snapshot) => Activity[]
  progress: (s: Snapshot, e: Engine) => Progress
  question: (s: Snapshot, pe: number | null) => Question | null
  TOUR: TourStep[]
  hoverPe: (n: number) => Hover
  PRESET_NOTES: Record<string, string>

  // ---- optional views (the shell hides them for a design without them)
  /** the detailed-wiring layout of the block diagram */
  WIRING?: WiringLayout
  /** the logic views drawn from the RTL (layouts in src/logic/gen/<id>/) */
  LOGIC?: LogicDesign
  /** the memory view */
  MEMORY?: MemoryDesign
}
/* eslint-enable @typescript-eslint/no-explicit-any */

export type { SimEvent }
