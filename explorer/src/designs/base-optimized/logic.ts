// =============================================================================
// logic.ts - the base-optimized design's logic views (base's, adapted): which module each block opens, and where the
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
  { block: 'bottom_feeder', file: 'bottom_feeder.v', title: 'Bottom feeder', instance: () => 'u_bottom' },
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
  'controller.v': (s) => s.st.ctrl, 'input_side.v': (s) => s.st.inp, 'pixel_feeder.v': (s) => s.st.fd,
  'bottom_feeder.v': (s) => s.st.bt, 'image_ram.v': (s) => ({ wt_bank_q: s.st.wt_bank_q, wt_port_q: s.st.wt_port_q }),
  'weight_feeder.v': (s) => s.st.wf, 'pe.v': (s) => ({ ...s.st.pe, acc_q: s.st.pe.acc }), 'rescale.v': (s) => s.st.rs,
  'output_writer.v': (s) => s.st.wr, 'output_side.v': (s) => s.st.os,
}

/** Input ports whose value is not the top-level net of the same name. */
function inputOverride(file: string, name: string, s: Snapshot, k: number): V | null {
  const g = s.sig, st = s.st
  const pick = (m: Record<string, () => number>) => (m[name] ? big(m[name]()) : null)
  switch (file) {
    case 'input_side.v': return pick({ p0_busy: () => g.img_p0_busy })
    case 'pixel_feeder.v': {
      // feeders 0..3 read through port 0, feeders 4..7 through port 1
      const sram = (b: number) => (k < 4 ? st.img[b].dout0 : st.img[b].dout1)
      return pick({
        cmd_shift: () => g.fd_cmd_shift[k], cmd_bot: () => g.fd_cmd_bot[k], cmd_cap: () => g.fd_cmd_cap[k],
        cmd_slot: () => g.fd_cmd_slot[k], cmd_col: () => g.fd_cmd_col[k],
        dout_bank0: () => sram(0), dout_bank1: () => sram(1),
      })
    }
    case 'bottom_feeder.v': return pick({
      small_k: () => g.small_k, cmd_bot: () => st.fd.next_bot[7], cmd_cap: () => st.fd.next_cap[7],
      cmd_slot: () => st.fd.next_slot[7], cmd_col: () => st.fd.next_col[7],
      p0_dout_bank0: () => st.img[0].dout0, p0_dout_bank1: () => st.img[1].dout0,
      p1_dout_bank0: () => st.img[0].dout1, p1_dout_bank1: () => st.img[1].dout1,
    })
    case 'weight_feeder.v': return pick({ active: () => g.out_active })
    case 'pe.v': {
      const m: Record<string, ArrayLike<number>> = {
        w_in: g.pe_w_in, shift_in: g.pe_shift_in, mac_in: g.pe_mac_in, first_in: g.pe_first_in, load_in: g.pe_load_in,
        cap_in: g.pe_cap_in, drain_in: g.pe_drain_in, x_in: g.pe_x_in, x_dn: g.pe_x_dn, acc_dn: g.pe_acc_dn,
      }
      return m[name] ? big(m[name][k]) : null
    }
    case 'rescale.v': return pick({ valid_in: () => g.top_res_valid, acc: () => g.top_res[k] })
    case 'output_writer.v': {
      if (name === 'row_valid') return big(st.rs.valid_out[0])
      if (name === 'row_pixels') return pack(g.row_pixels, 8)
      return null
    }
    case 'output_side.v': return pick({ active: () => g.out_active, dout: () => st.out.dout1 })
    case 'image_ram.v': {
      const m: Record<string, () => V> = {
        kw_en: () => big(g.k_wr_en), kw_word: () => big(g.k_wr_word), kw_data: () => big(g.k_wr_data),
        wa_en: () => big(g.ia_en), wa_bank: () => big(g.ia_bank), wa_addr: () => big(g.ia_addr), wa_data: () => big(g.ia_data), wa_mask: () => big(g.ia_mask),
        wb_en: () => big(g.ib_en), wb_bank: () => big(g.ib_bank), wb_addr: () => big(g.ib_addr), wb_data: () => big(g.ib_data), wb_mask: () => big(g.ib_mask),
        rd_en: () => pack(g.px_rd_en, 1), rd_bank: () => pack(g.px_rd_bank, 1), rd_addr: () => pack(g.px_rd_addr, 8),
      }
      return m[name] ? m[name]() : null
    }
    case 'out_ram.v': return pick({ rd_en: () => g.os_rd_en, rd_addr: () => g.os_rd_addr })
  }
  return null
}

const b32 = (x: number) => BigInt(x >>> 0)
/** Output ports whose simulation value is not the top-level net of the same name. */
const OUT_EXPECT: Record<string, (name: string, s: Snapshot, k: number) => bigint | undefined> = {
  'image_ram.v': (n, s) => ({ p0_dout_bank0: b32(s.st.img[0].dout0), p0_dout_bank1: b32(s.st.img[1].dout0), p1_dout_bank0: b32(s.st.img[0].dout1), p1_dout_bank1: b32(s.st.img[1].dout1), p0_busy: b32(s.sig.img_p0_busy) } as Record<string, bigint>)[n],
  'out_ram.v': (n, s) => (n === 'dout' ? b32(s.st.out.dout1) : undefined),
  'pixel_feeder.v': (n, s, k) => ({ rd_en: b32(s.sig.px_rd_en[k]), rd_bank: b32(s.sig.px_rd_bank[k]), rd_addr: b32(s.sig.px_rd_addr[k]), pixel: b32(s.sig.feeder_px[k]),
    next_shift: b32(s.st.fd.next_shift[k]), next_bot: b32(s.st.fd.next_bot[k]), next_cap: b32(s.st.fd.next_cap[k]),
    next_slot: b32(s.st.fd.next_slot[k]), next_col: b32(s.st.fd.next_col[k]) } as Record<string, bigint>)[n],
  'bottom_feeder.v': (n, s) => ({ rd0_en: b32(s.sig.bt_rd0_en), rd1_en: b32(s.sig.bt_rd1_en), rd_bank: b32(s.sig.bt_rd_bank),
    rd0_addr: b32(s.sig.bt_rd0_addr), rd1_addr: b32(s.sig.bt_rd1_addr), pixels: pack(s.sig.bottom_px, 8) } as Record<string, bigint>)[n],
  'pe.v': (n, s, k) => { const p = s.st.pe as unknown as Record<string, ArrayLike<number>>; return p[n] ? b32(p[n][k]) : undefined },
  'rescale.v': (n, s, k) => (n === 'valid_out' ? b32(s.st.rs.valid_out[k]) : n === 'pixel' ? b32(s.st.rs.pixel[k]) : undefined),
  'output_side.v': (n, s) => ({ rd_en: b32(s.sig.os_rd_en), rd_addr: b32(s.sig.os_rd_addr) } as Record<string, bigint>)[n],
}

export const LOGIC_DESIGN: LogicDesign = {
  LOGIC, REGS, inputOverride, FUNCTIONS,
  outExpect: (file, name, s, k) => OUT_EXPECT[file]?.(name, s, k),
  sram: (file, inst, port, s) => {
    const bank = inst.endsWith('1') ? 1 : 0
    const m = file === 'image_ram.v' ? s.st.img[bank] : s.st.out
    return port === 'dout0' ? m.dout0 : m.dout1
  },
}
