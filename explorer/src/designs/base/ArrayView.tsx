import { memo, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import type { Snap as Snapshot } from './state'
import type { Job } from '../../sim/jobs'
import { S_COMPUTE, S_FINISH, S_LOAD_IMAGE, S_LOAD_KERNEL, STATE_NAMES } from './state'
import { unCmdTag, unPosTag } from './tags'
import { useApp, useSnap } from '../../store'
import { arrayJob } from '../jobOf'
import { num } from '../../ui/format'
import { timed } from '../../ui/prof'
import { hoverFeeder, hoverPe, hoverPixel, hoverWeight } from './hovers'
import { OutputPixel } from './OutputPixel'

// geometry of the drawing (SVG user units)
const CELL = 76, GAP = 12, STEP = CELL + GAP
const GX = 40, GY = 150                       // top-left PE
const GW = 8 * CELL + 7 * GAP
const FX = GX + GW + 56                       // pixel feeders
const VBW = FX + 210, VBH = GY + GW + 40

/** Duration of the "data moves to the next PE" animation, from the play speed. */
function useAnimMs() {
  const playing = useApp((s) => s.playing)
  const speed = useApp((s) => s.speed)
  if (!playing) return 320
  return speed > 24 ? 0 : Math.min(320, 700 / speed)
}

/** What the narration above the array says (each design that reuses this view gives its own). */
export type ArrayStory = (snap: Snapshot, job: Job) => { title: string; body: string }

/** The array view of the output-stationary datapath, with a design's own narration. */
export function makeArrayView(story: ArrayStory = baseStory) {
  return function ArrayViewOf() { return <ArrayView story={story} /> }
}

export function ArrayView({ story = baseStory }: { story?: ArrayStory } = {}) {
  const snap = useSnap()
  const engine = useApp((s) => s.engine)
  const job = arrayJob(snap, engine)
  const ms = useAnimMs()
  const explainOpen = useApp((s) => s.explainOpen)
  const full = useApp((s) => s.mode === 'full')
  return (
    // a container query: side by side when there is room, stacked (and scrolling) when not
    <div className="substrate @container h-full w-full overflow-y-auto @4xl:overflow-hidden">
    <div className="flex min-h-full w-full flex-col gap-4 p-4 @4xl:h-full @4xl:flex-row">
      <div className="flex h-[min(70vh,640px)] min-w-0 flex-col @4xl:h-auto @4xl:flex-1">
        {!explainOpen && <Story {...story(snap, job)} />}
        <div className="min-h-0 flex-1">
          <svg viewBox={`0 0 ${VBW} ${VBH}`} className="h-full w-full" role="img"
            aria-label="The 8 by 8 systolic array at the current cycle">
            <Defs />
            <WeightFeeder snap={snap} />
            <ResultsTop snap={snap} />
            <Grid snap={snap} job={job} ms={ms} />
            <Feeders snap={snap} />
          </svg>
        </div>
      </div>
      <aside className="grid shrink-0 grid-cols-1 gap-3 @xl:grid-cols-2 @4xl:flex @4xl:w-[330px] @4xl:flex-col @4xl:overflow-y-auto @4xl:pr-1">
        <PeCard snap={snap} job={job} />
        {full && <>
          <PixelPanel snap={snap} />
          <ImageMap snap={snap} job={job} />
          <KernelMap snap={snap} job={job} />
        </>}
      </aside>
    </div>
    </div>
  )
}

function Defs() {
  return (
    <defs>
      <marker id="arr-dp" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
        <path d="M0,0 L8,4 L0,8 z" fill="#45c4e6" />
      </marker>
      <marker id="arr-dim" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
        <path d="M0,0 L8,4 L0,8 z" fill="#3a4679" />
      </marker>
      <marker id="arr-ctl" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
        <path d="M0,0 L8,4 L0,8 z" fill="#e7a83c" />
      </marker>
      <marker id="arr-out" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
        <path d="M0,0 L8,4 L0,8 z" fill="#5fcf8c" />
      </marker>
    </defs>
  )
}

// ---------------------------------------------------------------------------- narration
function baseStory(snap: Snapshot, job: Job): { title: string; body: string } {
  const { st, sig } = snap
  const c = st.ctrl
  let title = '', body = ''
  const row0 = st.pe.mac_q[0] ? unCmdTag(st.pe.tag_q[0]) : null
  if (c.state === S_LOAD_KERNEL) {
    title = 'Loading the kernel'
    body = `The array is idle. ${sig.kernel_words} words (${job.K}×${job.K} weights, 4 per word) go into the kernel area of the output RAM.`
  } else if (c.state === S_LOAD_IMAGE) {
    title = 'Loading the image'
    body = `The array is idle while ${sig.image_words} image words are written into the image RAM, one image row per 16-word slot.`
  } else if (c.state === S_COMPUTE || c.state === S_FINISH || st.pe.mac_q.some(Boolean) || st.pe.res_valid_q.some(Boolean)) {
    if (row0) {
      const v = row0.idx - 7
      title = `Tile at output row ${row0.r0}, column ${row0.c0}: kernel row ${row0.u}, weight W[${row0.u}][${v}] in row 0`
      body = `Every PE in row 0 multiplies its pixel by W[${row0.u}][${v}] = ${st.pe.w_q[0]}. PE(0, j) holds pixel I[${row0.r0 + row0.u}][${row0.c0 + v} + j]. Row i does the same work i cycles later: the token reaches it one row per cycle, and its pixel feeder runs i cycles behind.`
    } else if (st.pe.res_valid_q.some(Boolean)) {
      title = 'Finished sums move up'
      body = 'A tile is complete. Each PE copied its sum into its result register; the sums climb one row per cycle and leave from the top, one tile row every 2 cycles, to the rescalers.'
    } else if (st.pe.shift_q.some(Boolean)) {
      title = 'Filling the rows with pixels'
      body = 'Shift tokens without a MAC: each row takes 7 pixels from its feeder before the first multiplication, so that all 8 PEs of the row hold a pixel.'
    } else {
      title = c.state === S_FINISH ? 'Sending the last output words' : 'Waiting for room in the output buffer'
      body = c.state === S_FINISH ? 'Every command is issued. The output side is still streaming words to the host.'
        : 'A new band of 8 output rows starts only when the circular output buffer has room for it.'
    }
  } else {
    title = STATE_NAMES[c.state] === 'IDLE' ? 'Waiting for a job' : STATE_NAMES[c.state]
    body = 'The array does nothing outside the compute phase. Step forward, or jump to the next event.'
  }
  return { title, body }
}

function Story({ title, body }: { title: string; body: string }) {
  return (
    <div className="mb-1 max-w-[78ch] rounded-lg border border-sub-800 bg-sub-950/80 px-4 py-3 backdrop-blur">
      <div className="text-[15px] font-semibold text-sub-100">{title}</div>
      <p className="mt-1 text-[13px] leading-relaxed text-sub-300">{body}</p>
    </div>
  )
}

// ---------------------------------------------------------------------------- the 64 PEs
const EASE = 'cubic-bezier(.2,.7,.2,1)'
const SLIDE = {
  right: [{ transform: `translateX(${STEP}px)`, opacity: 0.35 }, { transform: 'none', opacity: 1 }],
  above: [{ transform: `translateY(${-STEP}px)`, opacity: 0.35 }, { transform: 'none', opacity: 1 }],
  below: [{ transform: `translateY(${STEP}px)`, opacity: 0.35 }, { transform: 'none', opacity: 1 }],
}
const reduceMotion = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches

/** The parts of one PE drawing that change from cycle to cycle. */
interface CellEls {
  glow: SVGRectElement; box: SVGRectElement; tok: SVGGElement; bits: SVGTextElement[]
  w: SVGTextElement; xg: SVGGElement; xbg: SVGRectElement; x: SVGTextElement
  times: SVGTextElement; acc: SVGTextElement; res: SVGGElement; title: SVGTitleElement
}

/**
 * The 64 PEs. React draws them once; every cycle an effect writes the new register values
 * straight into the SVG (about 500 small DOM writes instead of re-rendering ~1300 elements).
 */
function Grid({ snap, job, ms }: { snap: Snapshot; job: Job; ms: number }) {
  const els = useRef<(CellEls | null)[]>([])
  const links = useRef<(SVGLineElement | null)[]>([])
  const sel = useApp((s) => s.pe)
  const pick = (n: number) => { const s = useApp.getState(); s.selectPe(s.pe === n ? null : n) }

  const cells = useMemo(() => Array.from({ length: 64 }, (_, n) => {
    const i = n >> 3, j = n & 7
    const r: Partial<CellEls> = { bits: [] }
    const set = <K extends keyof CellEls>(k: K) => (e: CellEls[K] | null) => { if (e) r[k] = e; els.current[n] = r as CellEls }
    return (
      <g key={n} transform={`translate(${GX + j * STEP},${GY + i * STEP})`} onClick={() => pick(n)} className="cursor-pointer"
        onMouseEnter={() => useApp.getState().setHover(hoverPe(n))} onMouseLeave={() => useApp.getState().setHover(null)}>
        <title ref={set('title') as unknown as React.Ref<HTMLTitleElement>} />
        <rect ref={set('glow')} x={-3} y={-3} width={CELL + 6} height={CELL + 6} rx={11} fill="none" stroke="#ff7a59" strokeOpacity={0.35} strokeWidth={4} visibility="hidden" />
        <rect ref={set('box')} width={CELL} height={CELL} rx={9} fill="#141b3a" stroke="#26315f" />
        <g ref={set('tok')} visibility="hidden">
          {'SMFL'.split('').map((b, q) => (
            <text key={b} ref={(e) => { if (e) r.bits![q] = e }} x={10 + q * 11} y={15} className="font-mono text-[10px] font-semibold" fill="#3a4679">{b}</text>
          ))}
        </g>
        <text ref={set('w')} x={CELL - 8} y={15} textAnchor="end" className="font-mono text-[11px]" fill="#7d88b8" />
        <g ref={set('xg')}>
          <rect ref={set('xbg')} x={8} y={24} width={30} height={20} rx={4} fill="#0f1530" />
          <text ref={set('x')} x={23} y={38} textAnchor="middle" className="font-mono text-[12px] font-medium" fill="#45c4e6" />
        </g>
        <text ref={set('times')} x={44} y={38} className="font-mono text-[11px]" fill="#ff7a59" visibility="hidden">×w</text>
        <text ref={set('acc')} x={CELL / 2} y={62} textAnchor="middle" className="font-mono text-[13px] font-medium" fill="#e4e8f7" />
        <g ref={set('res')} visibility="hidden">
          <rect x={4} y={CELL - 12} width={CELL - 8} height={9} rx={3} fill="#5fcf8c" opacity={0.9} />
        </g>
      </g>
    )
  }), []) // eslint-disable-line react-hooks/exhaustive-deps

  // write this cycle's registers into the drawing
  useLayoutEffect(() => timed('peUpdate', () => {
    const pe = snap.st.pe, sig = snap.sig
    const maxAcc = job.K * job.K * 255 * 255
    const animate = ms > 0 && !reduceMotion
    const o = { duration: ms, easing: EASE }
    // write only what changed: every write makes the browser re-check that element's style
    const attr = (e: Element, name: string, v: string) => {
      const k = `_${name}` as keyof Element
      if ((e as unknown as Record<string, string>)[k as string] !== v) { e.setAttribute(name, v); (e as unknown as Record<string, string>)[k as string] = v }
    }
    const vis = (e: Element, on: unknown) => attr(e, 'visibility', on ? 'visible' : 'hidden')
    const txt = (e: Element, t: string) => { if (e.textContent !== t) e.textContent = t }
    for (let n = 0; n < 64; n++) {
      const c = els.current[n]
      if (!c) continue
      const i = n >> 3
      const mac = pe.mac_q[n], sh = pe.shift_q[n], tokOn = sh || mac
      const isSel = sel === n
      const heat = Math.round(Math.sqrt(Math.min(1, pe.acc[n] / maxAcc)) * 38)
      attr(c.box, 'fill', `color-mix(in oklab, #45c4e6 ${heat}%, #141b3a)`)
      attr(c.box, 'stroke', isSel ? '#e4e8f7' : mac ? '#ff7a59' : '#26315f')
      attr(c.box, 'stroke-width', isSel ? '2.4' : mac ? '2.2' : '1')
      vis(c.glow, mac)
      vis(c.tok, tokOn)
      const bits = [sh, mac, pe.first_q[n], pe.last_q[n]]
      for (let q = 0; q < 4; q++) if (c.bits[q]) attr(c.bits[q], 'fill', bits[q] ? (q === 1 ? '#ff7a59' : '#e7a83c') : '#3a4679')
      txt(c.w, `w${pe.w_q[n]}`)
      attr(c.w, 'fill', tokOn ? '#e7a83c' : '#7d88b8')
      txt(c.x, String(pe.x_q[n]))
      attr(c.xbg, 'fill', sh ? '#45c4e633' : '#0f1530')
      vis(c.times, mac)
      txt(c.acc, num(pe.acc[n]))
      vis(c.res, pe.res_valid_q[n])
      txt(c.title, `PE(${i}, ${n & 7}): x = ${pe.x_q[n]}, w = ${pe.w_q[n]}, sum = ${pe.acc[n]}`)
      if (animate) {
        // data that arrived from a neighbour on the last clock edge slides in from there
        if (sh) c.xg.animate(SLIDE.right, o)
        if (tokOn && i > 0) c.tok.animate(SLIDE.above, o)
        if (pe.res_valid_q[n] && i < 7 && !sig.pe_finish[n]) c.res.animate(SLIDE.below, o)
      }
    }
    for (let k = 0; k < 56; k++) {
      const i = Math.floor(k / 7), j = k % 7
      const ln = links.current[k]
      if (ln) attr(ln, 'stroke', pe.shift_q[8 * i + j] ? '#45c4e6' : '#26315f')
    }
  }), [snap.cycle, snap, job, ms, sel])

  return (
    <g>
      {Array.from({ length: 56 }, (_, k) => {
        const i = Math.floor(k / 7), j = k % 7
        return (
          <line key={k} ref={(e) => { links.current[k] = e }} x1={GX + (j + 1) * STEP - 1} y1={GY + i * STEP + 34}
            x2={GX + j * STEP + CELL + 1} y2={GY + i * STEP + 34} stroke="#26315f" strokeWidth={1.4} />
        )
      })}
      {cells}
      <text x={GX} y={GY + GW + 28} className="fill-sub-400 font-sans text-[13px]">
        Each PE: S M F L = token bits (shift, mac, first, last), w = weight, the cyan box = pixel x, the big number = its running sum. Green bar = a finished sum moving up.
      </text>
    </g>
  )
}

// ---------------------------------------------------------------------------- weight feeder (top)
function WeightFeeder({ snap }: { snap: Snapshot }) {
  const { sig } = snap
  const tok = sig.tok_shift || sig.tok_mac
  const t = sig.tok_tag >= 0 ? unCmdTag(sig.tok_tag) : null
  const y = 24
  return (
    <g>
      <rect x={GX} y={y} width={GW} height={52} rx={10} fill="#0f1530" stroke={tok ? '#e7a83c' : '#26315f'} />
      <text x={GX + 16} y={y + 22} className="fill-sub-100 font-sans text-[14px] font-semibold">Weight feeder</text>
      <text x={GX + 16} y={y + 40} className="font-mono text-[12px]" fill={tok ? '#e7a83c' : '#7d88b8'}>
        {tok ? `token entering row 0: ${sig.tok_mac ? `MAC with w = ${sig.tok_w}${t ? ` = W[${t.u}][${t.idx - 7}]` : ''}` : 'shift only (fill)'}${sig.tok_first ? ', first' : ''}${sig.tok_last ? ', last' : ''}` : 'no token this cycle'}
      </text>
      {Array.from({ length: 8 }, (_, j) => (
        <line key={j} x1={GX + j * STEP + CELL / 2} y1={y + 52} x2={GX + j * STEP + CELL / 2} y2={GY - 4}
          stroke={tok ? '#e7a83c' : '#26315f'} strokeWidth={1.4} markerEnd={tok ? 'url(#arr-ctl)' : 'url(#arr-dim)'} />
      ))}
    </g>
  )
}

// ---------------------------------------------------------------------------- results leaving the top
function ResultsTop({ snap }: { snap: Snapshot }) {
  const { sig } = snap
  if (!sig.top_res_valid) return null
  return (
    <g>
      {Array.from({ length: 8 }, (_, j) => (
        <text key={j} x={GX + j * STEP + CELL / 2} y={GY - 52} textAnchor="middle" className="font-mono text-[11px]" fill="#5fcf8c">
          {num(sig.top_res[j])}
        </text>
      ))}
      <text x={GX + GW + 8} y={GY - 52} className="font-sans text-[12px]" fill="#5fcf8c">to the rescalers</text>
    </g>
  )
}

// ---------------------------------------------------------------------------- pixel feeders (right)
function Feeders({ snap }: { snap: Snapshot }) {
  return timed('feeders', () => feeders(snap))
}
function feeders(snap: Snapshot) {
  const { st, sig } = snap
  return (
    <g>
      <text x={FX} y={GY - 14} className="fill-sub-100 font-sans text-[14px] font-semibold">Pixel feeders</text>
      {Array.from({ length: 8 }, (_, i) => {
        const y = GY + i * STEP
        const sh = sig.fd_cmd_shift[i]
        const into = sig.pe_shift_in[8 * i + 7]
        const ask = sig.fd_ptag[i] >= 0 ? unPosTag(sig.fd_ptag[i]) : null
        const out = sig.feeder_ptag[i] >= 0 ? unPosTag(sig.feeder_ptag[i]) : null
        return (
          <g key={i} className="cursor-help" onMouseEnter={() => useApp.getState().setHover(hoverFeeder(i))} onMouseLeave={() => useApp.getState().setHover(null)}>
            <line x1={FX - 4} y1={y + 34} x2={GX + GW + 4} y2={y + 34} stroke={into ? '#45c4e6' : '#26315f'} strokeWidth={1.6}
              markerEnd={into ? 'url(#arr-dp)' : 'url(#arr-dim)'} />
            <rect x={FX} y={y + 6} width={196} height={CELL - 12} rx={8} fill="#0f1530" stroke={sh || into ? '#45c4e6' : '#26315f'} />
            <text x={FX + 12} y={y + 26} className="fill-sub-300 font-sans text-[12px]">row {i}</text>
            {sig.px_rd_en[i] ? <text x={FX + 184} y={y + 26} textAnchor="end" className="font-mono text-[11px]" fill="#d46ba8">SRAM read</text> : null}
            <text x={FX + 12} y={y + 46} className="font-mono text-[11.5px]" fill={into ? '#45c4e6' : '#7d88b8'}>
              {into && out ? `gives ${sig.feeder_px[i]} = I[${out.r}][${out.c}]` : ask ? `asks I[${ask.r}][${ask.c}]` : 'idle'}
            </text>
            <text x={FX + 12} y={y + 60} className="font-mono text-[10.5px] fill-sub-600">word {st.fd.word_q[i].toString(16).padStart(8, '0')}</text>
          </g>
        )
      })}
    </g>
  )
}

// ---------------------------------------------------------------------------- side panels
function Panel({ title, children, note }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-lg border border-sub-800 bg-sub-950/85 p-3 backdrop-blur">
      <h3 className="text-[13.5px] font-semibold text-sub-100">{title}</h3>
      {note && <p className="mb-2 mt-0.5 text-[12px] leading-snug text-sub-400">{note}</p>}
      {children}
    </section>
  )
}

function PixelPanel({ snap }: { snap: Snapshot }) {
  const n = useApp((s) => s.pe)
  const engine = useApp((s) => s.engine)
  if (n === null) return null
  return (
    <Panel title="Its output pixel, term by term">
      <OutputPixel n={n} snap={snap} engine={engine} />
    </Panel>
  )
}

function PeCard({ snap, job }: { snap: Snapshot; job: Job }) {
  const n = useApp((s) => s.pe)
  const selectPe = useApp((s) => s.selectPe)
  if (n === null)
    return <Panel title="Pick a PE" note="Click any PE to see what it computes and where its numbers come from." >{null}</Panel>
  const { st, sig } = snap
  const pe = st.pe
  const i = n >> 3, j = n & 7
  const t = pe.tag_q[n] >= 0 ? unCmdTag(pe.tag_q[n]) : null
  const px = pe.x_tag[n] >= 0 ? unPosTag(pe.x_tag[n]) : null
  const mac = pe.mac_q[n]
  const v = t ? t.idx - 7 : 0
  return (
    <Panel title={`PE(${i}, ${j})`} note={t ? `Owns output pixel out[${t.r0 + i}][${t.c0 + j}] of the tile at (${t.r0}, ${t.c0}).` : 'No token in this PE right now.'}>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 font-mono text-[12px]">
        <dt className="text-sub-400">x_q</dt><dd className="text-dp">{pe.x_q[n]}{px && <span className="text-sub-400"> = I[{px.r}][{px.c}]</span>}</dd>
        <dt className="text-sub-400">w_q</dt><dd className="text-ctl">{pe.w_q[n]}{t && mac ? <span className="text-sub-400"> = W[{t.u}][{v}]</span> : null}</dd>
        <dt className="text-sub-400">acc</dt><dd className="text-sub-100">{num(pe.acc[n])}</dd>
        {mac ? (<>
          <dt className="text-sub-400">this cycle</dt>
          <dd className="text-hot">{pe.first_q[n] ? '0' : num(pe.acc[n])} + {pe.x_q[n]} × {pe.w_q[n]} = {num(sig.pe_acc_next[n])}</dd>
        </>) : null}
        {sig.pe_finish[n] ? (<><dt className="text-sub-400">finished</dt><dd className="text-out">the sum goes into res and starts moving up</dd></>) : null}
      </dl>
      <p className="mt-2 text-[12px] leading-snug text-sub-400">
        {mac ? (pe.first_q[n] ? 'First MAC of the tile: the sum restarts from 0.' : pe.last_q[n] ? `Last MAC of the tile: all ${job.K * job.K} products are added.` : 'A multiply-accumulate: the token says mac.')
          : pe.shift_q[n] ? 'Shift only: the pixel moves one PE to the left, no multiplication.' : 'Nothing to do this cycle.'}
      </p>
      <button className="mt-2 text-[12px] text-sub-400 underline-offset-2 hover:text-sub-100 hover:underline" onClick={() => selectPe(null)}>Clear selection</button>
    </Panel>
  )
}

/** The input image with the pixels being multiplied this cycle. */
function ImageMap({ snap, job }: { snap: Snapshot; job: Job }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const N = job.N
  const base = useMemo(() => {
    const img = new ImageData(N, N)
    let hi = 1
    for (const v of job.image) hi = Math.max(hi, v)
    for (let p = 0; p < N * N; p++) {
      const v = 24 + (job.image[p] / hi) * 150      // contrast stretched: small values stay visible
      img.data.set([v * 0.75, v * 0.85, v * 1.1, 255], p * 4)
    }
    const cv = document.createElement('canvas')
    cv.width = N; cv.height = N
    cv.getContext('2d')!.putImageData(img, 0, 0)
    return cv
  }, [job, N])
  const { st } = snap
  useEffect(() => timed('imageMap', () => {
    const cv = ref.current
    if (!cv) return
    const S = Math.floor(300 / N)
    if (cv.width !== N * S) { cv.width = N * S; cv.height = N * S }
    const ctx = cv.getContext('2d')!
    ctx.imageSmoothingEnabled = false
    ctx.drawImage(base, 0, 0, N * S, N * S)
    // the input window of the current tile
    const t0 = st.pe.tag_q.find((t) => t >= 0)
    if (t0 !== undefined && t0 >= 0) {
      const t = unCmdTag(t0)
      ctx.strokeStyle = '#e7a83c'; ctx.setLineDash([4, 3]); ctx.lineWidth = 1.5
      ctx.strokeRect(t.c0 * S, t.r0 * S, Math.min(8 + job.K - 1, N - t.c0) * S, Math.min(8 + job.K - 1, N - t.r0) * S)
      ctx.setLineDash([])
    }
    // pixels in a PE that multiplies now
    for (let n = 0; n < 64; n++) {
      if (st.pe.x_tag[n] < 0) continue
      const p = unPosTag(st.pe.x_tag[n])
      if (p.r >= N || p.c >= N) continue
      ctx.fillStyle = st.pe.mac_q[n] ? '#ff7a59' : '#45c4e688'
      ctx.fillRect(p.c * S + 1, p.r * S + 1, S - 2, S - 2)
    }
  }), [base, st, snap.cycle, N, job.K])
  return (
    <Panel title={`Input image, ${N} × ${N}`} note="Orange: pixels being multiplied this cycle. Blue: pixels sitting in a PE. Dashed: the pixels the current tile needs.">
      <canvas ref={ref} className="w-full cursor-crosshair rounded" style={{ imageRendering: 'pixelated' }}
        onMouseMove={(e) => {
          const b = e.currentTarget.getBoundingClientRect()
          const c = Math.floor(((e.clientX - b.left) / b.width) * N), r = Math.floor(((e.clientY - b.top) / b.height) * N)
          if (r >= 0 && r < N && c >= 0 && c < N) useApp.getState().setHover(hoverPixel(r, c))
        }}
        onMouseLeave={() => useApp.getState().setHover(null)} />
    </Panel>
  )
}

function KernelMap({ snap, job }: { snap: Snapshot; job: Job }) {
  // which weight each array row multiplies by now ("wi:row,wi:row"), the memo key of the grid
  const parts: string[] = []
  for (let i = 0; i < 8; i++) {
    if (!snap.st.pe.mac_q[8 * i]) continue
    const t = unCmdTag(snap.st.pe.tag_q[8 * i])
    parts.push(`${t.u * job.K + t.idx - 7}:${i}`)
  }
  return (
    <Panel title={`Kernel, ${job.K} × ${job.K}`} note="Highlighted: the weights the array rows use this cycle (row numbers in the corner). Each row is one weight behind the row above.">
      <KernelGrid job={job} used={parts.join(',')} />
    </Panel>
  )
}

const KernelGrid = memo(function KernelGrid({ job, used }: { job: Job; used: string }) {
  return timed('kernelGrid', () => kernelGrid(job, used))
})

function kernelGrid(job: Job, used: string) {
  const K = job.K
  const rowsOf = new Map<number, number[]>()
  for (const p of used ? used.split(',') : []) {
    const [wi, i] = p.split(':').map(Number)
    rowsOf.set(wi, [...(rowsOf.get(wi) ?? []), i])
  }
  const size = Math.min(34, Math.floor(296 / K))
  return (
    <div className="grid gap-[2px]" style={{ gridTemplateColumns: `repeat(${K}, ${size}px)` }}>
      {job.kernel.map((w, k) => {
        const rows = rowsOf.get(k)
        return (
          <div key={k} onMouseEnter={() => useApp.getState().setHover(hoverWeight(Math.floor(k / K), k % K))} onMouseLeave={() => useApp.getState().setHover(null)}
            className="relative flex cursor-help items-center justify-center rounded-[3px] font-mono"
            style={{ height: size, fontSize: size > 24 ? 11 : 8, background: rows ? '#e7a83c' : '#141b3a', color: rows ? '#0a0f1f' : '#7d88b8' }}>
            {size > 16 ? w : ''}
            {rows && size > 24 ? <span className="absolute right-0.5 top-0 text-[8px] leading-none">{rows.join('')}</span> : null}
          </div>
        )
      })}
    </div>
  )
}
