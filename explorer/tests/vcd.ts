// Minimal VCD reader: samples chosen signals just before every rising edge of the clock.
import { readFileSync } from 'node:fs'

export interface Samples {
  names: string[]
  /** values[k][s]: signal s just before rising edge k (binary string, may contain x/z) */
  values: string[][]
}

/**
 * @param path    VCD file
 * @param wanted  full hierarchical names, e.g. "tb_conv_accel.dut.u_ctrl.state"
 * @param clk     the clock signal name
 */
export function sampleVcd(path: string, wanted: string[], clk: string): Samples {
  const text = readFileSync(path, 'utf8')
  const lines = text.split('\n')
  const scope: string[] = []
  const idOf = new Map<string, string>()   // name -> id
  let li = 0
  for (; li < lines.length; li++) {
    const t = lines[li].trim()
    if (t.startsWith('$scope')) scope.push(t.split(/\s+/)[2])
    else if (t.startsWith('$upscope')) scope.pop()
    else if (t.startsWith('$var')) {
      const p = t.split(/\s+/)          // $var wire 10 _ words_ready [9:0] $end
      const name = [...scope, p[4]].join('.')
      if (!idOf.has(name)) idOf.set(name, p[3])
    } else if (t.startsWith('$enddefinitions')) { li++; break }
  }
  const missing = wanted.filter((w) => !idOf.has(w))
  if (missing.length) throw new Error('VCD has no signal: ' + missing.join(', '))
  const clkId = idOf.get(clk)
  if (!clkId) throw new Error('VCD has no clock ' + clk)

  const ids = wanted.map((w) => idOf.get(w)!)
  const slot = new Map<string, number[]>()
  ids.forEach((id, s) => slot.set(id, [...(slot.get(id) ?? []), s]))
  const cur: string[] = wanted.map(() => 'x')
  let clkVal = 'x'
  const values: string[][] = []

  // changes of one timestamp are applied together; a rising edge of clk at time t is
  // sampled with the values from before t
  let pending: [string, string][] = []
  const flush = () => {
    let rise = false
    for (const [id, v] of pending) {
      if (id === clkId) { if (clkVal === '0' && v === '1') rise = true; clkVal = v }
    }
    if (rise) values.push(cur.slice())
    for (const [id, v] of pending) {
      const ss = slot.get(id)
      if (ss) for (const s of ss) cur[s] = v
    }
    pending = []
  }
  for (; li < lines.length; li++) {
    const t = lines[li]
    if (!t) continue
    const ch = t[0]
    if (ch === '#') { flush(); continue }
    if (ch === 'b' || ch === 'B') {
      const sp = t.indexOf(' ')
      pending.push([t.slice(sp + 1).trim(), t.slice(1, sp)])
    } else if (ch === '0' || ch === '1' || ch === 'x' || ch === 'z' || ch === 'X' || ch === 'Z') {
      pending.push([t.slice(1).trim(), ch.toLowerCase()])
    }
    // $dumpvars / $end lines and real values are ignored
  }
  flush()
  return { names: wanted, values }
}

/** VCD value -> bigint, or null if any bit is x/z. */
export function toBig(v: string): bigint | null {
  if (/[xz]/i.test(v)) return null
  return BigInt('0b' + v)
}
