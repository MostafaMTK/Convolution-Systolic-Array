// =============================================================================
// types.ts - what a design gives the memory view
// =============================================================================
// The view (views/MemoryView.tsx) is shared: the scenes, the memory dumps, the image,
// kernel and output panels, the cases list and the activity strip. Each design gives the
// parts that follow from its own RTL: the traffic of a cycle (its ports and their
// arbitration), where the kernel sits, how output words are numbered, the cases its units
// handle, and the unit cards whose registers differ from the base design's.
// =============================================================================
import type { ComponentType, LazyExoticComponent } from 'react'
import type { Snapshot } from '../sim/engine'
import type { Case } from './cases'
import type { Sram } from '../sim/sram'
import type { Access, Loc, Ram, Unit } from './layout'

/** The job whose output image the view shows, in output-word numbers. */
export interface OutJob {
  /** the first output word of the job (0 when every job starts the buffer afresh) */
  base: number
  wout: number
  /** words of this job the host has taken / that are complete (absolute word numbers) */
  sent: number
  ready: number
}

export interface MemoryMap {
  traffic: (s: Snapshot) => Access[]
  /** the first output-RAM address of the kernel the input side writes ('load') or the weight feeder reads ('compute') */
  kernelBase: (s: Snapshot, who: 'load' | 'compute') => number
  /** the output word (absolute number) a writer access goes to */
  writeWord: (a: Access, s: Snapshot) => number
  /** the job of the output image panel */
  outJob: (s: Snapshot) => OutJob
  /** true if output words are numbered across jobs (a ring shared by jobs), false if each job starts at word 0 */
  absoluteWords: boolean
  /** the words of the kernel and the image of the job being loaded, its N, and whether results are being made */
  io: (s: Snapshot) => { kernelWords: number; imageWords: number; n: number; outActive: boolean }
  CASES: Case[]
  /** unit cards that differ from the base design's */
  units?: Partial<Record<Unit, ComponentType<{ snap: Snapshot; feeder: number | null }>>>
  /** a line under the unit list (what is special about this design's memory) */
  note?: string

  // ---- where the design's layout differs from the base design's (each defaults to base)
  /** where weight wi = u*K + v of a K x K kernel lives in the output RAM (default: packed, layout.ts weightLoc) */
  weightLoc?: (wi: number, K: number, kb: number) => Loc
  /** the output-RAM addresses the kernel dump lists (and what each word holds, and the panel's lines) */
  kernelAddrs?: (K: number, kb: number, s: Snapshot) => number[]
  kernelMeaning?: (bank: number, addr: number, K: number, kb: number) => string
  kernelText?: (kb: number) => string[]
  /** a unit's title, the line under it, its RTL file(s), and the two arrows of its scene */
  unitText?: Partial<Record<Unit, { title?: string; sub?: string; file?: string; arrows?: [string, string] }>>
  /** why a unit does nothing this cycle (default: the base design's reasons) */
  idle?: (unit: Unit, s: Snapshot) => string | undefined
  /** units busy this cycle without a RAM access (the stages after a read) */
  busy?: (s: Snapshot) => Unit[]
  /** a design whose RAMs hold rows in slots (an image ring, output row slots) instead of base's maps */
  rows?: RowLayout
}

/** RAMs organised as row slots: which row a slot holds depends on the cycle. */
export interface RowLayout {
  /** the SRAM macro of (ram, bank) in the state */
  macro: (s: Snapshot, ram: Ram, bank: number) => Sram
  outBanks: number
  /** the RAM that holds the kernel */
  kernelRam: Ram
  pixelLoc: (R: number, C: number) => Loc
  /** the image row an image-RAM address holds at s (-1: none, or not image data) */
  imgRowOf: (bank: number, addr: number, s: Snapshot) => number
  imgAddrs: (N: number) => number[]
  imgText: string[]
  /** where output pixel (r, c) lives (s: for a design whose output layout depends on the job) */
  outPixelLoc: (r: number, c: number, s: Snapshot) => Loc
  /** the output row an output-RAM address holds at s (-1: none) */
  outRowOf: (bank: number, addr: number, s: Snapshot) => number
  outText: string[]
  /** the last image-RAM address of the ring (default 191) */
  imgHi?: number
  /** the output pixel byte b of an output-RAM address holds at s (default: row slots of 16 words) */
  outByteAt?: (bank: number, addr: number, byte: number, s: Snapshot) => { r: number; c: number } | null
  /** what an output-RAM word holds, for the word-by-word dump (default: its row slot) */
  outMeaning?: (bank: number, addr: number, Wout: number, s: Snapshot) => string
  /** where an output pixel's address sits, for its tooltip (default: slot and word) */
  outWhere?: (L: Loc) => string
  /** output rows complete / read by the output side */
  outProgress: (s: Snapshot) => { ready: number; read: number }
}

/** The macro of (ram, bank): the design's own, or base's two-bank arrays. */
export function macroOf(M: MemoryMap, s: Snapshot, ram: Ram, bank: number): Sram {
  return M.rows ? M.rows.macro(s, ram, bank) : (ram === 'img' ? s.st.img : s.st.out)[bank]
}

export interface MemoryDesign {
  View: ComponentType | LazyExoticComponent<ComponentType>
  map: MemoryMap
}
