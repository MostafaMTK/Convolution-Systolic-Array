// Demos of the weight-stationary design: the psum snake, two interleaved streams, split mode,
// kernel chunks with parked psums, and shadow weights loaded while the array computes.
import { useState } from 'react'
import { C, Fig, Legend, Player, Slider, Stat, Toggle, useFrames } from '../kit'

// snake position S = 8i + p: row i, p-th PE along the row; row 0 runs right to left
const colOf = (S: number) => { const i = S >> 3, p = S & 7; return i % 2 === 0 ? 7 - p : p }
const CS = 56
const px = (S: number) => 40 + colOf(S) * CS + CS / 2, py = (S: number) => 30 + (S >> 3) * CS + CS / 2

function SnakeGrid({ fill, label, cut }: { fill: (S: number) => { bg: string; text?: string; tone?: string }; label?: (S: number) => string; cut?: boolean }) {
  return (
    <g>
      {Array.from({ length: 63 }, (_, S) => (cut && S === 31 ? null :
        <line key={`l${S}`} x1={px(S)} y1={py(S)} x2={px(S + 1)} y2={py(S + 1)} stroke="#2b3566" strokeWidth={8} strokeLinecap="round" />))}
      {Array.from({ length: 64 }, (_, S) => {
        const c = fill(S)
        return (
          <g key={S} transform={`translate(${40 + colOf(S) * CS + 4},${30 + (S >> 3) * CS + 4})`}>
            <rect width={CS - 8} height={CS - 8} rx={7} fill={c.bg} stroke="#3a4679" />
            <text x={5} y={12} fontSize={8.5} fill={C.dim}>{S}</text>
            {c.text && <text x={(CS - 8) / 2} y={32} textAnchor="middle" fontSize={10.5} fill={c.tone ?? C.text}>{c.text}</text>}
            {label && <text x={(CS - 8) / 2} y={44} textAnchor="middle" fontSize={8} fill={C.dim}>{label(S)}</text>}
          </g>
        )
      })}
    </g>
  )
}

/** One psum walking the snake; pixels flow against it in every row. */
export function SnakeDemo() {
  const [two, setTwo] = useState('one')
  const f = useFrames(66, two, 6)
  const t = f.t
  const posA = t, posB = two === 'two' ? t - 1 : -99
  return (
    <div className="flex flex-col gap-3">
      <Toggle value={two} onChange={setTwo} options={[{ id: 'one', label: 'One output pixel' }, { id: 'two', label: 'With its stream-B neighbour' }]} />
      <Fig w={560} h={510} label="The psum snake">
        <text x={40} y={18} fontSize={11.5} fill={C.text}>{posA < 64 ? `the psum of out(r, m) is at PE ${posA}: it adds W[${posA >> 3}][${posA & 7}] · I[r+${posA >> 3}][m+${posA & 7}]` : 'out(r, m) is complete: all 64 products of the 8 × 8 chunk'}</text>
        <SnakeGrid fill={(S) => {
          if (S === posA) return { bg: '#16314a', text: 'A', tone: C.a }
          if (S === posB) return { bg: '#3b2a4a', text: 'B', tone: C.b }
          return { bg: S < posA ? '#14263a' : C.idle, text: `w${S >> 3}${S & 7}`, tone: '#b0559a' }
        }} />
        {/* the pixels of each row move the other way: drawn as dots between PEs */}
        {Array.from({ length: 8 }, (_, i) => Array.from({ length: 8 }, (_, p) => ((p + t) % 2 === 0 ? (
          <circle key={`${i}${p}`} cx={px(8 * i + p) + (i % 2 === 0 ? 20 : -20)} cy={py(8 * i + p) + 20} r={3.5} fill={C.pixel} opacity={0.8} />
        ) : null)))}
        <text x={40} y={500} fontSize={11} fill={C.dim}>pink: the weight each PE keeps · dots: pixels, moving against the psums</text>
      </Fig>
      <Player f={f} label={`cycle ${t}`} />
      <div className="flex flex-wrap gap-2"><Stat k="products in this psum" v={Math.min(64, t + 1)} /><Stat k="weights moved per output" v="0" tone={C.mac} /></div>
    </div>
  )
}

/** One array row over time: one stream uses each PE every other cycle, two streams fill it. */
export function InterleaveDemo() {
  const [m, setM] = useState('two')
  const ROWS = 16
  const f = useFrames(ROWS, m, 4)
  return (
    <div className="flex flex-col gap-3">
      <Toggle value={m} onChange={setM} options={[{ id: 'one', label: 'Stream A only' }, { id: 'two', label: 'Streams A and B interleaved' }]} />
      <Fig w={560} h={ROWS * 22 + 50} label="PE use over time">
        <text x={60} y={14} fontSize={11} fill={C.dim}>PE 0 … 7 of one array row →</text>
        {Array.from({ length: ROWS }, (_, c) => (
          <g key={c} transform={`translate(0,${24 + c * 22})`} opacity={c <= f.t ? 1 : 0.15}>
            <text x={0} y={14} fontSize={10} fill={C.dim}>cycle {c}</text>
            {Array.from({ length: 8 }, (_, p) => {
              const a = (c - p) % 2 === 0 && c >= p, b = m === 'two' && (c - p) % 2 !== 0 && c > p
              return (
                <g key={p} transform={`translate(${60 + p * 58},0)`}>
                  <rect width={52} height={18} rx={3} fill={a ? '#16314a' : b ? '#3b2a4a' : C.idle} />
                  {(a || b) && <text x={26} y={13} textAnchor="middle" fontSize={10} fill={a ? C.a : C.b}>{a ? `A${(c - p) / 2}` : `B${(c - p - 1) / 2}`}</text>}
                </g>
              )
            })}
          </g>
        ))}
      </Fig>
      <Player f={f} label={`cycle ${f.t}`} />
      <div className="flex flex-wrap gap-2"><Stat k="PE use" v={m === 'two' ? '100 %' : '50 %'} tone={m === 'two' ? C.mac : C.hot} /><Stat k="outputs per cycle" v={m === 'two' ? '1' : '1/2'} /></div>
      <p className="text-[12px] text-sub-400">A psum and the pixels move against each other, so two psums of one output row must be 2 PEs apart. The cycle between them is given to the next output row (stream B).</p>
    </div>
  )
}

/** K ≤ 4: the snake is cut in two halves of 32 PEs. */
export function SplitDemo() {
  const f = useFrames(34, 0, 5)
  const t = f.t
  return (
    <div className="flex flex-col gap-3">
      <Fig w={560} h={510} label="Split snake">
        <text x={40} y={18} fontSize={11.5} fill={C.text}>{t < 32 ? 'two psums, one per half, each adding 4 kernel rows × 8 columns' : 'both halves deliver an output in the same cycle'}</text>
        <SnakeGrid cut fill={(S) => {
          if (S === t || S === 32 + t) return { bg: S < 32 ? '#16314a' : '#3b2a4a', text: S < 32 ? 'out 1' : 'out 2', tone: S < 32 ? C.a : C.b }
          return { bg: S < 32 ? (S < t ? '#14263a' : C.idle) : S - 32 < t ? '#2a1d33' : C.idle }
        }} />
        <text x={40} y={500} fontSize={11} fill={C.dim}>PE 31 hands its psum out (to rescale); PE 32 takes a fresh one from the right edge.</text>
      </Fig>
      <Player f={f} label={`cycle ${t}`} />
      <Stat k="outputs per cycle for K ≤ 4" v="2" tone={C.mac} />
    </div>
  )
}

/** K > 8: four 8 × 8 chunks, psums parked in the output RAM between them. */
export function ChunkDemo() {
  const [K, setK] = useState(16)
  const [N] = useState(64)
  const f = useFrames(4, K, 1)
  const ch = f.t
  const W = N - K + 1
  const cs = 18
  const chunks = [[0, 0], [0, 8], [8, 0], [8, 8]]
  return (
    <div className="flex flex-col gap-3">
      <Slider label="K" value={K} min={9} max={16} onChange={setK} note={`N = ${N}, output ${W} × ${W}`} />
      <Fig w={640} h={330} label="Kernel chunks">
        <text x={0} y={14} fontSize={12} fill={C.text}>{`chunk ${ch}: kernel rows ${chunks[ch][0]}…${chunks[ch][0] + 7}, columns ${chunks[ch][1]}…${chunks[ch][1] + 7}`}</text>
        <g transform="translate(0,26)">
          {Array.from({ length: 16 }, (_, u) => Array.from({ length: 16 }, (_, v) => {
            const c = (u >= 8 ? 2 : 0) + (v >= 8 ? 1 : 0), real = u < K && v < K
            return <rect key={`${u}${v}`} x={v * cs} y={u * cs} width={cs - 1} height={cs - 1} fill={!real ? '#101530' : c === ch ? C.weight : c < ch ? '#3a2a44' : '#2a2f55'} />
          }))}
          <rect x={chunks[ch][1] * cs - 1} y={chunks[ch][0] * cs - 1} width={8 * cs + 1} height={8 * cs + 1} fill="none" stroke={C.text} strokeWidth={2} />
        </g>
        <g transform="translate(320,26)">
          <text x={0} y={12} fontSize={11.5} fill={C.text}>psum area of the output RAM (160 + m)</text>
          {['stream A (bank 0)', 'stream B (bank 1)'].map((name, s) => (
            <g key={s} transform={`translate(0,${26 + s * 70})`}>
              <text x={0} y={10} fontSize={10.5} fill={C.dim}>{name}</text>
              {Array.from({ length: Math.min(W, 56) }, (_, m) => (
                <rect key={m} x={(m % 28) * 10.5} y={16 + Math.floor(m / 28) * 14} width={9.5} height={12} fill={ch < 3 ? C.fill : C.mac} opacity={ch === 0 ? 0.55 : 1} />
              ))}
            </g>
          ))}
          <text x={0} y={186} fontSize={11} fill={C.dim}>{ch === 0 ? 'chunk 0: every psum is parked here' : ch < 3 ? `chunk ${ch}: read back into the snake, parked again` : 'chunk 3: read back, finished, sent to rescale'}</text>
          <text x={0} y={204} fontSize={11} fill={C.dim}>{`then the next row pair (2 output rows) starts`}</text>
        </g>
      </Fig>
      <Player f={f} label={`chunk ${ch}`} />
      <Legend items={[[C.weight, 'chunk in the PEs now'], ['#3a2a44', 'chunks done'], ['#101530', 'zero padding (K < 16)'], [C.fill, 'parked psums']]} />
      <div className="flex flex-wrap gap-2">
        <Stat k="psums kept (one row pair)" v={`2 × ${W} × 24 bit = ${Math.round((2 * W * 3))} B`} tone={C.mac} />
        <Stat k="psums of the whole image" v={`${W * W} × 24 bit ≈ ${((W * W * 3) / 1024).toFixed(1)} KB`} tone={C.hot} />
      </div>
    </div>
  )
}

/** The next chunk's weights travel the snake into w_sh; the swap bit copies them in, just in time. */
export function SwapDemo() {
  const f = useFrames(66, 0, 8)
  const t = f.t * 2                              // two cycles per frame
  const loaded = (S: number) => t >= 2 * S       // token for PE S: emitted at cycle S, S hops
  const swapAt = (S: number) => 64 + S           // the swap bit enters at cycle 64, one PE per cycle
  return (
    <div className="flex flex-col gap-3">
      <Fig w={560} h={510} label="Shadow weights">
        <text x={40} y={18} fontSize={11.5} fill={C.text}>{t < 64 ? 'chunk c computes with w_act while chunk c+1 tokens fill w_sh' : 'the swap bit runs ahead of chunk c+1\'s first psum: w_act ← w_sh as it passes'}</text>
        <SnakeGrid fill={(S) => {
          const swapped = t >= swapAt(S)
          return { bg: swapped ? '#3a2a44' : loaded(S) ? '#2a2440' : C.idle, text: swapped ? 'act: c+1' : loaded(S) ? 'sh: c+1' : 'act: c', tone: swapped ? C.weight : loaded(S) ? C.fill : C.dim }
        }} label={(S) => (t >= swapAt(S) ? 'swapped' : loaded(S) ? 'waiting' : '')} />
        <text x={40} y={500} fontSize={11} fill={C.dim}>A token carries a tag: each PE passes it on with tag − 1 and keeps the one whose tag is 0.</text>
      </Fig>
      <Player f={f} label={`cycle ${t}`} />
      <Stat k="cycles the array waits for weights" v="0 (they load behind the work)" tone={C.mac} />
    </div>
  )
}
