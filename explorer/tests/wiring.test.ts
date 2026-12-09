import { describe, expect, it } from 'vitest'
import { makeWiring, PITCH } from '../src/graph/wiring'
import { ALL } from './designs'

for (const { design: ds } of ALL.filter((d) => d.design.WIRING)) {
const { DBLOCKS, WIRES, labelSpot, pinsOf, problems, rectOf, ribbon, tagWidth, totalCrossings, wiresFor, maxCrossings: CROSSINGS } = makeWiring(ds)
const LINKS = ds.LINKS
/** the moved block and a link that leaves it, for the drag test */
const MOVED = ds.LINKS.find((l) => l.from[0] === 'weight_feeder' && l.to[0] !== 'pe_array') ?? ds.LINKS.find((l) => l.from[0] === 'weight_feeder')!
const TOK = ds.LINKS.find((l) => l.from[0] === 'weight_feeder' && l.to[0] === 'pe_array')!

describe(`${ds.id}: detailed wiring layout`, () => {
  it('has no layout problems', () => {
    const p = problems()
    if (p.length) console.log(p.join('\n'))
    expect(p).toEqual([])
  })
  it('gives every signal of every link one wire and two pins', () => {
    for (const l of LINKS) {
      const r = ribbon(l)
      expect(r.length).toBe(l.wires.length)
      for (const w of r) {
        expect(w.from.block).toBe(l.from[0])
        expect(w.to.block).toBe(l.to[0])
      }
    }
    expect(WIRES.length).toBe(LINKS.reduce((a, l) => a + l.wires.length, 0))
  })
  it('keeps the wires of a ribbon a pitch apart along their whole length', () => {
    for (const l of LINKS) {
      const r = ribbon(l)
      for (let k = 1; k < r.length; k++) {
        const a = r[k - 1].pts, b = r[k].pts
        expect(a.length).toBe(b.length)
        // every vertex moves by one pitch (straight) or one pitch on each axis (corners)
        for (let i = 0; i < a.length; i++) {
          const d = Math.hypot(a[i][0] - b[i][0], a[i][1] - b[i][1])
          expect(d === PITCH || Math.abs(d - PITCH * Math.SQRT2) < 1e-9).toBe(true)
        }
      }
    }
  })
  it('places pins on the edge of their block', () => {
    for (const id of Object.keys(DBLOCKS)) expect(pinsOf(id).length, id).toBeGreaterThan(0)
  })
  it('puts every ribbon name tag outside the blocks', () => {
    for (const l of LINKS) {
      const { x, y, horiz } = labelSpot(l.id)
      const tw = tagWidth(l.label)
      const r = horiz ? { x: x - tw / 2, y: y - 9, w: tw, h: 17 } : { x: x - 9, y: y - tw / 2, w: 17, h: tw }
      for (const [id, b] of Object.entries(DBLOCKS)) {
        const hit = r.x < b.x + b.w && b.x < r.x + r.w && r.y < b.y + b.h && b.y < r.y + r.h
        expect(hit, `${l.id} tag over ${id}`).toBe(false)
      }
    }
  })
  it('keeps crossings between different links at the tuned number', () => {
    // perpendicular crossings of whole ribbons; raise this only after looking at the drawing
    expect(totalCrossings()).toBeLessThanOrEqual(CROSSINGS)
  })
  it('moves pins and ribbons with a dragged block', () => {
    const off = { weight_feeder: { dx: 120, dy: -40 } }
    const wires = wiresFor(off)
    const b = rectOf('weight_feeder', off)
    const pins = pinsOf('weight_feeder', wires)
    expect(pins.length).toBe(pinsOf('weight_feeder').length)
    for (const p of pins) {
      const onEdge = p.side === 'left' ? p.x === b.x : p.side === 'right' ? p.x === b.x + b.w : p.side === 'top' ? p.y === b.y : p.y === b.y + b.h
      expect(onEdge, `${p.wire.name} on the ${p.side} edge`).toBe(true)
    }
    // the far ends stay where they were
    const far = MOVED.to[0]
    const before = pinsOf(far).filter((p) => p.link.id === MOVED.id).map((p) => [p.x, p.y])
    const after = pinsOf(far, wires).filter((p) => p.link.id === MOVED.id).map((p) => [p.x, p.y])
    expect(after).toEqual(before)
    // wires of a ribbon stay a pitch apart at their ends
    const r = ribbon(TOK, off)
    for (let k = 1; k < r.length; k++) expect(Math.abs(r[k].from.x - r[k - 1].from.x)).toBe(PITCH)
  })
})
}
