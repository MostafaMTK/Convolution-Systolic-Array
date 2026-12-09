// Logic symbols in the IEEE-91 distinctive-shape style, drawn into a box of the size the
// layout gave (tools/schematics.ts decides sizes and pin positions; this draws to them).
import type { SNode } from './rtl/schematic'

const C = {
  line: '#5d6aa0', lit: 'var(--color-hot)', ink: 'var(--color-sub-100)', dim: 'var(--color-sub-400)',
  fill: 'var(--color-sub-900)', val: 'var(--color-dp)', next: 'var(--color-ctl)', sel: '#f2f5ff',
}

export interface SymbolProps {
  n: SNode & { w: number; h: number }
  value?: string
  next?: string | null
  /** the element is doing something this cycle (a register that changes, a selected mux input) */
  on: boolean
  hot: boolean
  /** a mux / case: which data input is selected (index into the data pins) */
  chosen?: number
}

const mono = (size: number, weight = 400): React.CSSProperties => ({ fontSize: size, fontWeight: weight, fontFamily: 'IBM Plex Mono, monospace' })

export function Symbol({ n, value, next, on, hot, chosen }: SymbolProps) {
  const { w, h } = n
  const stroke = hot ? C.sel : on ? C.lit : C.line
  const sw = hot ? 2 : on ? 1.7 : 1.2
  const fill = on ? '#ff7a5914' : C.fill
  switch (n.kind) {
    case 'in': case 'out': {
      // a port flag: points the way the signal goes
      const d = n.kind === 'in' ? `M0,0 H${w - 10} L${w},${h / 2} L${w - 10},${h} H0 z` : `M10,0 H${w} V${h} H10 L0,${h / 2} z`
      return (
        <g>
          <path d={d} fill="var(--color-sub-850)" stroke={hot ? C.sel : '#7d88b8'} strokeWidth={hot ? 1.8 : 1.1} />
          <text x={n.kind === 'in' ? 8 : 16} y={h / 2 + 3.5} style={mono(10, 500)} fill={C.ink}>{n.label}</text>
          {value !== undefined && (
            <text x={n.kind === 'in' ? w - 2 : 2} y={-4} textAnchor={n.kind === 'in' ? 'end' : 'start'} style={mono(9.5)} fill={C.val}>{value}</text>
          )}
        </g>
      )
    }
    case 'reg': {
      // a D flip-flop: D (and EN) on the left, Q on the right, the clock triangle at the bottom
      return (
        <g>
          <rect width={w} height={h} rx={3} fill={fill} stroke={stroke} strokeWidth={sw} />
          <text x={6} y={22} style={mono(9)} fill={C.dim}>D</text>
          {n.en !== undefined && <text x={6} y={44} style={mono(9)} fill={C.dim}>EN</text>}
          <text x={w - 6} y={h / 2 + 3} textAnchor="end" style={mono(9)} fill={C.dim}>Q</text>
          <path d={`M${w / 2 - 6},${h} L${w / 2},${h - 7} L${w / 2 + 6},${h}`} fill="none" stroke={stroke} strokeWidth={1.1} />
          <text x={w / 2} y={13} textAnchor="middle" style={mono(11.5, 600)} fill={C.ink}>{n.label}</text>
          {n.reset && (
            <g>
              <circle cx={w - 8} cy={7} r={2.6} fill="none" stroke={C.dim} strokeWidth={0.9} />
              <text x={w / 2} y={h - 10} textAnchor="middle" style={mono(8.5)} fill={C.dim}>R {n.reset}</text>
            </g>
          )}
          {value !== undefined && <text x={w / 2} y={n.en !== undefined ? 33 : 30} textAnchor="middle" style={mono(11)} fill={C.val}>{value}</text>}
          {next != null && <text x={w / 2} y={h + 13} textAnchor="middle" style={mono(10)} fill={C.next}>→ {next}</text>}
        </g>
      )
    }
    case 'op':
      return (
        <g>
          <circle cx={w / 2} cy={h / 2} r={Math.min(w, h) / 2} fill={fill} stroke={stroke} strokeWidth={sw} />
          <text x={w / 2} y={h / 2 + 4.5} textAnchor="middle" style={mono(n.label.length > 1 ? 11 : 15, 600)} fill={C.ink}>
            {n.label === '*' ? '×' : n.label === '-' ? '−' : n.label}
          </text>
        </g>
      )
    case 'cmp':
      return (
        <g>
          <rect width={w} height={h} rx={6} fill={fill} stroke={stroke} strokeWidth={sw} />
          <text x={w / 2} y={h / 2 + 4} textAnchor="middle" style={mono(12, 600)} fill={C.ink}>
            {({ '<=': '≤', '>=': '≥', '!=': '≠' } as Record<string, string>)[n.label] ?? n.label}
          </text>
        </g>
      )
    case 'and': case 'or': case 'xor': {
      // AND: flat back, round front. OR: curved back, pointed front. XOR: OR with a second back curve.
      const and = n.kind === 'and'
      const body = and
        ? `M0,0 H${w * 0.5} A${w * 0.5},${h / 2} 0 0 1 ${w * 0.5},${h} H0 z`
        : `M0,0 Q${w * 0.6},0 ${w},${h / 2} Q${w * 0.6},${h} 0,${h} Q${w * 0.28},${h / 2} 0,0 z`
      const word = n.label === '&&' || n.label === '||' ? '' : n.label.startsWith('r') ? n.label.slice(1) : n.label
      return (
        <g>
          <path d={body} fill={fill} stroke={stroke} strokeWidth={sw} />
          {n.kind === 'xor' && <path d={`M-5,0 Q${w * 0.28 - 5},${h / 2} -5,${h}`} fill="none" stroke={stroke} strokeWidth={sw} />}
          {word && <text x={w * 0.42} y={h / 2 + 3.5} textAnchor="middle" style={mono(9)} fill={C.dim}>{word}</text>}
        </g>
      )
    }
    case 'not':
      return (
        <g>
          <path d={`M0,0 L${w - 7},${h / 2} L0,${h} z`} fill={fill} stroke={stroke} strokeWidth={sw} />
          <circle cx={w - 3.5} cy={h / 2} r={3.2} fill={C.fill} stroke={stroke} strokeWidth={sw} />
        </g>
      )
    case 'mux': {
      // trapezoid, data inputs on the left (1 above 0, as the code reads), select from below
      return (
        <g>
          <path d={`M0,0 L${w},10 L${w},${h - 10} L0,${h} z`} fill={fill} stroke={stroke} strokeWidth={sw} />
          {['1', '0'].map((t, i) => (
            <text key={t} x={4} y={(i ? 36 : 16) + 3.5} style={mono(9, chosen === i ? 700 : 400)} fill={chosen === i ? C.lit : C.dim}>{t}</text>
          ))}
        </g>
      )
    }
    case 'case':
      return (
        <g>
          <path d={`M0,0 L${w},12 L${w},${h - 12} L0,${h} z`} fill={fill} stroke={stroke} strokeWidth={sw} />
          {n.pins.slice(1).map((p, i) => (
            <text key={i} x={4} y={14 + i * 16 + 3.5} style={mono(8.5, chosen === i ? 700 : 400)} fill={chosen === i ? C.lit : C.dim}>{p.label}</text>
          ))}
        </g>
      )
    case 'cat':
      return <rect x={2} width={w - 4} height={h} rx={2} fill={on ? C.lit : '#7d88b8'} stroke={hot ? C.sel : 'none'} />
    case 'pick':
      return (
        <g>
          <rect width={w} height={h} rx={4} fill={fill} stroke={stroke} strokeWidth={sw} />
          <text x={w / 2} y={h / 2 + 3.5} textAnchor="middle" style={mono(10)} fill={C.ink}>{n.label}</text>
        </g>
      )
    case 'sram':
      return (
        <g>
          <rect width={w} height={h} rx={4} fill="#d46ba812" stroke={hot ? C.sel : 'var(--color-mem)'} strokeWidth={hot ? 2 : 1.3} />
          <text x={w / 2} y={15} textAnchor="middle" style={mono(11, 600)} fill={C.ink}>{n.label}</text>
          <text x={w / 2} y={26} textAnchor="middle" style={mono(8)} fill={C.dim}>{n.text.split(' ')[0]}</text>
          {n.pins.map((p, i) => <text key={p.label} x={6} y={32 + i * 15 + 3.5} style={mono(9)} fill={C.dim}>{p.label}</text>)}
          {n.outs!.map((o, i) => <text key={o} x={w - 6} y={34 + i * 30 + 3.5} textAnchor="end" style={mono(9)} fill={C.dim}>{o}</text>)}
        </g>
      )
  }
}

export const KIND_NAME: Record<SNode['kind'], string> = {
  in: 'Input port', out: 'Output port', reg: 'Register (D flip-flops)', op: 'Arithmetic unit', cmp: 'Comparator',
  and: 'AND gate', or: 'OR gate', xor: 'XOR gate', not: 'Inverter', mux: 'Multiplexer (2:1)', case: 'Case multiplexer',
  cat: 'Concatenation', pick: 'Part select', sram: 'SRAM macro',
}
