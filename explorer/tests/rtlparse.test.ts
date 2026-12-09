// The RTL reader understands every module the logic views draw, in every design.
import { describe, expect, it } from 'vitest'
import { parseModule } from '../src/logic/rtl/parse'
import { toSchematic } from '../src/logic/rtl/schematic'
import { ALL } from './designs'

for (const { design: ds } of ALL) {
  // the modules the design's logic views draw (without logic views: all but the generate-built tops)
  const FILES = ds.LOGIC ? ds.LOGIC.LOGIC.map((d) => d.file)
    : Object.keys(ds.RTL).filter((f) => f.endsWith('.v') && f !== 'conv_accel.v' && f !== 'pe_array.v')
  describe(`${ds.id}: RTL reader`, () => {
    for (const f of FILES) it(f, () => {
      const m = parseModule(f, ds.RTL[f])
      expect(m.ports.length).toBeGreaterThan(2)
      expect(m.always.length + m.assigns.length + m.instances.length).toBeGreaterThan(0)
    })
  })
  describe(`${ds.id}: code -> schematic`, () => {
    for (const f of FILES) it(f, () => {
      const s = toSchematic(parseModule(f, ds.RTL[f]))
      expect(s.nodes.filter((n) => n.kind === 'in').length).toBe(parseModule(f, ds.RTL[f]).ports.filter((p) => p.dir === 'input').length)
    })
  })
}
