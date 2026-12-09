// Every signal that conv_accel.v connects to a block must be drawn as a wire at that block.
import { describe, expect, it } from 'vitest'
import { RTL } from '../src/data/repo'
import { LINKS } from '../src/graph/overview'

const INSTANCE: Record<string, string> = {
  u_ctrl: 'controller', u_in: 'input_side', u_feeder: 'pixel_feeder', u_img: 'image_ram', u_wfeed: 'weight_feeder',
  u_array: 'pe_array', u_rescale: 'rescale', u_writer: 'output_writer', u_out_ram: 'out_ram', u_out: 'output_side',
}
/** Not drawn on purpose: the clock and reset reach every block; chain_* runs inside the feeder row; f and c are loop indices. */
const GLOBAL = /^(clk|rst_n|chain_\w+|f|c)$/
/** Outputs nothing reads: the controller's k (kernel size) is computed but unused outside it. */
const UNUSED: Record<string, string[]> = { controller: ['k'] }

/** The nets each instance in conv_accel.v connects, by block id. */
function connections(): Record<string, Set<string>> {
  const src = RTL['conv_accel.v'].replace(/\/\/.*$/gm, '')
  const out: Record<string, Set<string>> = {}
  const re = /^\s*\w+\s+(?:#\(.*?\)\s*)?(u_\w+)\s*\(([\s\S]*?)\);/gm
  for (const m of src.matchAll(re)) {
    const block = INSTANCE[m[1]]
    if (!block) continue
    const nets = out[block] ?? (out[block] = new Set())
    // identifiers that are not port names (.x), not constants (4'b1111) and not globals
    for (const id of m[2].matchAll(/(?<![.\w'])([A-Za-z_]\w*)/g)) if (!GLOBAL.test(id[1])) nets.add(id[1])
  }
  return out
}

describe('the block diagram draws every connection in conv_accel.v', () => {
  const conns = connections()
  it('finds all ten instances', () => expect(Object.keys(conns).sort()).toEqual(Object.values(INSTANCE).sort()))
  for (const [block, nets] of Object.entries(conns)) {
    it(block, () => {
      const drawn = new Set(LINKS.filter((l) => l.from[0] === block || l.to[0] === block).flatMap((l) => l.wires.map((w) => w.name)))
      const missing = [...nets].filter((n) => !drawn.has(n) && !(UNUSED[block] ?? []).includes(n))
      expect(missing, `${block} connects these in conv_accel.v but no wire is drawn`).toEqual([])
    })
  }
})
