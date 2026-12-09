// =============================================================================
// logic.ts - the weight-stationary design's logic views: which module each block opens,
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
  'image_ram.v': (s) => ({ ...s.st.imgq, p0_dout_bank0: s.st.imgq.p0_dout[0], p0_dout_bank1: s.st.imgq.p0_dout[1],
    p1_dout_bank0: s.st.imgq.p1_dout[0], p1_dout_bank1: s.st.imgq.p1_dout[1] }),
}

/** Input ports whose value is not the top-level net of the same name. */
function inputOverride(file: string, name: string, s: Snapshot, k: number): V | null {
  const g = s.sig, st = s.st
  const pick = (m: Record<string, () => number>) => (m[name] ? big(m[name]()) : null)
  const out1 = (b: number) => st.out[b].dout1
  switch (file) {
    case 'pixel_feeder.v': {
      // feeders 0..3 read through port 0, feeders 4..7 through port 1
      const sram = (b: number) => (k < 4 ? st.imgq.p0_dout[b] : st.imgq.p1_dout[b])
      return pick({
        start_in: () => g.fd_st_in[k], ra_in: () => g.fd_ra_in[k], v0w_in: () => g.fd_v0w_in[k],
        dout_bank0: () => sram(0), dout_bank1: () => sram(1),
      })
    }
    case 'psum_feeder.v': return pick({ dout_bank0: () => out1(0), dout_bank1: () => out1(1) })
    case 'weight_feeder.v': return pick({
      start: () => g.wl_start, ci: () => g.wl_ci, psum_rd_en: () => g.ps_rd_en, psum_rd_bank: () => g.ps_rd_bank,
      dout_bank0: () => out1(0), dout_bank1: () => out1(1),
    })
    case 'pe.v': {
      const m: Record<string, ArrayLike<number>> = {
        x_in: g.pe_x_in, p_in: g.pe_p_in, pv_in: g.pe_pv_in, pf_in: g.pe_pf_in, sw_in: g.pe_sw_in,
        wt_in: g.pe_wt_in, tag_in: g.pe_tag_in, wv_in: g.pe_wv_in,
      }
      return m[name] ? big(m[name][k]) : null
    }
    case 'output_side.v': return pick({ active: () => g.out_active, dout_bank0: () => out1(0), dout_bank1: () => out1(1) })
    case 'image_ram.v': {
      const m: Record<string, () => V> = {
        wa_en: () => big(g.ia_en && g.load_image ? 1 : 0), wa_bank: () => big(g.ia_bank), wa_addr: () => big(g.ia_addr), wa_data: () => big(g.ia_data), wa_mask: () => big(g.ia_mask),
        wb_en: () => big(g.ib_en && g.load_image ? 1 : 0), wb_bank: () => big(g.ib_bank), wb_addr: () => big(g.ib_addr), wb_data: () => big(g.ib_data), wb_mask: () => big(g.ib_mask),
        rd_en: () => pack(g.px_rd_en, 1), rd_bank: () => pack(g.px_rd_bank, 1), rd_addr: () => pack(g.px_rd_addr, 9),
      }
      return m[name] ? m[name]() : null
    }
    case 'out_ram.v': {
      // conv_accel.v: the kernel loads through both write ports, otherwise the writer's channels
      const lk = !!g.load_kernel
      return pick({
        wa_en: () => (lk ? g.ia_en : g.c0_en), wa_bank: () => (lk ? g.ia_bank : 0), wa_addr: () => (lk ? g.ia_addr & 255 : g.c0_addr),
        wa_data: () => (lk ? g.ia_data : g.c0_data), wa_mask: () => (lk ? g.ia_mask : g.c0_mask),
        wb_en: () => (lk ? g.ib_en : g.c1_en), wb_bank: () => (lk ? g.ib_bank : 1), wb_addr: () => (lk ? g.ib_addr & 255 : g.c1_addr),
        wb_data: () => (lk ? g.ib_data : g.c1_data), wb_mask: () => (lk ? g.ib_mask : g.c1_mask),
      })
    }
  }
  return null
}

const b32 = (x: number) => BigInt(x >>> 0)
/** Output ports whose simulation value is not the top-level net of the same name. */
const OUT_EXPECT: Record<string, (name: string, s: Snapshot, k: number) => bigint | undefined> = {
  'image_ram.v': (n, s) => ({ p0_dout_bank0: b32(s.st.imgq.p0_dout[0]), p0_dout_bank1: b32(s.st.imgq.p0_dout[1]), p1_dout_bank0: b32(s.st.imgq.p1_dout[0]), p1_dout_bank1: b32(s.st.imgq.p1_dout[1]) } as Record<string, bigint>)[n],
  'out_ram.v': (n, s) => ({ p1_dout_bank0: b32(s.st.out[0].dout1), p1_dout_bank1: b32(s.st.out[1].dout1) } as Record<string, bigint>)[n],
  'pixel_feeder.v': (n, s, k) => ({ rd_en: b32(s.sig.px_rd_en[k]), rd_bank: b32(s.sig.px_rd_bank[k]), rd_addr: b32(s.sig.px_rd_addr[k]), pixel: b32(s.sig.feeder_px[k]),
    ...(k < 7 ? { start_out: b32(s.sig.fd_st_in[k + 1]) } : {}), ra_q: b32(s.st.fd.ra_q[k]), v0w_q: b32(s.st.fd.v0w_q[k]) } as Record<string, bigint>)[n],
  'psum_feeder.v': (n, s) => ({ rd_en: b32(s.sig.ps_rd_en), rd_bank: b32(s.sig.ps_rd_bank), rd_addr: b32(s.sig.ps_rd_addr),
    p: b32(s.sig.in_p), pv: b32(s.sig.in_pv), pf: b32(s.sig.in_pf), sw: b32(s.sig.in_sw), pv2: b32(s.sig.in2_pv) } as Record<string, bigint>)[n],
  'pe.v': (n, s, k) => { const p = s.st.pe as unknown as Record<string, ArrayLike<number>>; return p[n] ? b32(p[n][k]) : undefined },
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
