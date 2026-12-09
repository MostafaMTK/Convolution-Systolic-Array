// The RTL reader understands every module the logic views draw.
import { describe, expect, it } from 'vitest'
import { RTL } from '../src/data/repo'
import { parseModule } from '../src/logic/rtl/parse'

const FILES = ['controller.v', 'input_side.v', 'pixel_feeder.v', 'weight_feeder.v', 'pe.v', 'rescale.v',
  'output_writer.v', 'output_side.v', 'image_ram.v', 'out_ram.v']

describe('RTL reader', () => {
  for (const f of FILES) it(f, () => {
    const m = parseModule(f, RTL[f])
    expect(m.ports.length).toBeGreaterThan(2)
    expect(m.always.length + m.assigns.length).toBeGreaterThan(0)
  })
})

import { toSchematic } from '../src/logic/rtl/schematic'
describe('code -> schematic', () => {
  for (const f of FILES) it(f, () => {
    const s = toSchematic(parseModule(f, RTL[f]))
    expect(s.nodes.filter((n) => n.kind === 'in').length).toBe(parseModule(f, RTL[f]).ports.filter((p) => p.dir === 'input').length)
  })
})
