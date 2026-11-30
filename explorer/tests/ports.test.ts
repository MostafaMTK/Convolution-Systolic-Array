// Every wire end in the block diagram must point at real port-connection lines of conv_accel.v.
import { describe, expect, it } from 'vitest'
import { portLines, RTL } from '../src/data/repo'
import { LINKS } from '../src/graph/overview'

const src = RTL['conv_accel.v'].split('\n')

describe('wire ends -> port lines in conv_accel.v', () => {
  for (const l of LINKS)
    for (const end of ['from', 'to'] as const)
      it(`${l.id} at ${l[end][0]}`, () => {
        const hit = portLines(l[end][0], l.wires.map((w) => w.name))!
        expect(hit, 'block has an instance in conv_accel.v').toBeTruthy()
        expect(hit.lines.length).toBeGreaterThan(0)
        // every marked line names at least one wire of the link
        for (const k of hit.lines) expect(l.wires.some((w) => new RegExp(`\\b${w.name}\\b`).test(src[k - 1]))).toBe(true)
      })

  it('the array end of the token wires is its port list', () => {
    const hit = portLines('pe_array', ['tok_w', 'tok_shift'])!
    expect(hit.lines.map((k) => src[k - 1].trim())).toEqual([
      '.top_w (tok_w), .top_shift (tok_shift), .top_mac (tok_mac),',
    ])
  })
})
