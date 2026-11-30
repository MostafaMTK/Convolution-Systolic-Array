// The TypeScript model must match the real RTL (iverilog trace) on EVERY cycle.
// Traces: `npm run traces` (writes traces/<test>.vcd). Missing traces skip the test.
import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { comb, newSig, tick } from '../src/sim/model'
import { newState, type Inputs, type Sig, type State } from '../src/sim/state'
import { sampleVcd } from './vcd'

const TB = 'tb_conv_accel'
const D = `${TB}.dut`
const vec = (vals: ArrayLike<number>, width: number) => {
  let r = 0n
  for (let i = vals.length - 1; i >= 0; i--) r = (r << BigInt(width)) | BigInt(vals[i] >>> 0)
  return r
}

type Get = (st: State, g: Sig) => number | bigint
const checks: [string, Get][] = [
  // top-level ports and wires
  ['ready', (_, g) => g.ready], ['done', (_, g) => g.done], ['in_ready', (_, g) => g.in_ready],
  ['out_valid', (_, g) => g.out_valid], ['out_data', (_, g) => g.out_data],
  ['job_accept', (_, g) => g.job_accept], ['load_kernel', (_, g) => g.load_kernel],
  ['load_image', (_, g) => g.load_image], ['out_active', (_, g) => g.out_active],
  ['n', (_, g) => g.n], ['k', (_, g) => g.k], ['scale', (_, g) => g.scale], ['shift', (_, g) => g.shift],
  ['wout', (_, g) => g.wout], ['kernel_words', (_, g) => g.kernel_words],
  ['image_words', (_, g) => g.image_words], ['total_words', (_, g) => g.total_words],
  ['last_word_bytes', (_, g) => g.last_word_bytes],
  ['kernel_done', (_, g) => g.kernel_done], ['image_done', (_, g) => g.image_done],
  ['words_sent', (_, g) => g.words_sent], ['all_sent', (_, g) => g.all_sent],
  ['cmd_shift', (_, g) => g.cmd_shift], ['cmd_mac', (_, g) => g.cmd_mac],
  ['cmd_first', (_, g) => g.cmd_first], ['cmd_last', (_, g) => g.cmd_last],
  ['cmd_wi', (_, g) => g.cmd_wi], ['cmd_row', (_, g) => g.cmd_row], ['cmd_col', (_, g) => g.cmd_col],
  ['tile_r0', (_, g) => g.tile_r0], ['tile_c0', (_, g) => g.tile_c0],
  ['tile_last_in_band', (_, g) => g.tile_last_in_band], ['tile_last_band', (_, g) => g.tile_last_band],
  ['k_wr_en', (_, g) => g.k_wr_en], ['k_wr_bank', (_, g) => g.k_wr_bank],
  ['k_wr_addr', (_, g) => g.k_wr_addr], ['k_wr_data', (_, g) => g.k_wr_data],
  ['ia_en', (_, g) => g.ia_en], ['ia_bank', (_, g) => g.ia_bank], ['ia_addr', (_, g) => g.ia_addr],
  ['ia_data', (_, g) => g.ia_data], ['ia_mask', (_, g) => g.ia_mask],
  ['ib_en', (_, g) => g.ib_en], ['ib_bank', (_, g) => g.ib_bank], ['ib_addr', (_, g) => g.ib_addr],
  ['ib_data', (_, g) => g.ib_data], ['ib_mask', (_, g) => g.ib_mask],
  ['px_rd_en', (_, g) => vec(g.px_rd_en, 1)], ['px_rd_bank', (_, g) => vec(g.px_rd_bank, 1)],
  ['px_rd_addr', (_, g) => vec(g.px_rd_addr, 9)], ['feeder_px', (_, g) => vec(g.feeder_px, 8)],
  ['wt_rd_en', (_, g) => g.wt_rd_en], ['wt_rd_bank', (_, g) => g.wt_rd_bank], ['wt_rd_addr', (_, g) => g.wt_rd_addr],
  ['tok_w', (_, g) => g.tok_w], ['tok_shift', (_, g) => g.tok_shift], ['tok_mac', (_, g) => g.tok_mac],
  ['tok_first', (_, g) => g.tok_first], ['tok_last', (_, g) => g.tok_last],
  ['top_res', (_, g) => vec(g.top_res, 24)], ['top_res_valid', (_, g) => g.top_res_valid],
  ['row_valid_col', (st) => vec(st.rs.valid_out, 1)], ['row_pixels', (_, g) => vec(g.row_pixels, 8)],
  ['wa_en', (_, g) => g.wa_en], ['wa_bank', (_, g) => g.wa_bank], ['wa_addr', (_, g) => g.wa_addr],
  ['wa_data', (_, g) => g.wa_data], ['wa_mask', (_, g) => g.wa_mask],
  ['wb_en', (_, g) => g.wb_en], ['wb_bank', (_, g) => g.wb_bank], ['wb_addr', (_, g) => g.wb_addr],
  ['wb_data', (_, g) => g.wb_data], ['wb_mask', (_, g) => g.wb_mask],
  ['words_ready', (_, g) => g.words_ready],
  ['os_rd_en', (_, g) => g.os_rd_en], ['os_rd_bank', (_, g) => g.os_rd_bank], ['os_rd_addr', (_, g) => g.os_rd_addr],
  // SRAM read data (X when no read: those cycles are skipped bit by bit)
  ['img_p0_bank0', (st) => st.img[0].dout0], ['img_p0_bank1', (st) => st.img[1].dout0],
  ['img_p1_bank0', (st) => st.img[0].dout1], ['img_p1_bank1', (st) => st.img[1].dout1],
  ['out_p1_bank0', (st) => st.out[0].dout1], ['out_p1_bank1', (st) => st.out[1].dout1],
  // controller internals
  ['u_ctrl.state', (st) => st.ctrl.state], ['u_ctrl.phase', (st) => st.ctrl.phase],
  ['u_ctrl.seq_done', (st) => st.ctrl.seq_done], ['u_ctrl.issue', (_, g) => g.issue],
  ['u_ctrl.r0', (st) => st.ctrl.r0], ['u_ctrl.c0', (st) => st.ctrl.c0],
  ['u_ctrl.u', (st) => st.ctrl.u], ['u_ctrl.idx', (st) => st.ctrl.idx], ['u_ctrl.wi', (st) => st.ctrl.wi],
  // input side, writer, output side internals
  ['u_in.hold', (st) => st.inp.hold], ['u_in.row', (st) => st.inp.row], ['u_in.col', (st) => st.inp.col],
  ['u_writer.row_idx', (st) => st.wr.row_idx], ['u_os.next_word', () => 0n],
]
// every PE register
for (let i = 0; i < 8; i++)
  for (let j = 0; j < 8; j++) {
    const n = 8 * i + j
    const p = `u_array.row[${i}].col[${j}].u_pe`
    checks.push(
      [`${p}.acc`, (st) => st.pe.acc[n]], [`${p}.x_q`, (st) => st.pe.x_q[n]], [`${p}.w_q`, (st) => st.pe.w_q[n]],
      [`${p}.res_q`, (st) => st.pe.res_q[n]], [`${p}.res_valid_q`, (st) => st.pe.res_valid_q[n]],
      [`${p}.mac_q`, (st) => st.pe.mac_q[n]], [`${p}.shift_q`, (st) => st.pe.shift_q[n]],
    )
  }
for (let f = 0; f < 8; f++)
  checks.push([`feeder[${f}].u_feeder.word_q`, (st) => st.fd.word_q[f]])
for (let j = 0; j < 8; j++)
  checks.push([`rescaler[${j}].u_rescale.product`, (st) => st.rs.product[j]])

const usable = checks.filter(([n]) => n !== 'u_os.next_word')

/** Compares a VCD binary string with a model value on the known (0/1) bits only. */
function same(v: string, model: number | bigint): boolean {
  let m = BigInt(model)
  for (let i = v.length - 1; i >= 0; i--, m >>= 1n) {
    const ch = v[i]
    if (ch === 'x' || ch === 'z') continue
    if (BigInt(ch) !== (m & 1n)) return false
  }
  // VCD drops leading zeros: the model must have no extra 1 bits above them (unless the
  // leading VCD bit is x, which extends as x)
  return v[0] === 'x' || v[0] === 'z' || m === 0n
}

function readExp(path: string): number[][] {
  const jobs: number[][] = []
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    if (line.startsWith('job')) jobs.push([])
    else if (line.trim()) jobs[jobs.length - 1].push(parseInt(line, 16) >>> 0)
  }
  return jobs
}

const inputNames = ['rst_n', 'cfg_image_size', 'cfg_kernel_size', 'cfg_scale', 'cfg_shift',
  'start', 'in_data', 'in_valid', 'out_ready'] as const

for (const test of ['p1', 'p2', 'p3', 'p4', 'p5', 'p6']) {
  const vcd = new URL(`../traces/${test}.vcd`, import.meta.url).pathname
  describe.skipIf(!existsSync(vcd))(`model vs RTL trace ${test}`, () => {
    it('matches every checked signal on every cycle, and the expected outputs', () => {
      const names = [...inputNames.map((n) => `${TB}.${n}`), ...usable.map(([n]) => `${D}.${n}`)]
      const { values } = sampleVcd(vcd, names, `${TB}.clk`)
      const st = newState()
      const g = newSig()
      const got: number[] = []
      let mismatches = 0
      const report: string[] = []
      for (let k = 0; k < values.length; k++) {
        const row = values[k]
        const num = (s: string) => (/[xz]/.test(s) ? 0 : parseInt(s, 2) >>> 0)
        const inp = Object.fromEntries(inputNames.map((n, i) => [n, num(row[i])])) as unknown as Inputs
        comb(st, inp, g)
        for (let s = 0; s < usable.length; s++) {
          const v = row[inputNames.length + s]
          if (!same(v, usable[s][1](st, g))) {
            mismatches++
            if (report.length < 15)
              report.push(`cycle ${k}: ${usable[s][0]} rtl=${v} model=${usable[s][1](st, g).toString(2)}`)
          }
        }
        if (g.out_valid && inp.out_ready) got.push(g.out_data)
        tick(st, inp, g)
      }
      expect(report, report.join('\n')).toEqual([])
      expect(mismatches).toBe(0)
      const exp = readExp(vcd.replace('.vcd', '.exp')).flat()
      expect(got).toEqual(exp)
    })
  })
}
