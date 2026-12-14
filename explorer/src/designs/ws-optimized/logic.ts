// =============================================================================
// logic.ts - the ws-optimized design's logic views: which module each block opens,
// and where the live values of each schematic's leaves come from in this design's model
// =============================================================================
// The output writer has no logic view: it instantiates out_packer four times in a
// generate loop, which the RTL reader does not draw.
import type { Snapshot } from '../../sim/engine'
import { big, pack, type LogicDef, type LogicDesign } from '../../logic/bind'
import { FUNCTIONS } from './functions'
import type { V } from '../../logic/rtl/evaluate'

const LOGIC: LogicDef[] = [
  { block: 'controller', file: 'controller.v', title: 'Controller', instance: () => 'u_ctrl' },
  { block: 'input_side', file: 'input_side.v', title: 'Input side', instance: () => 'u_in' },
  { block: 'pixel_feeder', file: 'pixel_feeder.v', title: 'Pixel feeder', focus: 'row', instance: (k) => `feeder[${k}].u_feeder` },
  { block: 'psum_feeder', file: 'psum_feeder.v', title: 'Psum feeder', instance: () => 'u_pfeed' },
  { block: 'weight_feeder', file: 'weight_feeder.v', title: 'Weight feeder', instance: () => 'u_wfeed' },
  { block: 'pe_array', file: 'pe.v', title: 'Processing element', focus: 'pe', instance: (k) => `u_array.row[${k >> 3}].pos[${k & 7}].u_pe` },
  { block: 'output_side', file: 'output_side.v', title: 'Output side', instance: () => 'u_out' },
  { block: 'image_ram', file: 'image_ram.v', title: 'Image RAM', instance: () => 'u_img' },
  { block: 'out_ram', file: 'out_ram.v', title: 'Output RAM', instance: () => 'u_out_ram' },
]

/** The registers of each module, in the simulation's state. */
const REGS: Record<string, (s: Snapshot) => Record<string, unknown>> = {
  'controller.v': (s) => s.st.ctrl, 'input_side.v': (s) => s.st.inp, 'pixel_feeder.v': (s) => s.st.fd,
  'psum_feeder.v': (s) => s.st.pf, 'weight_feeder.v': (s) => s.st.wf, 'pe.v': (s) => s.st.pe,
  'output_side.v': (s) => s.st.os,
  'image_ram.v': (s) => ({ ...s.st.imgq, p1_dout_bank0: s.st.imgq.p1_dout[0], p1_dout_bank1: s.st.imgq.p1_dout[1] }),
}

/** Input ports whose value is not the top-level net of the same name. */
function inputOverride(file: string, name: string, s: Snapshot, k: number): V | null {
  const g = s.sig
  const pick = (m: Record<string, () => number>) => (m[name] ? big(m[name]()) : null)
  switch (file) {
    case 'pixel_feeder.v': return pick({
      head: () => g.fd_head[k], start_in: () => g.fd_st_in[k], ra_in: () => g.fd_ra_in[k], v0w_in: () => g.fd_v0w_in[k],
      chain_in: () => g.ch_word[k], dout_bank0: () => g.img_p1_bank0, dout_bank1: () => g.img_p1_bank1,
    })
    case 'psum_feeder.v': return pick({ dout: () => g.out_p1_dout })
    case 'weight_feeder.v': return pick({
      start: () => g.wl_start, ci: () => g.wl_ci, wr_busy: () => g.pend_busy, wr_busy_bank: () => g.pend_busy_bank, dout: () => g.wt_dout,
    })
    case 'pe.v': {
      const m: Record<string, ArrayLike<number>> = { x_in: g.pe_x_in, p_in: g.pe_p_in, sw_in: g.pe_sw_in, wt_in: g.pe_wt_in, wv_in: g.pe_wv_in }
      return m[name] ? big(m[name][k]) : null
    }
    case 'output_side.v': return pick({ active: () => g.out_active, dout: () => g.out_p1_dout })
    case 'image_ram.v': {
      const m: Record<string, () => V> = {
        wa_en: () => big(g.ia_en), wa_bank: () => big(g.ia_bank), wa_addr: () => big(g.ia_addr), wa_data: () => big(g.ia_data), wa_mask: () => big(g.ia_mask),
        wb_en: () => big(g.ib_en), wb_bank: () => big(g.ib_bank), wb_addr: () => big(g.ib_addr), wb_data: () => big(g.ib_data), wb_mask: () => big(g.ib_mask),
        rd_en: () => pack(g.px_rd_en, 1), rd_bank: () => pack(g.px_rd_bank, 1), rd_addr: () => pack(g.px_rd_addr, 8),
      }
      return m[name] ? m[name]() : null
    }
    case 'out_ram.v': return pick({ w_en: () => g.c_en, w_addr: () => g.c_addr, w_data: () => g.c_data, w_mask: () => g.c_mask })
  }
  return null
}

const b32 = (x: number) => BigInt(x >>> 0)
const slotOf = (r: number) => (r >= 56 ? r - 56 : r >= 28 ? r - 28 : r) & 31
/** Output ports whose simulation value is not the top-level net of the same name. */
const OUT_EXPECT: Record<string, (name: string, s: Snapshot, k: number) => bigint | undefined> = {
  'image_ram.v': (n, s) => ({ p1_dout_bank0: b32(s.st.imgq.p1_dout[0]), p1_dout_bank1: b32(s.st.imgq.p1_dout[1]), wt_dout: b32(s.st.imgq.wt_dout) } as Record<string, bigint>)[n],
  'out_ram.v': (n, s) => ({ p1_dout: b32(s.st.out.dout1) } as Record<string, bigint>)[n],
  'pixel_feeder.v': (n, s, k) => {
    const g = s.sig, fd = s.st.fd
    const ra = g.fd_row_a[k]
    return ({
      rdb_en: b32(g.px_rd_en[k]), rdb_bank: b32(g.px_rd_bank[k]), rdb_addr: b32(g.px_rd_addr[k]),
      rda_en: b32(k === 0 ? g.px_rd_en[8] : k === 4 ? g.px_rd_en[9] : 0), rda_bank: b32(ra & 1),
      rda_addr: b32((((slotOf(ra) >> 1) & 15) << 4) | (g.fd_word[k] & 15)),
      pixel: b32(g.feeder_px[k]), start_out: b32((fd.dly[k] >> 7) & 1), ra_q: b32(fd.ra_q[k]), v0w_q: b32(fd.v0w_q[k]), cur_b: b32(fd.cur_b[k]),
    } as Record<string, bigint>)[n]
  },
  'psum_feeder.v': (n, s) => ({ rd_en: b32(s.sig.ps_rd_en), rd_addr: b32(s.sig.ps_rd_addr), p: b32(s.sig.in_p), sw: b32(s.sig.in_sw) } as Record<string, bigint>)[n],
  'weight_feeder.v': (n, s) => ({ busy: b32(s.sig.wl_busy), rd_en: b32(s.sig.wt_rd_en), rd_bank: b32(s.sig.wt_rd_bank), rd_addr: b32(s.sig.wt_rd_addr) } as Record<string, bigint>)[n],
  'pe.v': (n, s, k) => { const p = s.st.pe as unknown as Record<string, ArrayLike<number>>; return p[n] ? b32(p[n][k]) : undefined },
  'output_side.v': (n, s) => ({ rd_en: b32(s.sig.os_rd_en), rd_addr: b32(s.sig.os_rd_addr) } as Record<string, bigint>)[n],
}

export const LOGIC_DESIGN: LogicDesign = {
  LOGIC, REGS, inputOverride, FUNCTIONS,
  outExpect: (file, name, s, k) => OUT_EXPECT[file]?.(name, s, k),
  sram: (file, inst, port, s) => {
    const m = file === 'image_ram.v' ? s.st.img[inst.endsWith('1') ? 1 : 0] : s.st.out
    return port === 'dout0' ? m.dout0 : m.dout1
  },
}
