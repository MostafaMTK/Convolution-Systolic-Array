// =============================================================================
// bind.ts - which module each block's logic view draws, and where its live values come from
// =============================================================================
// A schematic's leaves are its input ports, its registers and the SRAM outputs. They are
// read from the simulation (src/sim), which follows the RTL's names; the few ports whose
// top-level net has another name, or that belong to one copy of a repeated module, are
// listed here.
// =============================================================================
import type { Snapshot } from '../sim/engine'
import type { Leaves, V } from './rtl/evaluate'
import type { FunctionGroup } from './functions'

/** Which copy of a repeated module: the PE number (8*i + j), the feeder row, the rescaler column. */
export type Focus = 'pe' | 'row' | 'col'

export interface LogicDef {
  block: string
  file: string
  title: string
  focus?: Focus
  /** the instance path in conv_accel.v, for the breadcrumb */
  instance: (k: number) => string
}

export interface LogicDesign {
  /** which module each block opens */
  LOGIC: LogicDef[]
  /** the registers of each module, in the design's model state */
  REGS: Record<string, (s: Snapshot) => Record<string, unknown>>
  /** input ports whose value is not the top-level net of the same name (null: use that net) */
  inputOverride: (file: string, name: string, s: Snapshot, k: number) => V | null
  /** an SRAM macro output: module file, instance name, port ('dout0' | 'dout1') */
  sram: (file: string, inst: string, port: string, s: Snapshot) => number
  /** the function groups drawn as frames, per file */
  FUNCTIONS: Record<string, FunctionGroup[]>
  /** output ports whose simulation value is not the top-level net of the same name (tests/schematic.test.ts) */
  outExpect?: (file: string, name: string, s: Snapshot, k: number) => bigint | undefined
}

export const logicOf = (L: LogicDesign | undefined, block: string) => L?.LOGIC.find((d) => d.block === block)

export const big = (x: number | undefined): V => (x === undefined || Number.isNaN(x) ? undefined : BigInt(Math.round(x)) & 0xffffffffn)
export const pack = (a: ArrayLike<number>, w: number) => { let v = 0n; for (let i = a.length - 1; i >= 0; i--) v = (v << BigInt(w)) | BigInt(a[i]); return v }

/** The leaves of the schematic of `file`, copy k, at snapshot s. */
export function leavesOf(L: LogicDesign, file: string, s: Snapshot, k: number): Leaves {
  const regs = L.REGS[file]?.(s)
  return {
    input(name) {
      const o = L.inputOverride(file, name, s, k)
      if (o !== null) return o
      const v = (s.sig as unknown as Record<string, unknown>)[name] ?? (s.inp as unknown as Record<string, unknown>)[name]
      if (typeof v === 'number') return big(v)
      if (v && typeof v === 'object' && 'length' in v) return big((v as ArrayLike<number>)[k])
      return undefined
    },
    reg(name) {
      const v = regs?.[name]
      if (typeof v === 'number') return big(v)
      if (v && typeof v === 'object' && 'length' in v) return big((v as ArrayLike<number>)[k])
      return undefined
    },
    param(name) { return name === 'ROW' ? BigInt(k) : undefined },
    sram(inst, port) { return big(L.sram(file, inst, port, s)) },
  }
}
