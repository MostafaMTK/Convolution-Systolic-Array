// =============================================================================
// logic.ts - the pipeline design's logic views (base's, adapted): which module each block opens, and where the
// live values of each schematic's leaves come from in this design's model
// =============================================================================
import type { Snapshot } from '../../sim/engine'
import { big, pack, type LogicDef, type LogicDesign } from '../../logic/bind'
import { FUNCTIONS } from './functions'
import type { V } from '../../logic/rtl/evaluate'

const LOGIC: LogicDef[] = [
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


/** The registers of each module, in the simulation's state. */
const REGS: Record<string, (s: Snapshot) => Record<string, unknown>> = {
  'controller.v': (s) => ({ ...s.st.ctrl, c_n: s.st.ctrl.n, c_k: s.st.ctrl.k, c_scale: s.st.ctrl.scale, c_shift: s.st.ctrl.shift }), 'input_side.v': (s) => s.st.inp, 'pixel_feeder.v': (s) => s.st.fd,
  'weight_feeder.v': (s) => s.st.wf, 'pe.v': (s) => s.st.pe, 'rescale.v': (s) => s.st.rs,
  'output_writer.v': (s) => s.st.wr, 'output_side.v': (s) => s.st.os,
}

/** Input ports whose value is not the top-level net of the same name. */
function inputOverride(file: string, name: string, s: Snapshot, k: number): V | null {
  const g = s.sig, st = s.st
  switch (file) {
    case 'input_side.v': {
      const m: Record<string, () => number> = {
        kernel_words: () => g.l_kernel_words, image_words: () => g.l_image_words, slot: () => g.l_slot,
        img_bank0_busy: () => g.img_busy & 1, img_bank1_busy: () => (g.img_busy >> 1) & 1,
      }
      return m[name] ? big(m[name]()) : null
    }
    case 'pixel_feeder.v': {
      const sram = (b: number) => (k < 4 ? st.img[b].dout0 : st.img[b].dout1)
      const m: Record<string, () => number> = {
        cmd_shift: () => g.fd_cmd_shift[k], cmd_row: () => g.fd_cmd_row[k], cmd_col: () => g.fd_cmd_col[k],
        dout_bank0: () => sram(0), dout_bank1: () => sram(1),
      }
      return m[name] ? big(m[name]()) : null
    }
    case 'weight_feeder.v':
      if (name === 'slot') return big(g.c_slot)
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
      if (name === 'wout') return big(g.tile_wout)
      if (name === 'total_words') return big(g.tile_total)
      if (name === 'base') return big(g.tile_base)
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
      // the kernel has its own write port (kc_*) in this design
      const m: Record<string, () => number> = { kc_en: () => g.k_wr_en, kc_bank: () => g.k_wr_bank, kc_addr: () => g.k_wr_addr, kc_data: () => g.k_wr_data }
      return m[name] ? big(m[name]()) : null
    }
  }
  return null
}


const b32 = (x: number) => BigInt(x >>> 0)
/** Output ports whose simulation value is not the top-level net of the same name. */
const OUT_EXPECT: Record<string, (name: string, s: Snapshot, k: number) => bigint | undefined> = {
  'image_ram.v': (n, s) => ({ p0_dout_bank0: b32(s.st.img[0].dout0), p0_dout_bank1: b32(s.st.img[1].dout0), p1_dout_bank0: b32(s.st.img[0].dout1), p1_dout_bank1: b32(s.st.img[1].dout1) } as Record<string, bigint>)[n],
  'out_ram.v': (n, s) => ({ p1_dout_bank0: b32(s.st.out[0].dout1), p1_dout_bank1: b32(s.st.out[1].dout1) } as Record<string, bigint>)[n],
  'pixel_feeder.v': (n, s, k) => ({ rd_en: b32(s.sig.px_rd_en[k]), rd_bank: b32(s.sig.px_rd_bank[k]), rd_addr: b32(s.sig.px_rd_addr[k]), pixel: b32(s.sig.feeder_px[k]),
    next_shift: b32(s.st.fd.next_shift[k]), next_row: b32(s.st.fd.next_row[k]), next_col: b32(s.st.fd.next_col[k]) } as Record<string, bigint>)[n],
  'weight_feeder.v': (n, s) => ({ rd_en: b32(s.sig.wt_rd_en), rd_bank: b32(s.sig.wt_rd_bank), rd_addr: b32(s.sig.wt_rd_addr) } as Record<string, bigint>)[n],
  'pe.v': (n, s, k) => { const p = s.st.pe as unknown as Record<string, ArrayLike<number>>; return p[n] ? b32(p[n][k]) : undefined },
  'rescale.v': (n, s, k) => (n === 'valid_out' ? b32(s.st.rs.valid_out[k]) : n === 'pixel' ? b32(s.st.rs.pixel[k]) : undefined),
  'output_side.v': (n, s) => ({ rd_en: b32(s.sig.os_rd_en), rd_bank: b32(s.sig.os_rd_bank), rd_addr: b32(s.sig.os_rd_addr) } as Record<string, bigint>)[n],
}

export const LOGIC_DESIGN: LogicDesign = {
  LOGIC, REGS, inputOverride, FUNCTIONS,
  outExpect: (file, name, s, k) => OUT_EXPECT[file]?.(name, s, k),
  sram: (file, inst, port, s) => {
    const bank = inst.endsWith('1') ? 1 : 0
    const m = file === 'image_ram.v' ? s.st.img[bank] : s.st.out[bank]
    return port === 'dout0' ? m.dout0 : m.dout1
  },
}
