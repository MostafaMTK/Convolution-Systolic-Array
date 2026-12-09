// =============================================================================
// hovers.ts - explanations of the shared parts of the screen, for the active design:
// a block of the diagram, a wire group, one wire, a port pin, a waveform signal, the phase.
// (PEs, pixels, weights and feeders are explained by each design's own hovers.ts)
// =============================================================================
import { ROLE_NAME, type Link } from '../graph/overview'
import { declLine, portNames } from '../data/repo'
import { D } from '../designs/active'
import { fmtVal } from '../ui/format'
import type { Explanation, Hover } from './types'
import type { Snapshot } from '../sim/engine'

// ---------------------------------------------------------------------------- a block of the diagram
export const hoverBlock = (id: string): Hover => ({ key: `blk:${id}`, make: (s) => blockExplain(id, s) })

function blockExplain(id: string, s: Snapshot): Explanation {
  const b = D.BLOCKS.find((x) => x.id === id)!
  const ins = D.LINKS.filter((l) => l.to[0] === id).map((l) => l.label)
  const outs = D.LINKS.filter((l) => l.from[0] === id).map((l) => l.label)
  return {
    title: b.title,
    kind: `${ROLE_NAME[b.role]}: ${b.module}${b.instance ? `, ${b.instance}` : ''}`,
    body: b.about,
    rows: [
      ...(b.badge ? [{ label: 'Now', value: b.badge(s) }] : []),
      { label: 'Gets', value: ins.join(', ') || 'nothing' },
      { label: 'Sends', value: outs.join(', ') || 'nothing' },
    ],
    note: b.file ? `Its Verilog is designs/${D.id}/rtl/${b.file}. Click </> on the block to read it.` : undefined,
  }
}

// ---------------------------------------------------------------------------- a wire (link)
export const hoverLink = (id: string): Hover => ({ key: `lnk:${id}`, make: (s) => linkExplain(id, s) })

function linkExplain(id: string, s: Snapshot): Explanation {
  const l = D.LINKS.find((x) => x.id === id)!
  const from = D.BLOCKS.find((b) => b.id === l.from[0])!, to = D.BLOCKS.find((b) => b.id === l.to[0])!
  return {
    title: `${l.label}: ${from.title} to ${to.title}`,
    kind: `${l.wires.length} signal${l.wires.length > 1 ? 's' : ''}, ${l.wires.reduce((a, w) => a + w.width, 0)} bits in all`,
    rows: l.wires.map((w) => ({
      label: `${w.dir === -1 ? '← ' : ''}${w.name}${w.width > 1 ? `[${w.width - 1}:0]` : ''}`,
      value: fmtVal(w.get(s), w.width),
      meaning: D.meaning(w.name),
    })),
    note: 'Signals marked ← travel back, from the receiving block to the sender.',
  }
}

// ---------------------------------------------------------------------------- one signal (waveform row)
export const hoverSignal = (name: string, width: number): Hover => ({
  key: `sig:${name}`,
  make: (s, e) => ({
    title: name,
    kind: `${width === 1 ? 'one bit' : `${width}-bit bus`}`,
    body: D.meaning(name) ?? '',
    rows: [{ label: `At cycle ${s.cycle}`, value: name === 'clk' ? 'rising edge at the end of the cycle' : name === 'state' ? D.STATE_NAMES[e.traces.state[s.cycle]] : fmtVal(e.traces[name]?.[s.cycle] ?? 0, width) }],
  }),
})

// ---------------------------------------------------------------------------- the phase
export const hoverPhase: Hover = {
  key: 'phase',
  make: (s, e) => {
    const st = e.traces.state
    let a = s.cycle, b = s.cycle
    while (a > 0 && st[a - 1] === st[s.cycle]) a--
    while (b < e.cycles - 1 && st[b + 1] === st[s.cycle]) b++
    return {
      title: `Phase ${D.STATE_NAMES[st[s.cycle]]}`,
      kind: 'The controller state machine',
      body: `In this phase the controller ${D.PHASE_WHAT[st[s.cycle]]}. This visit lasts ${b - a + 1} cycle${b > a ? 's' : ''}: cycles ${a} to ${b}.`,
      note: D.PHASE_CYCLE,
    }
  },
}

// ---------------------------------------------------------------------------- a port pin
export const hoverPorts = (l: Link, end: 'from' | 'to'): Hover => ({ key: `pin:${l.id}:${end}`, make: (s) => portsExplain(l, end, s) })

function portsExplain(l: Link, end: 'from' | 'to', s: Snapshot): Explanation {
  const b = D.BLOCKS.find((x) => x.id === l[end][0])!
  const host = b.id.startsWith('host')
  const ports = portNames(D, b.id, l.wires.map((w) => w.name))
  return {
    title: host ? `Chip ports: ${l.label}` : `Ports of ${b.instance.split(' ')[0]} (${b.module})`,
    kind: `${b.title}, the ${end === 'from' ? 'sending' : 'receiving'} end of “${l.label}”`,
    body: host
      ? 'These are pins of the chip itself, declared in the port list of module conv_accel.'
      : `Inside conv_accel.v the instance connects each of its ports to a wire: .port (wire). The port name is what the module calls the signal; the wire is what the top level calls it.`,
    rows: ports.map((q) => {
      const w = l.wires.find((x) => x.name === q.wire)!
      const sendsBack = (w.dir === -1) === (end === 'from')
      return {
        label: host ? q.port : `.${q.port} (${q.wire})`,
        value: fmtVal(w.get(s), w.width),
        meaning: `${sendsBack ? 'input to' : 'output of'} this block, ${w.width} bit${w.width > 1 ? 's' : ''}. ${D.meaning(q.wire) ?? ''}`,
      }
    }),
    note: 'Click the pin to open conv_accel.v at these lines.',
  }
}

// ---------------------------------------------------------------------------- one wire
export const hoverWire = (l: Link, name: string): Hover => ({ key: `wire:${l.id}:${name}`, make: (s) => wireExplain(l, name, s) })

function wireExplain(l: Link, name: string, s: Snapshot): Explanation {
  const w = l.wires.find((x) => x.name === name)!
  const back = w.dir === -1
  const src = D.BLOCKS.find((b) => b.id === (back ? l.to[0] : l.from[0]))!
  const dst = D.BLOCKS.find((b) => b.id === (back ? l.from[0] : l.to[0]))!
  const portAt = (id: string) => {
    const p = portNames(D, id, [name])[0]
    return p ? (id.startsWith('host') ? `chip port ${p.port}` : `.${p.port}`) : 'reaches it through an assign'
  }
  const line = declLine(D, 'conv_accel.v', name)
  return {
    title: `${name}${w.width > 1 ? `[${w.width - 1}:0]` : ''}`,
    kind: `${w.width === 1 ? 'one bit' : `${w.width} bits`}, from ${src.title} to ${dst.title}`,
    body: D.meaning(name) ?? '',
    rows: [
      { label: 'Value now', value: fmtVal(w.get(s), w.width) },
      { label: 'Driven by', value: src.title, meaning: portAt(src.id) },
      { label: 'Read by', value: dst.title, meaning: portAt(dst.id) },
      ...(line ? [{ label: 'Declared', value: `conv_accel.v, line ${line}` }] : []),
    ],
    note: `Part of the “${l.label}” group. Click the wire to see its declaration. Drag it to move the group; double-click to put it back.`,
  }
}
