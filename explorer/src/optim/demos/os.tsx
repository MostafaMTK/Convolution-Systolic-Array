// Demos of the output-stationary designs (base, base-optimized, pipeline). Each is a small
// model of one idea, drawn frame by frame; the step's text gives the measured numbers.
import { useMemo, useState } from 'react'
import { C, Fig, Legend, Player, Slider, Stat, Toggle, up4, useFrames } from '../kit'

// ---------------------------------------------------------------------------- kernel-row streams
type Kind = 'fill' | 'mac' | 'pad'
/** The commands of K kernel rows: base = fill 7, MAC K, pad to a multiple of 4, per row; shadow = fill once. */
function streams(K: number, shadow: boolean, rows: number): { u: number; idx: number; kind: Kind }[] {
  const out: { u: number; idx: number; kind: Kind }[] = []
  for (let u = 0; u < rows; u++) {
    const P = up4(K + 7)
    if (!shadow) for (let idx = 0; idx < P; idx++) out.push({ u, idx, kind: idx < 7 ? 'fill' : idx < K + 7 ? 'mac' : 'pad' })
    else {
      if (u === 0) for (let idx = 0; idx < 7; idx++) out.push({ u, idx, kind: 'fill' })
      for (let v = 0; v < K; v++) out.push({ u, idx: 7 + v, kind: 'mac' })
    }
  }
  return out
}
const KC: Record<Kind, string> = { fill: C.fill, mac: C.mac, pad: C.pad }

/** One array row while a tile's kernel rows stream in; `compare` adds the shadow-pixel version under it. */
export function StreamDemo({ compare = false }: { compare?: boolean }) {
  const [K, setK] = useState(3)
  const rows = Math.min(K, 3)
  const base = useMemo(() => streams(K, false, rows), [K, rows])
  const opt = useMemo(() => streams(K, true, rows), [K, rows])
  const n = Math.max(base.length, compare ? opt.length : 0)
  const f = useFrames(n, K, 5)
  const lane = (cmds: typeof base, y: number, name: string) => {
    const cur = cmds[Math.min(f.t, cmds.length - 1)]
    const doneHere = f.t >= cmds.length
    const cw = 640 / n
    return (
      <g transform={`translate(0,${y})`}>
        <text x={0} y={12} fontSize={12} fill={C.text}>{name}</text>
        {/* the PE row: which image column each PE holds */}
        {Array.from({ length: 8 }, (_, j) => {
          const col = !doneHere && cur.idx >= 7 - j ? cur.idx - 7 + j : null
          const mac = !doneHere && cur.kind === 'mac'
          return (
            <g key={j} transform={`translate(${j * 58},22)`}>
              <rect width={50} height={42} rx={6} fill={mac ? '#16314a' : C.idle} stroke={mac ? C.mac : C.edge} strokeWidth={mac ? 2 : 1} />
              <text x={25} y={17} textAnchor="middle" fontSize={10} fill={C.dim}>PE{j}</text>
              <text x={25} y={34} textAnchor="middle" fontSize={12} fill={col === null ? C.pad : C.pixel}>{col === null ? '·' : `c${col}`}</text>
            </g>
          )
        })}
        <text x={470} y={40} fontSize={12} fill={C.dim}>← pixels</text>
        <text x={470} y={58} fontSize={12} fill={doneHere ? C.dim : KC[cur.kind]}>
          {doneHere ? 'done' : cur.kind === 'mac' ? `MAC W[${cur.u}][${cur.idx - 7}]` : cur.kind === 'fill' ? `fill (row ${cur.u})` : 'pad'}
        </text>
        {/* the commands of the stream, one cell per cycle */}
        {cmds.map((c, k) => (
          <rect key={k} x={k * cw} y={74} width={Math.max(1, cw - 1)} height={14} fill={KC[c.kind]} opacity={k <= f.t ? 1 : 0.3} />
        ))}
        <text x={0} y={104} fontSize={11} fill={C.dim}>{`${cmds.length} cycles for ${rows} kernel row${rows > 1 ? 's' : ''}`}</text>
      </g>
    )
  }
  const P = up4(K + 7)
  const baseTile = K * P, optTile = 7 + K * K
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-4">
        <Slider label="K" value={K} min={2} max={16} onChange={setK} note={`stream P = K + 7 rounded up to 4 = ${P}`} />
      </div>
      <Fig w={660} h={compare ? 250 : 120} label="Kernel-row streams on one array row">
        {lane(base, 0, compare ? 'base: every kernel row refills 7 pixels' : 'one array row, kernel rows streaming in')}
        {compare && lane(opt, 130, 'optimized: rows 1… start from the shadow pixels')}
      </Fig>
      <Player f={f} label={`cycle ${f.t}`} />
      <Legend items={[[C.fill, 'fill: shift a pixel in, no MAC'], [C.mac, 'MAC: multiply-accumulate'], [C.pad, 'pad: wait for a multiple of 4']]} />
      <div className="flex flex-wrap gap-2">
        <Stat k="useful cycles per stream" v={`${K} of ${P} (${Math.round((100 * K) / P)} %)`} />
        <Stat k="base: cycles per tile (K·P)" v={baseTile} />
        {compare && <Stat k="shadow pixels: about 7 + K·K" v={optTile} tone={C.mac} />}
        {compare && <Stat k="saved per tile" v={`${Math.round((100 * (baseTile - optTile)) / baseTile)} %`} tone={C.mac} />}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------- edge tiles
export function EdgeDemo() {
  const [N, setN] = useState(64)
  const [K, setK] = useState(16)
  const W = N - K + 1, T = Math.ceil(W / 8), S = 8 * T
  const cell = Math.min(9, 520 / S)
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-4"><Slider label="N" value={N} min={16} max={64} onChange={(v) => { setN(v); if (K > v) setK(v) }} /><Slider label="K" value={K} min={2} max={Math.min(16, N)} onChange={setK} /></div>
      <Fig w={S * cell + 20} h={S * cell + 20} label="Output tiles" maxH={360}>
        <g transform="translate(10,10)">
          <rect width={S * cell} height={S * cell} fill="#3b1d2a" />
          <rect width={W * cell} height={W * cell} fill="#16314a" />
          {Array.from({ length: T + 1 }, (_, k) => (
            <g key={k}><line x1={k * 8 * cell} y1={0} x2={k * 8 * cell} y2={S * cell} stroke={C.edge} /><line y1={k * 8 * cell} x1={0} y2={k * 8 * cell} x2={S * cell} stroke={C.edge} /></g>
          ))}
          <rect width={W * cell} height={W * cell} fill="none" stroke={C.pixel} strokeWidth={2} />
        </g>
      </Fig>
      <Legend items={[['#16314a', `output pixels (${W} × ${W})`], ['#3b1d2a', 'PE slots of edge tiles with no output pixel']]} />
      <div className="flex flex-wrap gap-2">
        <Stat k="tiles" v={`${T} × ${T} = ${T * T}`} />
        <Stat k="PE slots used" v={`${Math.round((100 * W * W) / (S * S))} %`} tone={W * W < 0.85 * S * S ? C.hot : C.mac} />
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------- the image ring
interface RingFrame { t: number; loaded: number; band: number; computing: boolean; stalled: boolean }
/** A step model: the input writes one row per step if the ring has room; a band of 8 output
 *  rows needs rows 8b .. 8b+K+6 and takes `bandSteps`; rows below the band in work are free. */
function ringModel(N: number, K: number, ring: number | null, bandSteps: number) {
  const W = N - K + 1, bands = Math.ceil(W / 8)
  const frames: RingFrame[] = []
  let loaded = 0, band = 0, left = 0, t = 0
  while (band < bands && t < 2000) {
    const need = Math.min(N, 8 * band + K + 7)
    const free = 8 * band
    const room = ring === null ? true : loaded - free < ring
    const stalled = loaded < N && !room
    if (loaded < N && room && (ring !== null || true)) loaded++
    const startable = ring === null ? loaded >= N : loaded >= need
    let computing = false
    if (left === 0 && startable) left = bandSteps
    if (left > 0) { computing = true; left--; if (left === 0) band++ }
    frames.push({ t, loaded, band: Math.min(band, bands - 1), computing, stalled })
    t++
  }
  return { frames, bands }
}
export function RingDemo() {
  const [N, setN] = useState(48)
  const [K, setK] = useState(3)
  const BAND = 10
  const base = useMemo(() => ringModel(N, K, null, BAND), [N, K])
  const opt = useMemo(() => ringModel(N, K, 24, BAND), [N, K])
  const n = base.frames.length
  const f = useFrames(n, `${N}/${K}`, 8)
  const o = opt.frames[Math.min(f.t, opt.frames.length - 1)]
  const b = base.frames[f.t]
  const lane = (fr: RingFrame[], y: number, name: string) => (
    <g transform={`translate(0,${y})`}>
      <text x={0} y={10} fontSize={11.5} fill={C.text}>{name}</text>
      {fr.map((x, k) => <rect key={k} x={(k / n) * 640} y={16} width={640 / n + 0.4} height={12} fill={x.computing ? C.mac : x.loaded < N ? C.fill : C.pad} opacity={k <= f.t ? 1 : 0.25} />)}
      <text x={644} y={27} fontSize={11} fill={C.dim}>{fr.length}</text>
    </g>
  )
  // the ring: slot s holds the newest row ≡ s (mod 24) written so far
  const bandLo = 8 * o.band, bandHi = Math.min(N, 8 * o.band + K + 7) - 1
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-4"><Slider label="N" value={N} min={24} max={64} step={8} onChange={setN} /><Slider label="K" value={K} min={2} max={16} onChange={setK} /></div>
      <Fig w={690} h={300} label="Loading and computing, with and without the ring">
        {lane(base.frames, 0, 'base: load the whole image, then compute every band')}
        {lane(opt.frames, 40, 'optimized: a band starts once its K + 7 rows are in the ring')}
        <text x={0} y={100} fontSize={11.5} fill={C.text}>{`the 24-row ring at step ${f.t}${o.stalled ? ' (full: the input waits for a free row)' : ''}`}</text>
        {Array.from({ length: 24 }, (_, s) => {
          const R = o.loaded - 1 - ((o.loaded - 1 - s) % 24 + 24) % 24
          const has = R >= 0 && R < o.loaded
          const reading = has && R >= bandLo && R <= bandHi
          const freed = has && R < bandLo
          return (
            <g key={s} transform={`translate(${(s % 12) * 54},${112 + Math.floor(s / 12) * 46})`}>
              <rect width={48} height={38} rx={5} fill={reading ? '#16314a' : freed ? '#151a33' : has ? '#2a2440' : C.idle} stroke={reading ? C.mac : has ? C.edge : '#20264a'} />
              <text x={24} y={14} textAnchor="middle" fontSize={9} fill={C.dim}>slot {s}</text>
              <text x={24} y={30} textAnchor="middle" fontSize={12} fill={!has ? C.pad : reading ? C.mac : freed ? '#59618e' : C.fill}>{has ? `row ${R}` : '–'}</text>
            </g>
          )
        })}
        <text x={0} y={226} fontSize={11.5} fill={C.text}>image rows (a band reads rows 8b … 8b + K + 6)</text>
        {Array.from({ length: N }, (_, R) => (
          <rect key={R} x={R * (640 / N)} y={236} width={640 / N - 1} height={16}
            fill={R >= bandLo && R <= bandHi && o.computing ? C.mac : R < o.loaded ? (R < bandLo ? '#2b3566' : C.fill) : C.idle} />
        ))}
        <text x={0} y={272} fontSize={11} fill={C.dim}>{`base at this step: ${b.loaded < N ? `loading row ${b.loaded}` : `band ${b.band}`} · optimized: ${o.loaded < N ? `row ${o.loaded} written, ` : ''}band ${o.band}${o.computing ? ' computing' : ''}`}</text>
      </Fig>
      <Player f={f} label={`step ${f.t}`} />
      <Legend items={[[C.fill, 'loading image rows'], [C.mac, 'computing a band (rows it reads)'], ['#2b3566', 'rows no band needs any more: free to overwrite']]} />
      <div className="flex flex-wrap gap-2">
        <Stat k="base (model steps)" v={base.frames.length} /><Stat k="with the ring" v={opt.frames.length} tone={C.mac} />
        <Stat k="image storage" v={`${N} rows → 24 rows`} tone={C.mac} />
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------- shadow pixels and the bottom feeder
export function ShadowColumnDemo() {
  const [K, setK] = useState(4)
  const f = useFrames(2 * K, K, 2)
  const u = Math.floor(f.t / 2), swap = f.t % 2 === 1
  return (
    <div className="flex flex-col gap-3">
      <Slider label="K" value={K} min={2} max={8} onChange={setK} note="kernel rows of one tile" />
      <Fig w={560} h={430} label="Shadow pixels of one array column">
        <text x={0} y={14} fontSize={12} fill={C.text}>{swap ? `end of kernel row ${u}: every PE swaps in its shadow (row ${u + 1} of its window)` : `kernel row ${u}: x = image row r0 + ${u} + i, the shadow catches the row below`}</text>
        {Array.from({ length: 8 }, (_, i) => {
          const x = u + i + (swap ? 1 : 0), sh = u + i + 1
          return (
            <g key={i} transform={`translate(20,${30 + i * 46})`}>
              <text x={0} y={24} fontSize={11} fill={C.dim}>PE({i},j)</text>
              <rect x={70} width={110} height={36} rx={6} fill="#16314a" stroke={C.pixel} />
              <text x={125} y={15} textAnchor="middle" fontSize={10} fill={C.dim}>x (in use)</text>
              <text x={125} y={30} textAnchor="middle" fontSize={12} fill={C.pixel}>{`row r0+${x}`}</text>
              <rect x={210} width={110} height={36} rx={6} fill={swap ? '#2a2440' : C.idle} stroke={C.fill} strokeDasharray={swap ? '' : '4 3'} />
              <text x={265} y={15} textAnchor="middle" fontSize={10} fill={C.dim}>shadow</text>
              <text x={265} y={30} textAnchor="middle" fontSize={12} fill={C.fill}>{swap ? '→ x' : `row r0+${sh}`}</text>
              {i < 7 && !swap && <path d={`M 300 48 C 340 48, 340 36, 322 18`} stroke={C.fill} fill="none" markerEnd="url(#arr)" />}
            </g>
          )
        })}
        <g transform="translate(20,402)">
          <rect x={210} width={110} height={24} rx={5} fill="#2a2440" stroke={C.fill} />
          <text x={265} y={16} textAnchor="middle" fontSize={11} fill={C.fill}>{`bottom feeder: row r0+${u + 8}`}</text>
          <text x={340} y={16} fontSize={11} fill={C.dim}>↑ fills PE(7)'s shadow</text>
        </g>
        <defs><marker id="arr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill={C.fill} /></marker></defs>
      </Fig>
      <Player f={f} label={swap ? `row ${u} → ${u + 1}` : `kernel row ${u}`} />
    </div>
  )
}

// ---------------------------------------------------------------------------- draining finished sums
export function DrainDemo() {
  const [mode, setMode] = useState('opt')
  const f = useFrames(18, mode, 3)
  const opt = mode === 'opt'
  return (
    <div className="flex flex-col gap-3">
      <Toggle value={mode} onChange={setMode} options={[{ id: 'base', label: 'Base: a res register per PE' }, { id: 'opt', label: 'Optimized: through acc' }]} />
      <Fig w={560} h={400} label="Finished sums leaving one column">
        <text x={0} y={14} fontSize={12} fill={C.text}>{opt ? 'the finished sums shift up through acc itself; the next tile starts in each PE once its sum has left' : 'each PE copies its sum to res; the res chain carries it up while acc starts the next tile'}</text>
        {Array.from({ length: 8 }, (_, i) => {
          // the sums move up one row every 2 cycles: the one passing row i now is row i + tau's
          const src = i + Math.floor(f.t / 2), passing = src <= 7
          return (
            <g key={i} transform={`translate(40,${34 + i * 44})`}>
              <text x={-34} y={22} fontSize={11} fill={C.dim}>row {i}</text>
              <rect width={150} height={34} rx={6} fill={C.idle} stroke={opt && passing ? C.psum : C.edge} />
              <text x={10} y={21} fontSize={11} fill={C.dim}>acc</text>
              <text x={46} y={22} fontSize={12} fill={opt && passing ? C.psum : C.mac}>{opt && passing ? `sum of row ${src}` : 'next tile'}</text>
              {!opt && (
                <g transform="translate(180,0)">
                  <rect width={150} height={34} rx={6} fill="#2a2440" stroke={passing ? C.out : C.edge} />
                  <text x={10} y={21} fontSize={11} fill={C.dim}>res</text>
                  {passing && <text x={46} y={22} fontSize={12} fill={C.out}>{`sum of row ${src}`}</text>}
                </g>
              )}
            </g>
          )
        })}
        <text x={40} y={394} fontSize={11} fill={C.dim}>↑ out of the top edge, to the rescalers (one row of sums every 2 cycles)</text>
      </Fig>
      <Player f={f} label={`cycle ${f.t}`} />
      <div className="flex flex-wrap gap-2">
        <Stat k="extra flip-flops per PE" v={opt ? 'none' : '25 (res + valid)'} tone={opt ? C.mac : C.hot} />
        <Stat k="for the 64 PEs" v={opt ? '0' : '1,600'} tone={opt ? C.mac : C.hot} />
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------- the output side
export function OutDemo() {
  const [stall, setStall] = useState('none')
  const T = 24
  const f = useFrames(T, stall, 3)
  const paused = (c: number) => stall === 'pause' && c >= 8 && c < 12
  // a read issued in cycle c lands in the output register at the end of c + 1 (one SRAM cycle)
  // base (output_side.v): read only with nothing in flight and the register free by the end of
  //   the cycle -> one word every 2 cycles
  // optimized: read while fewer than 2 words are held or in flight; a skid register takes the
  //   word that lands while the register is still full -> one word every cycle
  const sim = (skid: boolean) => {
    const sent: number[] = []
    let w = 0, reg = -1, sk = -1, inf = -1
    for (let c = 0; c < T; c++) {
      const tr = reg >= 0 && !paused(c)
      const occ = (reg >= 0 ? 1 : 0) + (sk >= 0 ? 1 : 0) + (inf >= 0 ? 1 : 0) - (tr ? 1 : 0)
      const issue = skid ? occ < 2 : (reg < 0 || tr) && inf < 0
      if (tr) { sent.push(c); reg = -1 }
      if (reg < 0 && sk >= 0) { reg = sk; sk = -1 }
      if (inf >= 0) { if (reg < 0) reg = inf; else sk = inf; inf = -1 }
      if (issue) inf = w++
    }
    return sent
  }
  const base = useMemo(() => sim(false), [stall]) // eslint-disable-line react-hooks/exhaustive-deps
  const opt = useMemo(() => sim(true), [stall]) // eslint-disable-line react-hooks/exhaustive-deps
  const lane = (sent: number[], y: number, name: string) => (
    <g transform={`translate(0,${y})`}>
      <text x={0} y={12} fontSize={11.5} fill={C.text}>{name}</text>
      {Array.from({ length: T }, (_, c) => {
        const k = sent.indexOf(c)
        return (
          <g key={c} transform={`translate(${c * 27},20)`} opacity={c <= f.t ? 1 : 0.25}>
            <rect width={24} height={24} rx={4} fill={k >= 0 ? C.out : paused(c) ? '#3b1d2a' : C.idle} />
            {k >= 0 && <text x={12} y={16} textAnchor="middle" fontSize={10} fill="#0a0f1f">w{k}</text>}
          </g>
        )
      })}
      <text x={0} y={60} fontSize={11} fill={C.dim}>{`${sent.filter((c) => c <= f.t).length} words sent by cycle ${f.t}`}</text>
    </g>
  )
  return (
    <div className="flex flex-col gap-3">
      <Toggle value={stall} onChange={setStall} options={[{ id: 'none', label: 'Host always ready' }, { id: 'pause', label: 'Host pauses at cycles 8–11' }]} />
      <Fig w={660} h={150} label="Output words per cycle">
        {lane(base, 0, 'base: read, wait for the word, send: one word every 2 cycles')}
        {lane(opt, 76, 'optimized: a read every cycle, a skid register catches the word when the host pauses')}
      </Fig>
      <Player f={f} label={`cycle ${f.t}`} />
    </div>
  )
}

// ---------------------------------------------------------------------------- the memories
export function MemDemo() {
  const [m, setM] = useState('opt')
  const opt = m === 'opt'
  const macro = (x: number, y: number, w: number, title: string, kb: string, parts: [string, number, string][]) => (
    <g transform={`translate(${x},${y})`}>
      <text x={0} y={-6} fontSize={11.5} fill={C.text}>{title} <tspan fill={C.dim}>{kb}</tspan></text>
      {(() => {
        let yy = 0
        return parts.map(([t, h, c], k) => {
          const r = <g key={k}><rect y={yy} width={w} height={h} fill={c} stroke="#0d1229" /><text x={8} y={yy + Math.min(h, 30) / 2 + 4} fontSize={11} fill={C.text}>{t}</text></g>
          yy += h
          return r
        })
      })()}
    </g>
  )
  return (
    <div className="flex flex-col gap-3">
      <Toggle value={m} onChange={setM} options={[{ id: 'base', label: 'Base: 4 macros, 6 KB' }, { id: 'opt', label: 'Optimized: 3 macros, 3 KB' }]} />
      <Fig w={660} h={300} label="SRAM macros">
        {!opt ? <>
          {macro(0, 24, 150, 'image RAM bank 0', '2 KB', [['even rows 0, 2 … 62', 256, '#1d3c5c']])}
          {macro(165, 24, 150, 'image RAM bank 1', '2 KB', [['odd rows 1, 3 … 63', 256, '#1d3c5c']])}
          {macro(345, 24, 140, 'out RAM bank 0', '1 KB', [['output ring', 64, '#3b2a4a'], ['kernel', 16, '#4a3a1d'], ['free', 48, '#1b2147']])}
          {macro(500, 24, 140, 'out RAM bank 1', '1 KB', [['output ring', 64, '#3b2a4a'], ['kernel', 16, '#4a3a1d'], ['free', 48, '#1b2147']])}
        </> : <>
          {macro(0, 24, 150, 'image RAM bank 0', '1 KB', [['ring: 12 even slots', 96, '#1d3c5c'], ['kernel copy', 32, '#4a3a1d']])}
          {macro(165, 24, 150, 'image RAM bank 1', '1 KB', [['ring: 12 odd slots', 96, '#1d3c5c'], ['kernel copy', 32, '#4a3a1d']])}
          {macro(345, 24, 140, 'out RAM', '1 KB', [['16 output row slots', 128, '#3b2a4a']])}
        </>}
        <text x={0} y={292} fontSize={11} fill={C.dim}>Heights are to scale (1 KB = 128 units). A macro is far larger than the logic around it.</text>
      </Fig>
      <div className="flex flex-wrap gap-2">
        <Stat k="SRAM" v={opt ? '3 KB' : '6 KB'} tone={opt ? C.mac : undefined} />
        <Stat k="macro area (handout table)" v={opt ? '≈ 0.57 mm²' : '≈ 0.94 mm²'} tone={opt ? C.mac : undefined} />
        <Stat k="utilization after the flow" v={opt ? '33.0 %' : '42.8 %'} tone={opt ? C.mac : undefined} />
        <Stat k="power (typical corner)" v={opt ? '20.6 mW' : '26.6 mW'} tone={opt ? C.mac : undefined} />
      </div>
    </div>
  )
}
