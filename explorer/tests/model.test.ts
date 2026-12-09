// Every design's TypeScript model must match its real RTL (iverilog trace) on EVERY cycle.
// Traces: `npm run traces -- <design>` (writes traces/<design>/<test>.vcd). Missing traces skip
// the test.
import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { Inputs } from '../src/designs/types'
import { ALL } from './designs'
import { sampleVcd } from './vcd'

const TB = 'tb_conv_accel'
const DUT = `${TB}.dut`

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

for (const { design: ds, checks } of ALL)
  for (const test of ['p1', 'p2', 'p3', 'p4', 'p5', 'p6']) {
    const vcd = new URL(`../traces/${ds.id}/${test}.vcd`, import.meta.url).pathname
    describe.skipIf(!existsSync(vcd))(`${ds.id}: model vs RTL trace ${test}`, () => {
      it('matches every checked signal on every cycle, and the expected outputs', () => {
        expect(checks.length).toBeGreaterThan(20)
        const names = [...inputNames.map((n) => `${TB}.${n}`), ...checks.map(([n]) => `${DUT}.${n}`)]
        const { values } = sampleVcd(vcd, names, `${TB}.clk`)
        const st = ds.newState()
        const g = ds.newSig()
        const got: number[] = []
        let mismatches = 0
        const report: string[] = []
        for (let k = 0; k < values.length; k++) {
          const row = values[k]
          const num = (s: string) => (/[xz]/.test(s) ? 0 : parseInt(s, 2) >>> 0)
          const inp = Object.fromEntries(inputNames.map((n, i) => [n, num(row[i])])) as unknown as Inputs
          ds.comb(st, inp, g)
          for (let s = 0; s < checks.length; s++) {
            const v = row[inputNames.length + s]
            if (!same(v, checks[s][1](st, g))) {
              mismatches++
              if (report.length < 15)
                report.push(`cycle ${k}: ${checks[s][0]} rtl=${v} model=${checks[s][1](st, g).toString(2)}`)
            }
          }
          if (g.out_valid && inp.out_ready) got.push(g.out_data)
          ds.tick(st, inp, g)
        }
        expect(report, report.join('\n')).toEqual([])
        expect(mismatches).toBe(0)
        const exp = readExp(vcd.replace('.vcd', '.exp')).flat()
        expect(got).toEqual(exp)
      })
    })
  }
