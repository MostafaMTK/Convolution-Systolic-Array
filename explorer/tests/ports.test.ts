// Every wire end in each design's block diagram must point at real port-connection lines of
// that design's conv_accel.v.
import { describe, expect, it } from 'vitest'
import { portLines } from '../src/data/repo'
import { ALL, design } from './designs'

for (const { design: ds } of ALL)
  describe(`${ds.id}: wire ends -> port lines in conv_accel.v`, () => {
    const src = ds.RTL['conv_accel.v'].split('\n')
    for (const l of ds.LINKS)
      for (const end of ['from', 'to'] as const)
        it(`${l.id} at ${l[end][0]}`, () => {
          const hit = portLines(ds, l[end][0], l.wires.map((w) => w.name))!
          expect(hit, 'block has an instance in conv_accel.v').toBeTruthy()
          expect(hit.lines.length).toBeGreaterThan(0)
          // every marked line names at least one wire of the link
          for (const k of hit.lines) expect(l.wires.some((w) => new RegExp(`\\b${w.name}\\b`).test(src[k - 1]))).toBe(true)
        })

    it('every block is in the diagram once, and every link joins two blocks', () => {
      const ids = ds.BLOCKS.map((b) => b.id)
      expect(new Set(ids).size).toBe(ids.length)
      for (const l of ds.LINKS) expect(ids.includes(l.from[0]) && ids.includes(l.to[0]), l.id).toBe(true)
      for (const b of ds.BLOCKS) if (b.file) expect(ds.RTL[b.file], b.file).toBeTruthy()
    })
  })

describe('base: the array end of the token wires is its port list', () => {
  it('matches', () => {
    const ds = design('base')
    const src = ds.RTL['conv_accel.v'].split('\n')
    const hit = portLines(ds, 'pe_array', ['tok_w', 'tok_shift'])!
    expect(hit.lines.map((k) => src[k - 1].trim())).toEqual([
      '.top_w (tok_w), .top_shift (tok_shift), .top_mac (tok_mac),',
    ])
  })
})
