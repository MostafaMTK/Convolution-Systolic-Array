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

export const LOGIC: LogicDef[] = [
  { block: 'controller', file: 'controller.v', title: 'Controller', instance: () => 'u_ctrl' },
  { block: 'input_side', file: 'input_side.v', title: 'Input side', instance: () => 'u_in' },
  { block: 'pixel_feeder', file: 'pixel_feeder.v', title: 'Pixel feeder', focus: 'row', instance: (k) => `feeder[${k}].u_feeder` },
  { block: 'weight_feeder', file: 'weight_feeder.v', title: 'Weight feeder', instance: () => 'u_wfeed' },
  { block: 'pe_array', file: 'pe.v', title: 'Processing element', focus: 'pe', instance: (k) => `u_array.row[${k >> 3}].col[${k & 7}].u_pe` },
  { block: 'rescale', file: 'rescale.v', title: 'Rescaler', focus: 'col', instance: (k) => `rescaler[${k}].u_rescale` },
  { block: 'output_writer', file: 'output_writer.v', title: 'Output writer', instance: () => 'u_writer' },
  { block: 'output_side', file: 'output_side.v', title: 'Output side', instance: () => 'u_out' },
  { block: 'image_ram', file: 'image_ram.v', title: 'Image RAM', instance: () => 'u_img' },
  { block: 'out_ram', file: 'out_ram.v', title: 'Output RAM', instance: () => 'u_out_ram' },
]
export const logicOf = (block: string) => LOGIC.find((d) => d.block === block)
export const hasLogic = (block: string) => !!logicOf(block)

const big = (x: number | undefined): V => (x === undefined || Number.isNaN(x) ? undefined : BigInt(Math.round(x)) & 0xffffffffn)
const pack = (a: ArrayLike<number>, w: number) => { let v = 0n; for (let i = a.length - 1; i >= 0; i--) v = (v << BigInt(w)) | BigInt(a[i]); return v }

/** The registers of each module, in the simulation's state. */
const REGS: Record<string, (s: Snapshot) => Record<string, unknown>> = {
  'controller.v': (s) => s.st.ctrl, 'input_side.v': (s) => s.st.inp, 'pixel_feeder.v': (s) => s.st.fd,
  'weight_feeder.v': (s) => s.st.wf, 'pe.v': (s) => s.st.pe, 'rescale.v': (s) => s.st.rs,
  'output_writer.v': (s) => s.st.wr, 'output_side.v': (s) => s.st.os,
}

/** Input ports whose value is not the top-level net of the same name. */
function inputOverride(file: string, name: string, s: Snapshot, k: number): V | null {
  const g = s.sig, st = s.st
  switch (file) {
    case 'pixel_feeder.v': {
      const sram = (b: number) => (k < 4 ? st.img[b].dout0 : st.img[b].dout1)
      const m: Record<string, () => number> = {
        cmd_shift: () => g.fd_cmd_shift[k], cmd_row: () => g.fd_cmd_row[k], cmd_col: () => g.fd_cmd_col[k],
        dout_bank0: () => sram(0), dout_bank1: () => sram(1),
      }
      return m[name] ? big(m[name]()) : null
    }
    case 'weight_feeder.v':
      if (name === 'dout_bank0') return big(st.out[0].dout1)
      if (name === 'dout_bank1') return big(st.out[1].dout1)
      return null
    case 'pe.v': {
      const m: Record<string, ArrayLike<number>> = {
        w_in: g.pe_w_in, shift_in: g.pe_shift_in, mac_in: g.pe_mac_in, first_in: g.pe_first_in, last_in: g.pe_last_in,
        x_in: g.pe_x_in, res_in: g.pe_res_in, res_valid_in: g.pe_res_valid_in,
      }
      return m[name] ? big(m[name][k]) : null
    }
    case 'rescale.v':
      if (name === 'valid_in') return big(g.top_res_valid)
      if (name === 'acc') return big(g.top_res[k])
      return null
    case 'output_writer.v':
      if (name === 'row_valid') return big(st.rs.valid_out[0])
      if (name === 'row_pixels') return pack(g.row_pixels, 8)
      return null
    case 'output_side.v': {
      const m: Record<string, () => number> = {
        active: () => g.out_active, weight_rd_en: () => g.wt_rd_en, weight_rd_bank: () => g.wt_rd_bank,
        rd_en: () => g.os_rd_en, dout_bank0: () => st.out[0].dout1, dout_bank1: () => st.out[1].dout1,
      }
      return m[name] ? big(m[name]()) : null
    }
    case 'image_ram.v': {
      const m: Record<string, () => V> = {
        wa_en: () => big(g.ia_en), wa_bank: () => big(g.ia_bank), wa_addr: () => big(g.ia_addr), wa_data: () => big(g.ia_data), wa_mask: () => big(g.ia_mask),
        wb_en: () => big(g.ib_en), wb_bank: () => big(g.ib_bank), wb_addr: () => big(g.ib_addr), wb_data: () => big(g.ib_data), wb_mask: () => big(g.ib_mask),
        rd_en: () => pack(g.px_rd_en, 1), rd_bank: () => pack(g.px_rd_bank, 1), rd_addr: () => pack(g.px_rd_addr, 9),
      }
      return m[name] ? m[name]() : null
    }
    case 'out_ram.v': {
      // port A is shared in conv_accel.v: kernel writes win over result writes
      const k_ = g.k_wr_en
      const m: Record<string, () => number> = {
        wa_en: () => (k_ ? 1 : g.wa_en), wa_bank: () => (k_ ? g.k_wr_bank : g.wa_bank), wa_addr: () => (k_ ? g.k_wr_addr : g.wa_addr),
        wa_data: () => (k_ ? g.k_wr_data : g.wa_data), wa_mask: () => (k_ ? 15 : g.wa_mask),
      }
      return m[name] ? big(m[name]()) : null
    }
  }
  return null
}

/** The leaves of the schematic of `file`, copy k, at snapshot s. */
export function leavesOf(file: string, s: Snapshot, k: number): Leaves {
  const regs = REGS[file]?.(s)
  return {
    input(name) {
      const o = inputOverride(file, name, s, k)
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
    sram(inst, port) {
      const bank = inst.endsWith('1') ? 1 : 0
      const m = file === 'image_ram.v' ? s.st.img[bank] : s.st.out[bank]
      return big(port === 'dout0' ? m.dout0 : m.dout1)
    },
  }
}
