// The memory view: how each unit puts data into the two RAMs and takes it out, with the
// memory itself drawn the way it is laid out, this cycle's reads and writes on it, and
// every case the unit handles (each with a jump to a cycle where it happens).
import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { findLine } from '../data/repo'
import { D } from '../designs/active'
import { caseKey, findCases, type Case } from '../memory/cases'
import { historyOf, lastAddr, lastWrite, writtenBefore, type History } from '../memory/history'
import { BUFFER_WORDS, byteOf, pixelLoc, weightLoc, type Access, type Unit } from '../memory/layout'
import { macroOf, type MemoryDesign } from '../memory/types'
import type { Snapshot } from '../sim/engine'
import type { OutJob } from '../memory/types'
import { useApp, useSnap, type MemUnit } from '../store'
import { ZoomSvg } from '../ui/ZoomSvg'
import { b4, Bytes, mask4, Section, Sig } from './MemParts'

/** The memory map of the design on screen (only designs with a memory view open this file). */
const M = (D.MEMORY as MemoryDesign).map

const BASE_UNITS: { id: MemUnit; n: number; title: string; sub: string; color: string }[] = [
  { id: 'input', n: 1, title: 'Input side', sub: 'host → Image RAM and the kernel area', color: '#e7a83c' },
  { id: 'feeder', n: 2, title: 'Pixel feeders', sub: 'Image RAM → the array, row by row', color: '#45c4e6' },
  { id: 'weight', n: 3, title: 'Weight feeder', sub: 'kernel area → the array, from the top', color: '#a78bfa' },
  { id: 'writer', n: 4, title: 'Output writer', sub: 'tile rows → the output buffer', color: '#5fcf8c' },
  { id: 'output', n: 5, title: 'Output side', sub: 'output buffer → out_data', color: '#d46ba8' },
]
const UNITS = BASE_UNITS.map((u) => ({ ...u, title: M.unitText?.[u.id]?.title ?? u.title, sub: M.unitText?.[u.id]?.sub ?? u.sub }))
const ROWS = M.rows
const KRAM = ROWS?.kernelRam ?? 'out'
const pLoc = ROWS?.pixelLoc ?? pixelLoc
const mac = (s: Snapshot, ram: 'img' | 'out', bank: number) => macroOf(M, s, ram, bank)
const unitColor = (u: Unit) => UNITS.find((x) => x.id === u)!.color
const FEEDER_COLORS = ['#45c4e6', '#7dd3fc', '#38bdf8', '#22d3ee', '#a5f3fc', '#67e8f9', '#0ea5e9', '#06b6d4']

const shade = (v: number) => `hsl(226, 22%, ${10 + (v / 255) * 72}%)`
const ink = (v: number) => (v > 150 ? '#0a0f1f' : '#c9d0ee')
const mono = (size: number, weight = 400): React.CSSProperties => ({ fontSize: size, fontWeight: weight, fontFamily: 'IBM Plex Mono, monospace' })

// geometry of the three memory panels
const IC = 16, IL = 104, IT = 76          // image RAM: cell, left labels, top labels
const KC = 26                             // kernel area: cell
const OC = 16                             // output image: cell

type Tip = { x: number; y: number; lines: string[] } | null

export function MemoryView() {
  const engine = useApp((s) => s.engine)
  const unit = useApp((s) => s.memUnit)
  const feeder = useApp((s) => s.memFeeder)
  const cycle = useApp((s) => s.cycle)
  const snap = useSnap()
  const hist = useMemo(() => historyOf(engine, M), [engine])
  const found = useMemo(() => findCases(engine, M.CASES), [engine])
  const [tip, setTip] = useState<Tip>(null)
  const job = engine.test.jobs[engine.jobAtCycle(cycle)]
  const N = snap.sig.n || job.N
  const K = snap.st.ctrl.k || job.K
  const J = M.outJob(snap)
  const Wout = J.wout || Math.max(1, job.N - job.K + 1)
  const acc = M.traffic(snap)
  const kb = M.kernelBase(snap, unit === 'input' ? 'load' : 'compute')
  const written = useMemo(() => writtenBefore(hist, cycle), [hist, cycle])
  const wordIn = useMemo(() => slotWords(hist, cycle), [hist, cycle])
  const G = Math.min(64, N + 8)
  const pp: PanelProps = { snap, written, acc, unit, hist, cycle, setTip }

  // the scene: the subject, the unit, the memory (or the other way round for readers)
  const imgW = IL + G * IC + 20, imgH = IT + G * IC + 20
  const kerW = Math.max(330, 70 + K * KC + 20), kerH = 92 + K * KC + 20
  const oiW = Math.max(470, 60 + Wout * OC + 20), oiH = 92 + Wout * OC + 20
  const kerList = M.kernelAddrs?.(K, kb, snap)
  const kerRows = kerList ? kerList.length : Math.max(1, Math.ceil((K * K) / 8))
  const kLo = kerList ? kerList[0] : kb, kHi = kerList ? kerList[kerList.length - 1] : kb + kerRows - 1
  const dumpImg = { w: DUMP_W, h: dumpH(DUMP_ROWS) }, dumpKer = { w: DUMP_W, h: dumpH(Math.min(DUMP_ROWS, kerRows)) }
  const src = sourceSize(job.N, job.K)
  const centre = (ram: 'img' | 'out', lo: number, hi: number) => {
    const now = acc.find((a) => a.unit === unit && a.ram === ram && a.addr >= lo && a.addr <= hi)
    return now?.addr ?? lastAddr(hist, unit, ram, lo, hi, cycle) ?? lo
  }
  const imgAddrs = useMemo(() => { const a: number[] = []; for (let r2 = 0; r2 < Math.ceil(N / 2); r2++) for (let w = 0; w < Math.ceil(N / 4); w++) a.push(r2 * 16 + w); return a }, [N])
  const imgHi = ROWS ? (ROWS.imgHi ?? 191) : 511
  const imgDump = <MemDump key="dimg" {...pp} ram="img" lo={0} hi={imgHi} addrs={ROWS ? ROWS.imgAddrs(N) : imgAddrs} centre={centre('img', 0, imgHi)} rows={DUMP_ROWS}
    title="Image RAM, word by word" meaning={(b, a) => (ROWS ? ringMeaning(b, a, N, snap) : imgMeaning(b, a, N))} />
  const kerDump = <MemDump key="dker" {...pp} ram={KRAM} lo={kLo} hi={kHi} addrs={kerList} centre={centre(KRAM, kLo, kHi)} rows={Math.min(DUMP_ROWS, kerRows)}
    title={`Kernel area (${KRAM === 'img' ? 'image' : 'output'} RAM), word by word`} meaning={(b, a) => (M.kernelMeaning ?? kerMeaning)(b, a, K, kb)} />
  const bufHi = ROWS ? 255 : 127
  const bufDump = <MemDump key="dbuf" {...pp} ram="out" lo={0} hi={bufHi} centre={centre('out', 0, bufHi)} rows={DUMP_ROWS}
    title="Output buffer (output RAM), word by word" meaning={(b, a) => (ROWS ? (ROWS.outMeaning ?? slotMeaning)(b, a, Wout, snap) : bufMeaning(b, a, wordIn))} />
  const unitBlock = <UnitBlock key="unit" unit={unit} snap={snap} feeder={feeder} />
  type Part = { el: React.ReactNode; w: number; h: number }
  const U: Part = { el: unitBlock, w: UNIT_W, h: UNIT_H[unit] }
  let parts: Part[] = [], arrows: string[] = []
  switch (unit) {
    case 'input':
      parts = [{ el: <SourcePanel key="src" job={job} snap={snap} />, ...src }, U,
        { el: <g key="dumps">{imgDump}<g transform={`translate(0,${dumpImg.h + 30})`}>{kerDump}</g></g>, w: DUMP_W, h: dumpImg.h + 30 + dumpKer.h }]
      arrows = ['in_data, in_valid →\n← in_ready', 'port 0: ia_* / ib_* (image)\nk_wr_* (kernel area)']
      break
    case 'feeder':
      parts = [{ el: imgDump, ...dumpImg }, U, { el: <ImagePanel key="img" {...pp} N={N} G={G} feeder={feeder} />, w: imgW, h: imgH }]
      arrows = ['dout of port 0 (feeders 0–3)\nand port 1 (feeders 4–7)', 'feeder_px: one pixel\nper array row']
      break
    case 'weight':
      parts = [{ el: kerDump, ...dumpKer }, U, { el: <KernelPanel key="ker" {...pp} K={K} kb={kb} />, w: kerW, h: kerH }]
      arrows = ['dout1 (port 1)', 'tok_w + control bits\n→ top row of the array']
      break
    case 'writer':
      parts = [{ el: ROWS ? <OutRowsPanel key="oi" {...pp} Wout={Wout} /> : <OutImagePanel key="oi" {...pp} Wout={Wout} J={J} />, w: oiW, h: oiH }, U, { el: bufDump, ...dumpImg }]
      arrows = ['row_pixels: a tile row\nfrom the rescalers', 'port 0: wa_* (channel A)\nwb_* (channel B)']
      break
    case 'output':
      parts = [{ el: bufDump, ...dumpImg }, U, { el: ROWS ? <OutRowsPanel key="oi" {...pp} Wout={Wout} /> : <OutImagePanel key="oi" {...pp} Wout={Wout} J={J} />, w: oiW, h: oiH }]
      arrows = ['dout1 (port 1)', 'out_data, out_valid →\n← out_ready (the host)']
      break
  }
  arrows = M.unitText?.[unit]?.arrows ?? arrows
  const GAP = 120
  const xs: number[] = []
  parts.reduce((x, p) => { xs.push(x); return x + p.w + GAP }, 0)
  const box = { x: -24, y: -24, w: xs[xs.length - 1] + parts[parts.length - 1].w + 48, h: Math.max(...parts.map((p) => p.h)) + 48 }

  const cases = M.CASES.filter((c) => c.unit === unit)
  const now = cases.filter((c) => c.active(snap))
  const u = UNITS.find((x) => x.id === unit)!

  return (
    <div className="substrate flex h-full min-h-0">
      {/* the five memory users, in data order */}
      <nav className="flex w-[232px] shrink-0 flex-col gap-1.5 overflow-y-auto border-r border-sub-800 bg-sub-950/80 p-3">
        <p className="mb-1 text-[11.5px] leading-snug text-sub-400">How data moves through the two RAMs. Pick a unit; step the cycles below.</p>
        {M.note && <p className="mb-1 rounded-md border border-sub-800 p-2 text-[11px] leading-snug text-sub-300">{M.note}</p>}
        {UNITS.map((x) => (
          <button key={x.id} onClick={() => useApp.getState().set({ memUnit: x.id })} aria-pressed={unit === x.id}
            className={`rounded-lg border px-3 py-2 text-left ${unit === x.id ? 'border-sub-400 bg-sub-850' : 'border-sub-800 hover:border-sub-600'}`}>
            <div className="flex items-center gap-2">
              <span className="flex h-5 w-5 items-center justify-center rounded-full font-mono text-[11px] font-semibold text-sub-950" style={{ background: x.color }}>{x.n}</span>
              <span className="text-[13px] font-semibold text-sub-100">{x.title}</span>
              {hist.activity[x.id][cycle] > 0 && <span className="ml-auto h-2 w-2 rounded-full" style={{ background: x.color }} title="busy this cycle" />}
            </div>
            <div className="mt-0.5 pl-7 text-[11.5px] leading-snug text-sub-400">{x.sub}</div>
          </button>
        ))}
        {unit === 'feeder' && (
          <label className="mt-2 flex items-center gap-2 px-1 text-[12px] text-sub-300">
            Show
            <select value={feeder ?? 'all'} onChange={(e) => useApp.getState().set({ memFeeder: e.target.value === 'all' ? null : +e.target.value })}
              className="rounded border border-sub-700 bg-sub-950 px-1 py-0.5 font-mono text-sub-100">
              <option value="all">all 8 feeders</option>
              {Array.from({ length: 8 }, (_, f) => <option key={f} value={f}>feeder {f} (array row {f})</option>)}
            </select>
          </label>
        )}
        <div className="mt-3 rounded-md border border-sub-800 p-2 text-[11px] leading-snug text-sub-400">
          Each scene reads left to right: <span className="text-sub-200">where the data comes from</span>, <span className="text-sub-200">the unit</span> (its signals and the registers that matter),
          and <span className="text-sub-200">where it goes</span>. Memories are shown word by word with their addresses.
        </div>
      </nav>

      {/* the scene */}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="border-b border-sub-800 bg-sub-950/80 px-4 py-2">
          <p className="text-[13px] leading-snug text-sub-100">
            <span className="mr-2 whitespace-nowrap font-semibold" style={{ color: u.color }}>{u.title}, cycle {cycle}:</span>
            {now.length ? now.map((c) => c.title).join(' · ') : idleReason(unit, snap)}
          </p>
        </div>
        <div className="relative min-h-0 flex-1">
          <ZoomSvg key={unit} box={box} maxIn={8} onBackground={() => setTip(null)}
            defs={<>
              <pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill="#0f1530" /><line x1="0" y1="0" x2="0" y2="6" stroke="#26315f" strokeWidth="2" /></pattern>
              <marker id="mv-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill={u.color} /></marker>
            </>}>
            {parts.map((p, i) => <g key={i} transform={`translate(${xs[i]},0)`}>{p.el}</g>)}
            {arrows.map((t, i) => <FlowArrow key={i} x1={xs[i] + parts[i].w + 8} x2={xs[i + 1] - 8} y={150} text={t} color={u.color} />)}
          </ZoomSvg>
          {tip && createPortal(
            <div className="pointer-events-none fixed z-[1000] max-w-[300px] rounded-md border border-sub-700 bg-sub-900/97 px-2.5 py-1.5 font-mono text-[11px] leading-snug text-sub-200 shadow-xl"
              style={{ left: Math.min(tip.x + 14, window.innerWidth - 310), top: tip.y + 12 }}>
              {tip.lines.map((l, i) => <div key={i} className={i === 0 ? 'text-sub-100' : ''}>{l}</div>)}
            </div>, document.body)}
        </div>
        <ActivityStrip activity={hist.activity[unit]} cycle={cycle} color={u.color} />
      </div>

      {/* the cases this unit handles */}
      <aside className="flex w-[330px] shrink-0 flex-col overflow-y-auto border-l border-sub-800 bg-sub-950/80">
        <div className="px-3 py-2">
          <h3 className="text-[13px] font-semibold text-sub-100">Cases this unit handles</h3>
          <p className="text-[11.5px] text-sub-400">Lit: happening now. "Show me" jumps to the next cycle where it happens.</p>
        </div>
        <ul className="flex flex-col gap-1.5 px-3 pb-4">
          {cases.map((c) => <CaseItem key={c.id} c={c} on={now.includes(c)} f={found.get(caseKey(c))!} cycle={cycle} color={u.color} />)}
        </ul>
      </aside>
    </div>
  )
}

function idleReason(unit: MemUnit, s: Snapshot): string {
  const g = s.sig, active = M.io(s).outActive
  const own = M.idle?.(unit, s)
  if (own) return own
  switch (unit) {
    case 'input': return g.load_kernel || g.load_image ? 'waiting for the next word' : 'idle: no kernel or image is being loaded'
    case 'feeder': return active ? 'no pixel command this cycle' : 'idle: the array is not computing'
    case 'weight': return s.st.ctrl.cmd_mac ? 'idle' : 'idle: no MAC command this cycle'
    case 'writer': return active ? 'no tile row arrives this cycle' : 'idle: no results yet'
    case 'output': return active ? 'nothing to read or send this cycle' : 'idle: the job is not computing'
  }
}

// ---------------------------------------------------------------------------- the image RAM
interface PanelProps { snap: Snapshot; written: Map<string, number>; acc: Access[]; unit: MemUnit; hist: History; cycle: number; setTip: (t: Tip) => void }

function ImagePanel({ N, G, snap, written, acc, unit, feeder, hist, cycle, setTip }: PanelProps & { N: number; G: number; feeder: number | null }) {
  const rows = []
  for (let R = 0; R < G; R++) {
    const vals: number[] = [], wr: number[] = []
    for (let C = 0; C < G; C++) {
      const L = pLoc(R, C)
      const held = !ROWS || ROWS.imgRowOf(L.bank, L.addr, snap) === R
      vals.push(held ? byteOf(mac(snap, 'img', L.bank).mem[L.addr], L.byte) : -1)
      wr.push(held ? ((written.get(`img:${L.bank}:${L.addr}`) ?? 0) >> L.byte) & 1 : 0)
    }
    rows.push(<ImgRow key={R} R={R} N={N} G={G} vals={vals.join(',')} wr={wr.join('')} />)
  }
  const mine = acc.filter((a) => a.ram === 'img' && (unit !== 'feeder' || feeder === null || a.feeders?.includes(feeder) || a.unit !== 'feeder'))
  const hover = (e: React.PointerEvent<SVGRectElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const C = Math.floor(((e.clientX - r.left) / r.width) * G), R = Math.floor(((e.clientY - r.top) / r.height) * G)
    if (R < 0 || C < 0 || R >= G || C >= G) return setTip(null)
    const L = pLoc(R, C)
    const v = byteOf(mac(snap, 'img', L.bank).mem[L.addr], L.byte)
    const w = lastWrite(hist, 'img', L.bank, L.addr, L.byte, cycle)
    const there = ROWS ? ROWS.imgRowOf(L.bank, L.addr, snap) : R
    setTip({ x: e.clientX, y: e.clientY, lines: [
      there !== R ? `(${R}, ${C}): not in the ring now (its slot ${there < 0 ? 'is free' : `holds row ${there}`})` : R < N && C < N ? `pixel (${R}, ${C}) = ${v}` : `(${R}, ${C}): outside the ${N} × ${N} image`,
      `bank ${L.bank}, address ${L.addr}, byte ${L.byte}  (word ${L.addr & 15} of row ${R})`,
      w ? `written by the input side (${w.who}) at cycle ${w.cycle}` : 'not written yet in this run',
    ] })
  }
  return (
    <g>
      <text x={0} y={14} style={mono(13, 600)} fill="var(--color-sub-100)">Image RAM</text>
      <Lines y={32} lines={ROWS?.imgText ?? ['2 macros (banks) × 512 words of 4 pixels, row-aligned:', 'row R → bank R mod 2, 16 words per row;', 'pixel (R, C) → address (R/2)·16 + C/4, byte C mod 4.']} />
      <g transform={`translate(${IL},${IT})`}>
        {rows}
        {/* word boundaries (4 pixels) */}
        {Array.from({ length: G / 4 + 1 }, (_, k) => <line key={k} x1={k * 4 * IC} y1={-6} x2={k * 4 * IC} y2={G * IC} stroke="#3a4679" strokeWidth={1.2} pointerEvents="none" />)}
        {Array.from({ length: Math.ceil(G / 4) }, (_, k) => <text key={k} x={k * 4 * IC + 2 * IC} y={-10} textAnchor="middle" style={mono(8.5)} fill="var(--color-sub-400)" pointerEvents="none">w{k}</text>)}
        <rect x={0} y={0} width={N * IC} height={N * IC} fill="none" stroke="#a7b0d6" strokeWidth={1.4} pointerEvents="none" />
        <rect x={0} y={0} width={G * IC} height={G * IC} fill="transparent" onPointerMove={hover} onPointerLeave={() => setTip(null)} />
        {/* this cycle's accesses */}
        {mine.map((a, i) => <ImgAccess key={i} a={a} G={G} snap={snap} />)}
        {unit === 'feeder' && !ROWS && <FeederMarks snap={snap} feeder={feeder} G={G} />}
      </g>
    </g>
  )
}

const ImgRow = memo(function ImgRow({ R, N, G, vals, wr }: { R: number; N: number; G: number; vals: string; wr: string }) {
  const vs = vals.split(',').map(Number)
  return (
    <g pointerEvents="none">
      <text x={-IL + 4} y={R * IC + 11.5} style={mono(8.5)} fill={R < N ? 'var(--color-sub-300)' : 'var(--color-sub-600)'}>
        {`R${R}`}<tspan dx={4} fill={R & 1 ? '#d46ba8' : '#45c4e6'}>{`b${R & 1}`}</tspan><tspan dx={4} fill="var(--color-sub-400)">{`@${pLoc(R, 0).addr}`}</tspan>
      </text>
      <rect x={-6} y={R * IC} width={4} height={IC} fill={R & 1 ? '#d46ba8' : '#45c4e6'} opacity={0.7} />
      {vs.map((v, C) => {
        const inside = R < N && C < N, w = wr[C] === '1'
        return (
          <g key={C}>
            <rect x={C * IC + 0.5} y={R * IC + 0.5} width={IC - 1} height={IC - 1} fill={v < 0 ? '#0c1126' : w ? shade(v) : inside ? '#141b3a' : 'url(#hatch)'} />
            {w && <text x={C * IC + IC / 2} y={R * IC + 10.5} textAnchor="middle" style={mono(5.6)} fill={ink(v)}>{v}</text>}
          </g>
        )
      })}
    </g>
  )
})

/** One access on the image RAM: its word outlined, the bytes written lit, a tag saying who. */
function ImgAccess({ a, G, snap }: { a: Access; G: number; snap: Snapshot }) {
  const R = ROWS ? ROWS.imgRowOf(a.bank, a.addr, snap) : ((a.addr >> 4) << 1) | a.bank, C0 = (a.addr & 15) * 4
  if (R < 0 || R >= G) return null
  const color = unitColor(a.unit)
  return (
    <g pointerEvents="none">
      {a.kind === 'write' && [0, 1, 2, 3].map((b) => ((a.mask! >> b) & 1) ? (
        <g key={b}>
          <rect x={(C0 + b) * IC + 1} y={R * IC + 1} width={IC - 2} height={IC - 2} fill={color} opacity={0.85} />
          <text x={(C0 + b) * IC + IC / 2} y={R * IC + 10.5} textAnchor="middle" style={mono(5.6, 600)} fill="#0a0f1f">{byteOf(a.data!, b)}</text>
        </g>
      ) : null)}
      <rect x={C0 * IC - 1} y={R * IC - 1} width={4 * IC + 2} height={IC + 2} fill="none" stroke={color} strokeWidth={2.4} strokeDasharray={a.kind === 'read' ? '4 2' : undefined} />
      <g transform={`translate(${(C0 + 4) * IC + 3},${R * IC + 1})`}>
        <rect width={a.who.length * 5.6 + 40} height={14} rx={3} fill="#0a0f1f" stroke={color} />
        <text x={4} y={10} style={mono(8.5)} fill={color}>{a.kind === 'write' ? 'W' : 'R'} p{a.port} · {a.who}</text>
      </g>
    </g>
  )
}

/** Where each feeder is: the pixel of its command this cycle (lane 0 needs a read). */
function FeederMarks({ snap, feeder, G }: { snap: Snapshot; feeder: number | null; G: number }) {
  const g = snap.sig
  return (
    <g pointerEvents="none">
      {Array.from({ length: 8 }, (_, f) => {
        if (feeder !== null && feeder !== f) return null
        if (!g.fd_cmd_shift[f]) return null
        const R = (g.fd_cmd_row[f] + f) & 127, C = g.fd_cmd_col[f]
        if (R >= G || C >= G) return null
        return (
          <g key={f}>
            <circle cx={C * IC + IC / 2} cy={R * IC + IC / 2} r={IC / 2 + 1.5} fill="none" stroke={FEEDER_COLORS[f]} strokeWidth={2} />
            <text x={C * IC - 2} y={R * IC + 4} textAnchor="end" style={mono(8, 600)} fill={FEEDER_COLORS[f]}>f{f}</text>
          </g>
        )
      })}
    </g>
  )
}

// ---------------------------------------------------------------------------- the kernel area
function KernelPanel({ K, kb, snap, written, acc, unit, hist, cycle, setTip }: PanelProps & { K: number; kb: number }) {
  const weightAt = (wi: number) => (M.weightLoc ? M.weightLoc(wi, K, kb) : weightLoc(wi, kb))
  const cells = []
  for (let wi = 0; wi < K * K; wi++) {
    const L = weightAt(wi)
    const v = byteOf(mac(snap, KRAM, L.bank).mem[L.addr], L.byte)
    const w = ((written.get(`${KRAM}:${L.bank}:${L.addr}`) ?? 0) >> L.byte) & 1
    const u = Math.floor(wi / K), vv = wi % K
    const lit = acc.some((a) => a.ram === KRAM && a.bank === L.bank && a.addr === L.addr)
    cells.push(
      <g key={wi} transform={`translate(${vv * KC},${u * KC})`}>
        <rect x={0.5} y={0.5} width={KC - 1} height={KC - 1} rx={2} fill={w ? shade(v) : '#141b3a'} stroke={L.bank ? '#d46ba855' : '#45c4e655'} />
        {lit && <rect x={1} y={1} width={KC - 2} height={KC - 2} rx={2} fill="none" stroke={acc.find((a) => a.ram === KRAM && a.bank === L.bank && a.addr === L.addr)!.unit === 'input' ? unitColor('input') : unitColor('weight')} strokeWidth={2.2} />}
        {w ? <text x={KC / 2} y={KC / 2 + 3} textAnchor="middle" style={mono(8)} fill={ink(v)}>{v}</text> : null}
        <text x={2} y={7} style={mono(5.5)} fill={w && v > 150 ? '#0a0f1f' : '#7d88b8'}>{wi}</text>
      </g>,
    )
  }
  const cur = unit === 'weight' && snap.st.ctrl.cmd_mac ? snap.st.ctrl.cmd_wi : -1
  const hover = (e: React.PointerEvent<SVGRectElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const vv = Math.floor(((e.clientX - r.left) / r.width) * K), u = Math.floor(((e.clientY - r.top) / r.height) * K)
    if (u < 0 || vv < 0 || u >= K || vv >= K) return setTip(null)
    const wi = u * K + vv, L = weightAt(wi)
    const w = lastWrite(hist, KRAM, L.bank, L.addr, L.byte, cycle)
    setTip({ x: e.clientX, y: e.clientY, lines: [
      `weight W[${u}][${vv}] (wi = ${wi}) = ${byteOf(mac(snap, KRAM, L.bank).mem[L.addr], L.byte)}`,
      `${M.weightLoc ? `kernel row ${u}` : `kernel word ${wi >> 2}`}: bank ${L.bank}, address ${L.addr}, byte ${L.byte}`,
      w ? `written by the input side at cycle ${w.cycle}` : 'not written yet in this run',
    ] })
  }
  return (
    <g>
      <text x={0} y={14} style={mono(13, 600)} fill="var(--color-sub-100)">Kernel area of the {KRAM === 'img' ? 'image' : 'output'} RAM</text>
      <Lines y={32} lines={M.kernelText?.(kb) ?? [`Addresses ${kb}–${kb + 31} of both banks.`, 'Weight wi = u·K + v → kernel word wi/4:', `bank (wi/4) mod 2, address ${kb} + wi/8, byte wi mod 4.`, 'Cell outline: its bank (cyan 0, pink 1).']} />
      <g transform={`translate(70,92)`}>
        {Array.from({ length: K }, (_, u) => <text key={u} x={-8} y={u * KC + KC / 2 + 3} textAnchor="end" style={mono(9)} fill="var(--color-sub-400)">u={u}</text>)}
        {cells}
        {cur >= 0 && cur < K * K && (
          <circle cx={(cur % K) * KC + KC / 2} cy={Math.floor(cur / K) * KC + KC / 2} r={KC / 2 + 2} fill="none" stroke="#f2f5ff" strokeWidth={2} pointerEvents="none" />
        )}
        <rect x={0} y={0} width={K * KC} height={K * KC} fill="transparent" onPointerMove={hover} onPointerLeave={() => setTip(null)} />
      </g>
    </g>
  )
}

// ---------------------------------------------------------------------------- the output image, as the buffer holds it
/** Which output word each buffer slot holds before cycle c (the last one written there). */
function slotWords(hist: History, cycle: number): Int32Array {
  const wordIn = new Int32Array(BUFFER_WORDS).fill(-1)
  for (const w of hist.writes) {
    if (w.cycle >= cycle) break
    if (w.ram === 'out' && w.addr < 128 && w.word !== undefined) wordIn[((w.addr & 127) << 1) | w.bank] = w.word
  }
  return wordIn
}


function OutImagePanel({ Wout, J, snap, written, acc, unit, hist, cycle, setTip }: PanelProps & { Wout: number; J: OutJob }) {
  const wordIn = useMemo(() => slotWords(hist, cycle), [hist, cycle])
  const { sent, ready } = J
  const cells = []
  for (let r = 0; r < Wout; r++) for (let c = 0; c < Wout; c++) {
    const q = r * Wout + c, w = J.base + (q >> 2), b = q & 3, slot = w % BUFFER_WORDS
    const here = wordIn[slot] === w
    const L = { bank: slot & 1, addr: slot >> 1 }
    const done = here && (((written.get(`out:${L.bank}:${L.addr}`) ?? 0) >> b) & 1)
    const v = byteOf(snap.st.out[L.bank].mem[L.addr], b)
    const gone = !here && w < sent
    cells.push(
      <g key={q} transform={`translate(${c * OC},${r * OC})`}>
        <rect x={0.5} y={0.5} width={OC - 1} height={OC - 1} fill={done ? shade(v) : gone ? '#0f1530' : '#141b3a'} opacity={w < sent ? 0.45 : 1} />
        {done ? <text x={OC / 2} y={10.5} textAnchor="middle" style={mono(5.6)} fill={ink(v)}>{v}</text> : null}
        {b === 0 && <line x1={0.5} y1={1} x2={0.5} y2={OC - 1} stroke={w < ready ? '#5fcf8c' : '#e7a83c'} strokeWidth={1.4} opacity={0.7} />}
      </g>,
    )
  }
  // this cycle: bytes written by the writer, the word read by the output side
  const lit: { q: number; color: string; dashed?: boolean; v?: number }[] = []
  for (const a of acc) {
    if (a.ram !== 'out' || a.addr >= 128) continue
    if (a.unit === 'writer') { const w = M.writeWord(a, snap) - J.base; for (let b = 0; b < 4; b++) if ((a.mask! >> b) & 1) lit.push({ q: 4 * w + b, color: unitColor('writer'), v: byteOf(a.data!, b) }) }
    if (a.unit === 'output') { const w = snap.st.os.next_word - J.base; for (let b = 0; b < 4; b++) lit.push({ q: 4 * w + b, color: unitColor('output'), dashed: true }) }
  }
  const tileOn = !!snap.sig.out_active && snap.sig.tile_r0 < Wout
  const hover = (e: React.PointerEvent<SVGRectElement>) => {
    const rr = e.currentTarget.getBoundingClientRect()
    const c = Math.floor(((e.clientX - rr.left) / rr.width) * Wout), r = Math.floor(((e.clientY - rr.top) / rr.height) * Wout)
    if (r < 0 || c < 0 || r >= Wout || c >= Wout) return setTip(null)
    const q = r * Wout + c, w = J.base + (q >> 2), slot = w % BUFFER_WORDS, L = { bank: slot & 1, addr: slot >> 1 }
    const here = wordIn[slot] === w
    const wr = here ? lastWrite(hist, 'out', L.bank, L.addr, q & 3, cycle) : undefined
    setTip({ x: e.clientX, y: e.clientY, lines: [
      `output pixel (${r}, ${c}): q = ${r}·${Wout} + ${c} = ${q}`,
      `word ${w} (byte ${q & 3}) → slot ${slot} = bank ${L.bank}, address ${L.addr}`,
      here ? `value ${byteOf(snap.st.out[L.bank].mem[L.addr], q & 3)}${w < sent ? ', already sent' : w < ready ? ', complete' : ''}` : w < sent ? 'sent; its slot now holds a later word' : 'not written yet',
      wr ? `written by the output writer (${wr.who}) at cycle ${wr.cycle}` : '',
    ].filter(Boolean) })
  }
  return (
    <g>
      <text x={0} y={14} style={mono(13, 600)} fill="var(--color-sub-100)">The output image, as the buffer holds it</text>
      <Lines y={32} lines={[`${Wout} × ${Wout} output pixels, packed row after row: pixel q = r·Wout + c`, 'is byte q mod 4 of output word q/4 (a tick marks each word start:', 'green = complete, amber = still being written). Outline: the current tile.']} />
      <g transform="translate(60,92)">
        {Array.from({ length: Wout }, (_, r) => <text key={r} x={-6} y={r * OC + 11} textAnchor="end" style={mono(8.5)} fill="var(--color-sub-400)">r{r}</text>)}
        <g pointerEvents="none">{cells}</g>
        {tileOn && <rect x={snap.sig.tile_c0 * OC} y={snap.sig.tile_r0 * OC} width={Math.min(8, Wout - snap.sig.tile_c0) * OC} height={Math.min(8, Wout - snap.sig.tile_r0) * OC}
          fill="none" stroke="#f2f5ff" strokeWidth={1.6} strokeDasharray="5 3" pointerEvents="none" />}
        {lit.filter((x) => x.q >= 0 && x.q < Wout * Wout).map((x, i) => {
          const r = Math.floor(x.q / Wout), c = x.q % Wout
          return (
            <g key={i} pointerEvents="none">
              {x.dashed ? <rect x={c * OC} y={r * OC} width={OC} height={OC} fill="none" stroke={x.color} strokeWidth={2} strokeDasharray="3 2" />
                : <><rect x={c * OC + 1} y={r * OC + 1} width={OC - 2} height={OC - 2} fill={x.color} />
                  <text x={c * OC + OC / 2} y={r * OC + 10.5} textAnchor="middle" style={mono(5.6, 600)} fill="#0a0f1f">{x.v}</text></>}
            </g>
          )
        })}
        <rect x={0} y={0} width={Wout * OC} height={Wout * OC} fill="transparent" onPointerMove={hover} onPointerLeave={() => setTip(null)} />
      </g>
    </g>
  )
}

// ---------------------------------------------------------------------------- the output image, row slots
/** The output image of a design with output row slots (RowLayout): each row lives in its slot until read. */
function OutRowsPanel({ Wout, snap, written, acc, hist, cycle, setTip }: PanelProps & { Wout: number }) {
  const rows = ROWS!
  const { ready, read } = rows.outProgress(snap)
  const cells = []
  for (let r = 0; r < Wout; r++) for (let c = 0; c < Wout; c++) {
    const L = rows.outPixelLoc(r, c, snap)
    const here = rows.outRowOf(L.bank, L.addr, snap) === r
    const done = here && (((written.get(`out:${L.bank}:${L.addr}`) ?? 0) >> L.byte) & 1)
    const v = byteOf(mac(snap, 'out', L.bank).mem[L.addr], L.byte)
    cells.push(
      <g key={r * Wout + c} transform={`translate(${c * OC},${r * OC})`}>
        <rect x={0.5} y={0.5} width={OC - 1} height={OC - 1} fill={done ? shade(v) : r < read ? '#0f1530' : '#141b3a'} opacity={r < read ? 0.45 : 1} />
        {done ? <text x={OC / 2} y={10.5} textAnchor="middle" style={mono(5.6)} fill={ink(v)}>{v}</text> : null}
      </g>,
    )
  }
  const lit: { r: number; c: number; color: string; dashed?: boolean; v?: number }[] = []
  for (const a of acc) {
    if (a.ram !== 'out') continue
    const r0 = rows.outRowOf(a.bank, a.addr, snap), c0 = (a.addr & 15) * 4
    if (r0 < 0) continue
    for (let b = 0; b < 4; b++) {
      const at = rows.outByteAt ? rows.outByteAt(a.bank, a.addr, b, snap) : { r: r0, c: c0 + b }
      if (!at) continue
      const { r, c } = at
      if (a.unit === 'writer' && (a.mask! >> b) & 1) lit.push({ r, c, color: unitColor('writer'), v: byteOf(a.data!, b) })
      if (a.unit === 'output') lit.push({ r, c, color: unitColor('output'), dashed: true })
    }
  }
  const hover = (e: React.PointerEvent<SVGRectElement>) => {
    const rr = e.currentTarget.getBoundingClientRect()
    const c = Math.floor(((e.clientX - rr.left) / rr.width) * Wout), r = Math.floor(((e.clientY - rr.top) / rr.height) * Wout)
    if (r < 0 || c < 0 || r >= Wout || c >= Wout) return setTip(null)
    const L = rows.outPixelLoc(r, c, snap), there = rows.outRowOf(L.bank, L.addr, snap)
    const wr = there === r ? lastWrite(hist, 'out', L.bank, L.addr, L.byte, cycle) : undefined
    setTip({ x: e.clientX, y: e.clientY, lines: [
      `output pixel (${r}, ${c})`,
      `address ${L.addr}, byte ${L.byte} (${rows.outWhere ? rows.outWhere(L) : `slot ${L.addr >> 4}, word ${L.addr & 15}`})`,
      there === r ? `value ${byteOf(mac(snap, 'out', L.bank).mem[L.addr], L.byte)}${r < read ? ', already read' : r < ready ? ', row complete' : ''}` : r < read ? 'read; its slot now holds a later row' : 'not written yet',
      wr ? `written by the output writer at cycle ${wr.cycle}` : '',
    ].filter(Boolean) })
  }
  return (
    <g>
      <text x={0} y={14} style={mono(13, 600)} fill="var(--color-sub-100)">The output image, as the buffer holds it</text>
      <Lines y={32} lines={rows.outText} />
      <g transform="translate(60,92)">
        {Array.from({ length: Wout }, (_, r) => <text key={r} x={-6} y={r * OC + 11} textAnchor="end" style={mono(8.5)} fill={r < ready ? '#5fcf8c' : 'var(--color-sub-400)'}>r{r}</text>)}
        <g pointerEvents="none">{cells}</g>
        {lit.filter((x) => x.r < Wout && x.c < Wout).map((x, i) => (
          <g key={i} pointerEvents="none">
            {x.dashed ? <rect x={x.c * OC} y={x.r * OC} width={OC} height={OC} fill="none" stroke={x.color} strokeWidth={2} strokeDasharray="3 2" />
              : <><rect x={x.c * OC + 1} y={x.r * OC + 1} width={OC - 2} height={OC - 2} fill={x.color} />
                <text x={x.c * OC + OC / 2} y={x.r * OC + 10.5} textAnchor="middle" style={mono(5.6, 600)} fill="#0a0f1f">{x.v}</text></>}
          </g>
        ))}
        <rect x={0} y={0} width={Wout * OC} height={Wout * OC} fill="transparent" onPointerMove={hover} onPointerLeave={() => setTip(null)} />
      </g>
    </g>
  )
}

const ringMeaning = (bank: number, addr: number, N: number, s: Snapshot) => {
  const R = ROWS!.imgRowOf(bank, addr, s), C = (addr & 15) * 4
  return R < 0 ? `slot ${((addr >> 4) << 1) | bank}: free` : R < N && C < N ? `row ${R}, px ${C}–${Math.min(C + 3, N - 1)}` : `row ${R}, past the image`
}
const slotMeaning = (bank: number, addr: number, Wout: number, s: Snapshot) => {
  const r = ROWS!.outRowOf(bank, addr, s), c = (addr & 15) * 4
  return r < 0 ? `slot ${addr >> 4}: free` : c < Wout ? `row ${r}, px ${c}–${Math.min(c + 3, Wout - 1)}` : `row ${r}, unused`
}

// ---------------------------------------------------------------------------- memory, word by word
const DUMP_W = 430, DUMP_ROWS = 20, DR = 22, DC = 24
const dumpH = (rows: number) => 64 + rows * DR + 26

const imgMeaning = (bank: number, addr: number, N: number) => {
  const R = ((addr >> 4) << 1) | bank, C = (addr & 15) * 4
  return R < N && C < N ? `row ${R}, px ${C}–${Math.min(C + 3, N - 1)}` : 'outside image'
}
const kerMeaning = (bank: number, addr: number, K: number, kb: number) => {
  const w = ((addr - kb) << 1) | bank
  return w * 4 < K * K ? `wi ${w * 4}–${Math.min(w * 4 + 3, K * K - 1)}` : 'unused'
}
const bufMeaning = (bank: number, addr: number, wordIn: Int32Array) => {
  const w = wordIn[((addr & 127) << 1) | bank]
  return w >= 0 ? `word ${w} (q ${4 * w}–${4 * w + 3})` : 'empty'
}

/** A window of a RAM, one address per row: bank 0 and bank 1 words, byte by byte, with what each word holds. */
function MemDump({ ram, lo, hi, addrs, centre, rows, title, meaning, snap, written, acc, hist, cycle, setTip }: PanelProps & {
  ram: 'img' | 'out'; lo: number; hi: number; centre: number; rows: number; title: string; meaning: (bank: number, addr: number) => string
  /** the addresses worth listing (default: all of lo..hi) */
  addrs?: number[]
}) {
  const list = addrs ?? Array.from({ length: hi - lo + 1 }, (_, i) => lo + i)
  let ci = list.findIndex((a) => a >= centre)
  if (ci < 0) ci = list.length - 1
  const s0 = Math.max(0, Math.min(list.length - rows, ci - Math.floor(rows / 2)))
  const shown = list.slice(s0, s0 + rows)
  rows = shown.length
  const rowOf = new Map(shown.map((a, i) => [a, i]))
  const start = shown[0] ?? lo
  const banks = ram === 'out' && ROWS ? Array.from({ length: ROWS.outBanks }, (_, b) => b) : [0, 1]
  const here = acc.filter((a) => a.ram === ram && rowOf.has(a.addr))
  const bx = (bank: number) => 58 + bank * 186
  return (
    <g>
      <text x={0} y={14} style={mono(13, 600)} fill="var(--color-sub-100)">{title}</text>
      <text x={0} y={30} style={mono(10)} fill="var(--color-sub-400)">Addresses {start}–{shown[rows - 1] ?? start}{addrs ? ' (only those the job uses)' : ` of ${lo}–${hi}`}; the window follows this unit.</text>
      {banks.map((b) => (
        <g key={b}>
          <text x={bx(b)} y={52} style={mono(10.5, 600)} fill={b ? '#d46ba8' : '#45c4e6'}>bank {b}</text>
          {[0, 1, 2, 3].map((k) => <text key={k} x={bx(b) + k * DC + DC / 2} y={64} textAnchor="middle" style={mono(8)} fill="var(--color-sub-500)">b{k}</text>)}
        </g>
      ))}
      <text x={0} y={64} style={mono(8.5)} fill="var(--color-sub-500)">address</text>
      {s0 > 0 && <text x={0} y={76} style={mono(9)} fill="var(--color-sub-500)">⋮</text>}
      {shown.map((addr, i) => {
        const y = 72 + i * DR
        const jump = i > 0 && addr !== shown[i - 1] + 1
        return (
          <g key={addr}>
            {jump && <line x1={0} y1={y - 1.5} x2={DUMP_W - 10} y2={y - 1.5} stroke="#3a4679" strokeDasharray="2 3" />}
            <text x={0} y={y + 14} style={mono(10)} fill="var(--color-sub-300)">{addr}</text>
            <text x={28} y={y + 14} style={mono(8)} fill="var(--color-sub-500)">{`0x${addr.toString(16)}`}</text>
            {banks.map((b) => {
              const word = mac(snap, ram, b).mem[addr]
              const wm = written.get(`${ram}:${b}:${addr}`) ?? 0
              return (
                <g key={b}>
                  {[0, 1, 2, 3].map((k) => {
                    const v = byteOf(word, k), w = (wm >> k) & 1
                    return (
                      <g key={k}>
                        <rect x={bx(b) + k * DC} y={y} width={DC - 2} height={DR - 3} rx={2} fill={w ? shade(v) : '#141b3a'} />
                        {w ? <text x={bx(b) + k * DC + (DC - 2) / 2} y={y + 13} textAnchor="middle" style={mono(8.5)} fill={ink(v)}>{v}</text> : null}
                      </g>
                    )
                  })}
                  <text x={bx(b) + 4 * DC + 4} y={y + 13} style={mono(8)} fill="var(--color-sub-400)">{meaning(b, addr)}</text>
                </g>
              )
            })}
            <rect x={0} y={y} width={DUMP_W} height={DR - 3} fill="transparent"
              onPointerMove={(e) => {
                const w = lastWrite(hist, ram, 0, addr, 0, cycle), w1 = lastWrite(hist, ram, 1, addr, 0, cycle)
                setTip({ x: e.clientX, y: e.clientY, lines: [`address ${addr} (0x${addr.toString(16)})`,
                  `bank 0: ${meaning(0, addr)}${w ? `, written at cycle ${w.cycle}` : ''}`, `bank 1: ${meaning(1, addr)}${w1 ? `, written at cycle ${w1.cycle}` : ''}`] })
              }} onPointerLeave={() => setTip(null)} />
          </g>
        )
      })}
      {s0 + rows < list.length && <text x={0} y={72 + rows * DR + 8} style={mono(9)} fill="var(--color-sub-500)">⋮</text>}
      {/* this cycle's accesses in the window */}
      {here.map((a, i) => {
        const y = 72 + rowOf.get(a.addr)! * DR, color = unitColor(a.unit)
        return (
          <g key={i} pointerEvents="none">
            {a.kind === 'write' && [0, 1, 2, 3].map((k) => ((a.mask! >> k) & 1) ? (
              <g key={k}>
                <rect x={bx(a.bank) + k * DC} y={y} width={DC - 2} height={DR - 3} rx={2} fill={color} />
                <text x={bx(a.bank) + k * DC + (DC - 2) / 2} y={y + 13} textAnchor="middle" style={mono(8.5, 600)} fill="#0a0f1f">{byteOf(a.data!, k)}</text>
              </g>
            ) : null)}
            <rect x={bx(a.bank) - 2} y={y - 2} width={4 * DC + 2} height={DR + 1} rx={3} fill="none" stroke={color} strokeWidth={2.2} strokeDasharray={a.kind === 'read' ? '4 2' : undefined} />
          </g>
        )
      })}
      {here.map((a, i) => (
        <g key={`t${i}`} transform={`translate(${DUMP_W - 4},${72 + rowOf.get(a.addr)! * DR + 1})`} pointerEvents="none">
          <rect width={a.who.length * 5.6 + 46} height={15} rx={3} fill="#0a0f1f" stroke={unitColor(a.unit)} />
          <text x={4} y={11} style={mono(8.5)} fill={unitColor(a.unit)}>{a.kind === 'write' ? 'write' : 'read'} p{a.port} · {a.who}</text>
        </g>
      ))}
    </g>
  )
}

// ---------------------------------------------------------------------------- where the input comes from
const SC = 13
const sourceSize = (N: number, K: number) => ({ w: Math.max(330, 30 + Math.max(N * SC, K * 20)), h: 120 + K * 20 + 60 + N * SC + 30 })

/** What the host sends: the kernel, then the image, as a stream of 32-bit words (4 values each, row-major). */
function SourcePanel({ job, snap }: { job: { N: number; K: number; kernel: number[]; image: number[] }; snap: Snapshot }) {
  const { N, K } = job
  const kSent = snap.st.inp.k_count * 4, iSent = snap.st.inp.i_count * 4
  const loadK = !!snap.sig.load_kernel, loadI = !!snap.sig.load_image
  const takeNow = !!(snap.inp.in_valid && snap.sig.in_ready)
  const grid = (vals: number[], cols: number, cell: number, sent: number, active: boolean, y0: number) => (
    <g transform={`translate(20,${y0})`}>
      {vals.map((v, i) => {
        const r = Math.floor(i / cols), c = i % cols
        const isSent = i < sent, isNow = active && takeNow && i >= sent && i < sent + 4
        return (
          <g key={i}>
            <rect x={c * cell + 0.5} y={r * cell + 0.5} width={cell - 1} height={cell - 1} fill={isNow ? unitColor('input') : isSent ? shade(v) : '#141b3a'} opacity={isSent && !isNow ? 0.5 : 1} />
            {cell >= 16 && <text x={c * cell + cell / 2} y={r * cell + cell / 2 + 3} textAnchor="middle" style={mono(7.5)} fill={isNow ? '#0a0f1f' : '#7d88b8'}>{v}</text>}
            {i % 4 === 0 && <line x1={c * cell + 0.5} y1={r * cell + 1} x2={c * cell + 0.5} y2={(r + 1) * cell - 1} stroke="#e7a83c" strokeWidth={1.2} opacity={0.6} />}
          </g>
        )
      })}
    </g>
  )
  return (
    <g>
      <text x={0} y={14} style={mono(13, 600)} fill="var(--color-sub-100)">What the host sends</text>
      <Lines y={32} lines={['A stream of 32-bit words, 4 values each, in row-major', 'order: first the kernel, then the image. Ticks mark', 'where each word starts; a word can span two rows.', 'Bright: sent. Orange: the word taken this cycle.']} />
      <text x={0} y={100} style={mono(10.5, 600)} fill={loadK ? '#e7a83c' : 'var(--color-sub-300)'}>Kernel, {K} × {K} ({snap.st.inp.k_count} of {Math.ceil((K * K) / 4)} words sent)</text>
      {grid(job.kernel, K, 20, kSent, loadK, 110)}
      <text x={0} y={110 + K * 20 + 34} style={mono(10.5, 600)} fill={loadI ? '#e7a83c' : 'var(--color-sub-300)'}>Image, {N} × {N} ({snap.st.inp.i_count} of {Math.ceil((N * N) / 4)} words sent)</text>
      {grid(job.image, N, SC, iSent, loadI, 110 + K * 20 + 44)}
    </g>
  )
}

/** An arrow between two parts of the scene, with what travels on it. */
function FlowArrow({ x1, x2, y, text, color }: { x1: number; x2: number; y: number; text: string; color: string }) {
  const lines = text.split('\n')
  return (
    <g pointerEvents="none">
      <line x1={x1} y1={y} x2={x2} y2={y} stroke={color} strokeWidth={2.4} markerEnd="url(#mv-arrow)" />
      {lines.map((l, i) => <text key={i} x={(x1 + x2) / 2} y={y - 10 - (lines.length - 1 - i) * 12} textAnchor="middle" style={mono(9)} fill={color}>{l}</text>)}
    </g>
  )
}

// ---------------------------------------------------------------------------- the unit: its signals and the registers that matter
const UNIT_W = 420
const UNIT_H: Record<MemUnit, number> = { input: 840, feeder: 560, weight: 600, writer: 760, output: 640 }

function UnitBlock({ unit, snap, feeder }: { unit: MemUnit; snap: Snapshot; feeder: number | null }) {
  const u = UNITS.find((x) => x.id === unit)!
  const Over = M.units?.[unit]
  // the box is as tall as what it shows this cycle
  const [h, setH] = useState(UNIT_H[unit])
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(() => setH(el.offsetHeight + 2))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return (
    <foreignObject x={0} y={0} width={UNIT_W} height={h}>
      <div ref={ref} className="flex flex-col rounded-xl border-2 bg-sub-900/95 p-3" style={{ borderColor: `${u.color}aa` }}>
        <div className="flex items-baseline gap-2">
          <span className="text-[15px] font-semibold" style={{ color: u.color }}>{u.title}</span>
          <span className="font-mono text-[11px] text-sub-400">{M.unitText?.[unit]?.file ?? UNIT_FILE[unit]}</span>
        </div>
        {Over ? <Over snap={snap} feeder={feeder} /> : <>
        {unit === 'input' && <InputUnit snap={snap} />}
        {unit === 'feeder' && <FeederUnit snap={snap} feeder={feeder} />}
        {unit === 'weight' && <WeightUnit snap={snap} />}
        {unit === 'writer' && <WriterUnit snap={snap} />}
        {unit === 'output' && <OutputUnit snap={snap} />}
        </>}
      </div>
    </foreignObject>
  )
}
const UNIT_FILE: Record<MemUnit, string> = { input: 'input_side.v', feeder: 'pixel_feeder.v × 8', weight: 'weight_feeder.v', writer: 'output_writer.v', output: 'output_side.v' }

function InputUnit({ snap }: { snap: Snapshot }) {
  const g = snap.sig, st = snap.st.inp
  return (
    <>
      <Section title="Inputs from the host">
        <Sig name="in_valid" v={snap.inp.in_valid} /><Sig name="in_ready" v={g.in_ready} note={g.load_kernel ? 'loading the kernel' : g.load_image ? 'loading the image' : 'not loading'} />
        <div className="mt-1 flex items-center gap-2"><span className="font-mono text-[11.5px] text-sub-400">in_data</span><Bytes vals={b4(snap.inp.in_data)} labels={['b0', 'b1', 'b2', 'b3']} hi={snap.inp.in_valid && g.in_ready ? [0, 1, 2, 3] : []} color="#e7a83c" /></div>
      </Section>
      <Section title="Counters">
        <Sig name="k_count" v={`${st.k_count} / ${M.io(snap).kernelWords}`} note="kernel words" />{st.i_count !== undefined && <Sig name="i_count" v={`${st.i_count} / ${M.io(snap).imageWords}`} note="image words" />}
        <Sig name="row R, col" v={`${st.row}, ${st.col}`} note="where row R continues" />
      </Section>
      <Section title="Focus: the hold buffer" focus>
        <p className="mb-1.5 text-[11px] leading-snug text-sub-300">Bytes of row R that do not fill a word yet ({g.held} held). The next word is shifted past them, and the bytes that start the next row stay here.</p>
        <Bytes vals={[0, 1, 2].map((k) => (k < g.held ? byteOf(st.hold, k) : null))} labels={['hold[0]', 'hold[1]', 'hold[2]']} hi={[0, 1, 2].filter((k) => k < g.held)} color="#a78bfa" />
      </Section>
      {g.load_image ? <Realigner snap={snap} /> : null}
      <Section title="Focus: the pending word" focus>
        <p className="mb-1.5 text-[11px] leading-snug text-sub-300">When a row ends with more than 4 bytes to write, the extra bytes wait here and go out on channel B next cycle.</p>
        <Sig name="pend_en" v={st.pend_en} />
        {st.pend_en ? <><Sig name="bank, addr" v={`${st.pend_bank}, ${st.pend_addr}`} /><div className="mt-1 flex items-center gap-2"><span className="font-mono text-[11px] text-sub-400">pend_data</span><Bytes vals={b4(st.pend_data)} hi={[0, 1, 2, 3].filter((k) => (st.pend_mask >> k) & 1)} color="#5fcf8c" /></div></> : null}
      </Section>
      <Section title="Outputs to the RAMs (port 0)">
        <Sig name="ia_en" v={g.ia_en} note={g.load_kernel && g.k_wr_en === undefined ? 'channel A, kernel row' : 'channel A, image'} />{g.ia_en ? <Sig name="  bank, addr, mask" v={`${g.ia_bank}, ${g.ia_addr}, ${mask4(g.ia_mask)}`} /> : null}
        <Sig name="ib_en" v={g.ib_en} note="channel B, pending word" />{g.ib_en ? <Sig name="  bank, addr, mask" v={`${g.ib_bank}, ${g.ib_addr}, ${mask4(g.ib_mask)}`} /> : null}
        {g.k_wr_en !== undefined && <><Sig name="k_wr_en" v={g.k_wr_en} note="kernel area" />{g.k_wr_en ? <Sig name="  bank, addr" v={g.k_wr_bank !== undefined ? `${g.k_wr_bank}, ${g.k_wr_addr}` : `both, ${192 + g.k_wr_word}`} /> : null}</>}
      </Section>
    </>
  )
}

function FeederUnit({ snap, feeder }: { snap: Snapshot; feeder: number | null }) {
  const g = snap.sig, st = snap.st.fd
  const fs = feeder === null ? [0, 1, 2, 3, 4, 5, 6, 7] : [feeder]
  return (
    <>
      <p className="mt-2 text-[11px] leading-snug text-sub-300">Three stages per feeder: <b className="text-sub-100">S0</b> works out the address and reads (only on lane 0), <b className="text-sub-100">S1</b> catches the SRAM word into word_q, <b className="text-sub-100">S2</b> picks the lane's byte for the array.</p>
      <Section title="S0 → S1 → S2, per feeder" focus>
        <table className="w-full font-mono text-[10.5px] text-sub-300">
          <thead><tr className="text-sub-500"><th className="text-left">f</th><th>pixel R, C</th><th>lane</th><th>S0 read</th><th>S1</th><th>word_q (S2)</th><th>out</th></tr></thead>
          <tbody>
            {fs.map((f) => (
              <tr key={f} className={g.fd_cmd_shift[f] ? 'text-sub-100' : ''}>
                <td style={{ color: FEEDER_COLORS[f] }}>f{f}</td>
                <td className="text-center">{g.fd_cmd_shift[f] ? `${(g.fd_cmd_row[f] + f) & 127}, ${g.fd_cmd_col[f]}` : '–'}</td>
                <td className="text-center">{g.fd_cmd_shift[f] ? g.fd_lane[f] : '–'}</td>
                <td className="text-center">{g.px_rd_en[f] ? `b${g.px_rd_bank[f]} @${g.px_rd_addr[f]}` : '–'}</td>
                <td className="text-center">{st.s1_read[f] ? 'catch' : '–'}</td>
                <td className="text-center">{b4(st.word_q[f]).map((v, k) => <span key={k} className={k === st.s2_lane[f] ? 'text-ctl' : ''}>{v}{k < 3 ? ' ' : ''}</span>)}</td>
                <td className="text-center text-dp">{g.feeder_px[f]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>
      {feeder !== null && (
        <Section title={`Focus: feeder ${feeder}'s word_q`} focus>
          <Bytes vals={b4(st.word_q[feeder])} labels={['lane 0', 'lane 1', 'lane 2', 'lane 3']} hi={[st.s2_lane[feeder]]} color="#e7a83c" />
          <p className="mt-1 text-[11px] text-sub-300">S2 picks lane {st.s2_lane[feeder]}: pixel {g.feeder_px[feeder]} goes to array row {feeder}.</p>
        </Section>
      )}
      <Section title="Command (from the controller, to feeder 0)">
        <Sig name="cmd_shift" v={snap.st.ctrl.cmd_shift} /><Sig name="cmd_row, cmd_col" v={snap.st.ctrl.cmd_shift ? `${snap.st.ctrl.cmd_row}, ${snap.st.ctrl.cmd_col}` : '–'} note="feeder i adds i to the row, one cycle later each" />
      </Section>
    </>
  )
}

function WeightUnit({ snap }: { snap: Snapshot }) {
  const g = snap.sig, c = snap.st.ctrl, wf = snap.st.wf
  return (
    <>
      <Section title="Input: the command">
        <Sig name="cmd_mac" v={c.cmd_mac} /><Sig name="cmd_wi" v={c.cmd_mac ? c.cmd_wi : '–'} note="weight index u·K + v" />
      </Section>
      <Section title="S0: read the kernel word (every 4th weight)">
        <Sig name="kword = wi / 4" v={c.cmd_mac ? c.cmd_wi >> 2 : '–'} /><Sig name="rd_en" v={g.wt_rd_en} note="wi mod 4 = 0" />
        {g.wt_rd_en ? <Sig name="rd_bank, rd_addr" v={`${g.wt_rd_bank}, ${g.wt_rd_addr}`} /> : null}
      </Section>
      <Section title="Focus: word_q and the lane" focus>
        <p className="mb-1.5 text-[11px] leading-snug text-sub-300">S1 catches the kernel word ({wf.s1_read ? 'this cycle' : 'not this cycle'}); S2 picks lane {wf.s2_lane}. The control bits wait in S1/S2 so they leave with their weight.</p>
        <Bytes vals={b4(wf.word_q)} labels={['lane 0', 'lane 1', 'lane 2', 'lane 3']} hi={[wf.s2_lane]} color="#a78bfa" />
        <div className="mt-1.5 grid grid-cols-2 gap-x-3"><Sig name="s1 shift/mac" v={`${wf.s1_shift}/${wf.s1_mac}`} /><Sig name="s1 first/last" v={`${wf.s1_first}/${wf.s1_last}`} /></div>
      </Section>
      <Section title="Output: the token for the top row">
        <Sig name="tok_w" v={g.tok_w} /><Sig name="tok_shift, tok_mac" v={`${g.tok_shift}, ${g.tok_mac}`} /><Sig name="tok_first, tok_last" v={`${g.tok_first}, ${g.tok_last}`} />
      </Section>
    </>
  )
}

function WriterUnit({ snap }: { snap: Snapshot }) {
  const g = snap.sig, wr = snap.st.wr
  return (
    <>
      <Section title="Inputs: a tile row from the rescalers">
        <Sig name="row_valid" v={g.row_valid} /><Sig name="tile r0, c0" v={`${g.tile_r0}, ${g.tile_c0}`} /><Sig name="row_idx" v={wr.row_idx} note="which row of the tile" />
        <div className="mt-1 flex items-center gap-1"><span className="mr-1 font-mono text-[11px] text-sub-400">row_pixels</span>
          <Bytes vals={Array.from(g.row_pixels as ArrayLike<number>).map((v) => (g.row_valid ? v : null))} hi={g.row_valid ? [0, 1, 2, 3, 4, 5, 6, 7].filter((j) => (g.wr_col_ok >> j) & 1) : []} color="#5fcf8c" /></div>
      </Section>
      <Section title="Where the row goes">
        <Sig name="q = r·Wout + c0" v={g.row_valid ? g.wr_q : '–'} note="first output pixel" /><Sig name="w0 = q / 4, byte" v={g.row_valid ? `${g.wr_w0}, ${g.wr_q & 3}` : '–'} />
        <Sig name="col_ok" v={g.row_valid ? mask4(g.wr_col_ok & 15) + mask4(g.wr_col_ok >> 4) : '–'} note="columns inside the image" />
      </Section>
      {g.row_valid ? <Placement snap={snap} /> : null}
      <Section title="Focus: the pending third word" focus>
        <p className="mb-1.5 text-[11px] leading-snug text-sub-300">Bytes that reach word w0+2 wait here and are written by channel A on the next cycle.</p>
        <Sig name="pend_en" v={wr.pend_en} />
        {wr.pend_en ? <><Sig name="pend_word" v={wr.pend_word} /><div className="mt-1 flex items-center gap-2"><span className="font-mono text-[11px] text-sub-400">pend_data</span><Bytes vals={b4(wr.pend_data)} hi={[0, 1, 2, 3].filter((k) => (wr.pend_mask >> k) & 1)} color="#e7a83c" /></div></> : null}
      </Section>
      <Section title="Outputs to the output RAM (port 0)">
        <Sig name="wa_en" v={g.wa_en && !g.k_wr_en ? 1 : 0} note="channel A" />{g.wa_en && !g.k_wr_en ? <Sig name="  bank, addr, mask" v={`${g.wa_bank}, ${g.wa_addr}, ${mask4(g.wa_mask)}`} /> : null}
        <Sig name="wb_en" v={g.wb_en} note="channel B" />{g.wb_en ? <Sig name="  bank, addr, mask" v={`${g.wb_bank}, ${g.wb_addr}, ${mask4(g.wb_mask)}`} /> : null}
        <Sig name="words_ready" v={g.words_ready} note="to the output side" />
      </Section>
    </>
  )
}

function OutputUnit({ snap }: { snap: Snapshot }) {
  const g = snap.sig, os = snap.st.os
  return (
    <>
      <Section title="Inputs">
        <Sig name="words_ready" v={g.words_ready} note="from the writer" /><Sig name="weight_rd_en, bank" v={`${g.wt_rd_en}, ${g.wt_rd_bank}`} note="port 1 in use?" />
        <Sig name="out_ready" v={snap.inp.out_ready} note="the host" />
      </Section>
      <Section title="Start a read">
        <Sig name="next_word" v={`${os.next_word} of ${g.total_words}`} />{g.os_port_taken !== undefined && <Sig name="port_taken" v={g.os_port_taken} note="weight feeder on this bank" />}
        <Sig name="rd_en" v={g.os_rd_en} />{g.os_rd_en ? <Sig name="rd_bank, rd_addr" v={`${g.os_rd_bank}, ${g.os_rd_addr}`} /> : null}
        <Sig name="in_flight" v={os.in_flight} note="arrives next cycle" />
      </Section>
      <Section title="Focus: the output register" focus>
        <p className="mb-1.5 text-[11px] leading-snug text-sub-300">The word read lands here one cycle later (the last word's unused bytes cleared) and waits until the host takes it.</p>
        <Bytes vals={b4(g.out_data)} labels={['b0', 'b1', 'b2', 'b3']} hi={g.out_valid ? [0, 1, 2, 3] : []} color="#d46ba8" dim={!g.out_valid} />
      </Section>
      <OutPort snap={snap} />
      <Section title="Progress"><Sig name="words_sent" v={g.words_sent} /><Sig name="all_sent" v={g.all_sent} /></Section>
    </>
  )
}

/** A few lines of small grey text, one under the other. */
const Lines = ({ y, lines }: { y: number; lines: string[] }) => (
  <g pointerEvents="none">{lines.map((l, i) => <text key={i} x={0} y={y + i * 13} style={mono(10)} fill="var(--color-sub-400)">{l}</text>)}</g>
)


/** The input side's realigner this cycle: held bytes, the new word, and which bytes go where. */
function Realigner({ snap }: { snap: Snapshot }) {
  const g = snap.sig
  const held = g.held
  const n = g.combined.length
  const cell = (v: number, kind: 'held' | 'new' | 'pend' | 'none', i: number) => (
    <div key={i} className="flex h-7 w-8 flex-col items-center justify-center rounded border font-mono text-[10px]"
      style={{ borderColor: kind === 'held' ? '#a78bfa' : kind === 'new' ? '#e7a83c' : kind === 'pend' ? '#5fcf8c' : '#26315f', color: kind === 'none' ? '#3a4679' : '#e4e8f7' }}>
      {kind === 'none' ? '·' : v}
    </div>
  )
  return (
    <div className="mt-3 rounded-md border border-sub-800 p-2">
      <div className="text-[11.5px] font-semibold text-sub-200">The row realigner, this cycle</div>
      <p className="mt-0.5 text-[11px] leading-snug text-sub-400">combined = new word shifted past the {held} held byte{held === 1 ? '' : 's'}. Bytes 0..3 → this word (mask {g.ia_mask.toString(2).padStart(4, '0').split('').reverse().join('')}); bytes 4..6 → the pending word or held for the next row.</p>
      <div className="mt-1.5 flex gap-1">
        {Array.from({ length: n }, (_, k) => cell(g.combined[k], k < held ? 'held' : k < held + 4 ? 'new' : 'none', k))}
      </div>
      <div className="mt-1 flex gap-1 font-mono text-[9px] text-sub-500">{Array.from({ length: n }, (_, k) => <span key={k} className="w-8 text-center">{k < 4 ? `w${k}` : `+${k - 4}`}</span>)}</div>
      <div className="mt-1 flex gap-3 text-[10.5px] text-sub-400">
        <span><span className="text-[#a78bfa]">■</span> held from before</span><span><span className="text-ctl">■</span> new word</span>
      </div>
    </div>
  )
}

/** The output writer's placement: the 8 pixels of a tile row across up to 3 words. */
function Placement({ snap }: { snap: Snapshot }) {
  const g = snap.sig
  const fb = g.wr_q & 3
  const boxes = Array.from({ length: 12 }, (_, k) => {
    const j = k - fb
    const inRow = j >= 0 && j < 8
    const ok = inRow && ((g.wr_col_ok >> j) & 1)
    return { k, j, inRow, ok, v: inRow ? g.row_pixels[j] : 0 }
  })
  return (
    <div className="mt-3 rounded-md border border-sub-800 p-2">
      <div className="text-[11.5px] font-semibold text-sub-200">Placing this tile row</div>
      <p className="mt-0.5 text-[11px] leading-snug text-sub-400">Pixel j of the row goes to byte (q + j) of the buffer: words w0 = {g.wr_w0} (channel A), w0+1 (channel B), w0+2 (pending, next cycle). Crossed out: outside the image, not written.</p>
      <div className="mt-1.5 flex gap-1">
        {boxes.map((b) => (
          <div key={b.k} className={`flex h-7 w-6 items-center justify-center rounded border font-mono text-[9.5px] ${b.k % 4 === 3 ? 'mr-1.5' : ''}`}
            style={{ borderColor: !b.inRow ? '#26315f' : b.ok ? (b.k < 4 ? '#5fcf8c' : b.k < 8 ? '#45c4e6' : '#e7a83c') : '#ff7a59', color: b.inRow ? '#e4e8f7' : '#3a4679', textDecoration: b.inRow && !b.ok ? 'line-through' : undefined }}>
            {b.inRow ? b.v : '·'}
          </div>
        ))}
      </div>
      <div className="mt-1 flex font-mono text-[9.5px] text-sub-500"><span className="w-[110px]">w0 (A)</span><span className="w-[110px]">w0+1 (B)</span><span>w0+2 (pending)</span></div>
    </div>
  )
}

/** The chip's output port: the word on out_data, and the valid/ready handshake. */
function OutPort({ snap }: { snap: Snapshot }) {
  const g = snap.sig, ready = snap.inp.out_ready
  const moving = g.out_valid && ready
  const state = moving ? 'the host takes this word on this clock edge' : g.out_valid ? 'the word waits: the host is not ready' : 'no word on the port'
  return (
    <div className="mt-3 rounded-md border border-sub-800 p-2">
      <div className="text-[11.5px] font-semibold text-sub-200">The output port, this cycle</div>
      <div className="mt-1.5 flex items-center gap-1.5">
        <span className="font-mono text-[10.5px] text-sub-400">out_data</span>
        {[0, 1, 2, 3].map((b) => (
          <div key={b} className="flex h-7 w-9 items-center justify-center rounded border font-mono text-[10.5px]"
            style={{ borderColor: g.out_valid ? '#d46ba8' : '#26315f', color: g.out_valid ? '#e4e8f7' : '#3a4679' }}>{byteOf(g.out_data, b)}</div>
        ))}
        <span className="ml-1 font-mono text-[10px] text-sub-400">pixels {4 * Math.max(0, g.words_sent)}..</span>
      </div>
      <div className="mt-1.5 flex gap-3 font-mono text-[11px]">
        <span className={g.out_valid ? 'text-out' : 'text-sub-500'}>● out_valid {g.out_valid}</span>
        <span className={ready ? 'text-out' : 'text-hot'}>● out_ready {ready}</span>
      </div>
      <p className="mt-1 text-[11px] text-sub-300">{state}</p>
    </div>
  )
}

// ---------------------------------------------------------------------------- cases and activity
function CaseItem({ c, on, f, cycle, color }: { c: Case; on: boolean; f: { first: number; count: number; cycles: number[] }; cycle: number; color: string }) {
  const [open, setOpen] = useState(false)
  const next = f.cycles.find((x) => x > cycle) ?? f.first
  const line = findLine(D, c.code.file, c.code.find)
  return (
    <li className="rounded-md border px-2.5 py-1.5" style={{ borderColor: on ? color : 'var(--color-sub-800)', background: on ? `${color}14` : undefined }}>
      <button className="flex w-full items-start gap-2 text-left" onClick={() => setOpen(!open)}>
        <span className="mt-1 h-2 w-2 shrink-0 rounded-full" style={{ background: on ? color : 'var(--color-sub-700)' }} />
        <span className={`text-[12px] leading-snug ${on ? 'text-sub-100' : 'text-sub-200'}`}>{c.title}</span>
        <span className="ml-auto shrink-0 font-mono text-[10.5px] text-sub-400">{f.count ? `×${f.count}` : '–'}</span>
      </button>
      {open && <p className="mt-1 pl-4 text-[11.5px] leading-snug text-sub-300">{c.explain}</p>}
      <div className="mt-1 flex gap-1.5 pl-4">
        {f.count ? (
          <button onClick={() => { useApp.getState().setPlaying(false); useApp.getState().setCycle(next) }}
            className="rounded border border-sub-700 px-1.5 py-0.5 text-[11px] text-sub-100 hover:border-sub-400">Show me (cycle {next})</button>
        ) : <span className="text-[11px] text-sub-500">Not in this job{c.hint ? `: try ${c.hint}` : ''}</span>}
        {line && <button onClick={() => useApp.getState().openCode({ file: c.code.file, line })}
          className="rounded border border-sub-700 px-1.5 py-0.5 font-mono text-[10.5px] text-sub-300 hover:border-sub-400">{c.code.file}:{line}</button>}
      </div>
    </li>
  )
}

/** This unit's RAM accesses, cycle by cycle, for jumping around. */
function ActivityStrip({ activity, cycle, color }: { activity: Uint8Array; cycle: number; color: string }) {
  const n = activity.length
  const bars = useMemo(() => {
    const bins = Math.min(n, 600), out: number[] = []
    for (let i = 0; i < bins; i++) {
      let m = 0
      for (let c = Math.floor((i * n) / bins); c < Math.floor(((i + 1) * n) / bins); c++) m = Math.max(m, activity[c])
      out.push(m)
    }
    return out
  }, [activity, n])
  return (
    <div className="border-t border-sub-800 bg-sub-950/80 px-4 py-1.5">
      <div className="flex items-center gap-2 text-[11px] text-sub-400">
        <span>This unit's memory activity over the job (click to jump)</span>
      </div>
      <svg viewBox={`0 0 ${bars.length} 20`} preserveAspectRatio="none" className="mt-1 h-6 w-full cursor-pointer"
        onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); useApp.getState().setCycle(Math.round(((e.clientX - r.left) / r.width) * (n - 1))) }}>
        {bars.map((m, i) => m ? <rect key={i} x={i} y={20 - Math.min(20, 6 + m * 6)} width={1} height={Math.min(20, 6 + m * 6)} fill={color} opacity={0.8} /> : null)}
        <rect x={(cycle / Math.max(1, n - 1)) * bars.length - 0.5} y={0} width={1.2} height={20} fill="#f2f5ff" />
      </svg>
    </div>
  )
}
