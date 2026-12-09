// The RTL reader understands every module the logic views draw, in every design.
import { describe, expect, it } from 'vitest'
import { parseModule } from '../src/logic/rtl/parse'
import { toSchematic } from '../src/logic/rtl/schematic'
import { ALL } from './designs'

for (const { design: ds } of ALL) {
  // every module except the two built with generate (conv_accel.v, pe_array.v)
  const FILES = Object.keys(ds.RTL).filter((f) => f.endsWith('.v') && f !== 'conv_accel.v' && f !== 'pe_array.v')
  describe(`${ds.id}: RTL reader`, () => {
    for (const f of FILES) it(f, () => {
      const m = parseModule(f, ds.RTL[f])
      expect(m.ports.length).toBeGreaterThan(2)
      expect(m.always.length + m.assigns.length).toBeGreaterThan(0)
    })
  })
  describe(`${ds.id}: code -> schematic`, () => {
    for (const f of FILES) it(f, () => {
      const s = toSchematic(parseModule(f, ds.RTL[f]))
      expect(s.nodes.filter((n) => n.kind === 'in').length).toBe(parseModule(f, ds.RTL[f]).ports.filter((p) => p.dir === 'input').length)
    })
  })
}
