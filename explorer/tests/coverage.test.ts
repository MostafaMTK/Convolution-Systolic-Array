// Every signal that conv_accel.v connects to a block must be drawn as a wire at that block.
import { describe, expect, it } from 'vitest'
import { ALL } from './designs'

/** Not drawn on purpose: the clock and reset reach every block; chain_* runs inside the feeder row; f and c are loop indices. */
const GLOBAL = /^(clk|rst_n|chain_\w+|f|c)$/
/** Outputs nothing reads, per design and block. */
const UNUSED: Record<string, Record<string, string[]>> = { base: { controller: ['k'] } }

for (const { design: ds } of ALL) {
  // instance name -> block id, from the design's own INSTANCE_START lines
  const INSTANCE: Record<string, string> = {}
  for (const [block, start] of Object.entries(ds.INSTANCE_START)) {
    const m = start.match(/(u_\w+)\s*\($/)
    if (m) INSTANCE[m[1]] = block
  }
  /** The nets each instance in conv_accel.v connects, by block id. */
  const connections = (): Record<string, Set<string>> => {
    const src = ds.RTL['conv_accel.v'].replace(/\/\/.*$/gm, '')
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
  describe(`${ds.id}: the block diagram draws every connection in conv_accel.v`, () => {
    const conns = connections()
    it('finds every instance', () => expect(Object.keys(conns).sort()).toEqual([...new Set(Object.values(INSTANCE))].sort()))
    for (const [block, nets] of Object.entries(conns)) {
      it(block, () => {
        const drawn = new Set(ds.LINKS.filter((l) => l.from[0] === block || l.to[0] === block).flatMap((l) => l.wires.map((w) => w.name)))
        const missing = [...nets].filter((n) => !drawn.has(n) && !(UNUSED[ds.id]?.[block] ?? []).includes(n))
        expect(missing, `${block} connects these in conv_accel.v but no wire is drawn`).toEqual([])
      })
    }
  })
}
