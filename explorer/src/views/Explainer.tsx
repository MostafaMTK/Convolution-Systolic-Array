import { useEffect, useMemo, useState } from 'react'
import { GLOSSARY } from '../explain/glossary'
import { activities, phaseStory, progress } from '../explain/now'
import { question } from '../explain/quiz'
import { TOUR } from '../explain/tour'
import type { Explanation } from '../explain/types'
import { ROLE_COLOR } from '../graph/overview'
import { useApp, useSnap } from '../store'
import { Linked } from '../ui/Term'
import { timed } from '../ui/prof'

/** The left column: what is happening now, or the thing under the mouse, or a tour step. */
export function Explainer() {
  const snap = useSnap()
  const engine = useApp((s) => s.engine)
  const hover = useApp((s) => s.hover)
  const tour = useApp((s) => s.tour)
  const quizOn = useApp((s) => s.quizOn)
  const { set, tourGo } = useApp.getState()

  return (
    <aside className="flex h-full w-[clamp(260px,22vw,340px)] shrink-0 flex-col border-r border-sub-800 bg-sub-950" aria-label="Explanation">
      <div className="flex items-center justify-between border-b border-sub-800 px-4 py-2">
        <h2 className="text-[13.5px] font-semibold text-sub-100">
          {tour !== null ? `Guided tour, step ${tour + 1} of ${TOUR.length}` : hover ? 'About this' : `What happens at cycle ${snap.cycle}`}
        </h2>
        <button className="text-[12px] text-sub-400 hover:text-sub-100" onClick={() => set({ explainOpen: false })} aria-label="Hide the explanations">Hide</button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {tour !== null ? <TourCard step={tour} /> : hover ? <ExplanationCard x={hover.make(snap, engine)} /> : <Now />}
      </div>

      <div className="border-t border-sub-800 px-4 py-2.5">
        {quizOn && tour === null && <Quiz />}
        <div className="flex flex-wrap gap-2">
          {tour === null && (
            <button onClick={() => tourGo(0)} className="rounded-md bg-dp px-3 py-1.5 text-[12.5px] font-semibold text-sub-950 hover:brightness-110">
              Start the guided tour
            </button>
          )}
          <button onClick={() => set({ quizOn: !quizOn })} aria-pressed={quizOn}
            className={`rounded-md border px-3 py-1.5 text-[12.5px] ${quizOn ? 'border-ctl text-ctl' : 'border-sub-700 text-sub-300 hover:border-sub-400'}`}>
            {quizOn ? 'Hide the quiz' : 'Check yourself'}
          </button>
          <Glossary />
        </div>
      </div>
    </aside>
  )
}

function Now() {
  const snap = useSnap()
  const engine = useApp((s) => s.engine)
  const job = engine.test.jobs[engine.jobAtCycle(snap.cycle)]
  const story = timed('story', () => phaseStory(snap, job))
  const acts = timed('activities', () => activities(snap))
  const p = timed('progress', () => progress(snap, engine))
  return (
    <div className="flex flex-col gap-4">
      <section>
        <h3 className="text-[15px] font-semibold leading-snug text-sub-100">{story.title}</h3>
        <p className="mt-1 text-[13px] leading-relaxed text-sub-300"><Linked text={story.body} /></p>
      </section>
      <section>
        <h4 className="text-[12.5px] font-semibold text-sub-200">This cycle</h4>
        {acts.length ? (
          <ul className="mt-1.5 flex flex-col gap-1.5">
            {acts.map((a, k) => (
              <li key={k} className="flex gap-2 text-[12.5px] leading-snug text-sub-300">
                <span className="mt-[5px] h-2 w-2 shrink-0 rounded-sm" style={{ background: ROLE_COLOR[a.role] }} />
                <span><span className="font-medium text-sub-100">{a.block}</span> <Linked text={a.text} /></span>
              </li>
            ))}
          </ul>
        ) : <p className="mt-1 text-[12.5px] text-sub-400">Nothing moves in this cycle.</p>}
      </section>
      <section className="flex flex-col gap-2">
        <h4 className="text-[12.5px] font-semibold text-sub-200">Progress of this job</h4>
        <Bar label="Tiles computed" value={p.tilesDone} max={p.tiles} color="var(--color-dp)" />
        <Bar label="Output words sent" value={p.sent} max={p.total} color="var(--color-out)" />
        {p.computeCycles > 0 && (
          <div>
            <Bar label="PEs busy since COMPUTE started" value={Math.round(p.util * 100)} max={100} unit="%" color="var(--color-hot)" />
            <p className="mt-1 text-[11.5px] leading-snug text-sub-400">
              Below 100% because each kernel row first spends 7 cycles shifting pixels in, each stream is padded to a multiple of 4 cycles, and a band waits if the output buffer is full.
            </p>
          </div>
        )}
      </section>
      <p className="text-[11.5px] leading-snug text-sub-400">Hover a block, a wire, a PE, a pixel or a line of code to read about it here.</p>
    </div>
  )
}

function Bar({ label, value, max, color, unit }: { label: string; value: number; max: number; color: string; unit?: string }) {
  const f = max > 0 ? Math.min(1, value / max) : 0
  return (
    <div>
      <div className="flex justify-between text-[12px] text-sub-300"><span>{label}</span><span className="font-mono">{value}{unit ?? ` / ${max}`}</span></div>
      <div className="mt-1 h-1.5 rounded bg-sub-800"><div className="h-full rounded" style={{ width: `${f * 100}%`, background: color }} /></div>
    </div>
  )
}

export function ExplanationCard({ x }: { x: Explanation }) {
  return (
    <div className="flex flex-col gap-3">
      <div>
        <h3 className="text-[15px] font-semibold leading-snug text-sub-100">{x.title}</h3>
        {x.kind && <p className="text-[12px] text-sub-400">{x.kind}</p>}
      </div>
      {x.body && <p className="text-[13px] leading-relaxed text-sub-300"><Linked text={x.body} /></p>}
      {x.rows && x.rows.length > 0 && (
        <dl className="flex flex-col gap-1.5">
          {x.rows.map((r, k) => (
            <div key={k} className="rounded-md bg-sub-900 px-2.5 py-1.5">
              <div className="flex items-baseline justify-between gap-3">
                <dt className="font-mono text-[12px] text-sub-200">{r.label}</dt>
                {r.value !== undefined && <dd className="break-all text-right font-mono text-[12px] text-dp">{r.value}</dd>}
              </div>
              {r.meaning && <p className="mt-0.5 text-[11.5px] leading-snug text-sub-400">{r.meaning}</p>}
            </div>
          ))}
        </dl>
      )}
      {x.formula && <p className="rounded-md border border-hot/40 bg-hot/10 px-2.5 py-1.5 font-mono text-[12px] text-hot">{x.formula}</p>}
      {x.next && (
        <div>
          <h4 className="text-[12px] font-semibold text-sub-200">On the next clock edge</h4>
          <p className="mt-0.5 text-[12.5px] leading-snug text-sub-300"><Linked text={x.next} /></p>
        </div>
      )}
      {x.note && <p className="text-[12px] leading-snug text-sub-400"><Linked text={x.note} /></p>}
    </div>
  )
}

function TourCard({ step }: { step: number }) {
  const { tourGo } = useApp.getState()
  const t = TOUR[step]
  return (
    <div className="flex flex-col gap-3">
      <div className="flex gap-1" aria-hidden>
        {TOUR.map((_, k) => <span key={k} className={`h-1 flex-1 rounded ${k <= step ? 'bg-dp' : 'bg-sub-800'}`} />)}
      </div>
      <h3 className="text-[16px] font-semibold leading-snug text-sub-100">{t.title}</h3>
      <p className="text-[13.5px] leading-relaxed text-sub-200"><Linked text={t.body} /></p>
      <div className="mt-1 flex gap-2">
        <button onClick={() => tourGo(step - 1)} disabled={step === 0}
          className="rounded-md border border-sub-700 px-3 py-1.5 text-[12.5px] text-sub-200 hover:border-sub-400 disabled:opacity-40">Back</button>
        {step < TOUR.length - 1
          ? <button onClick={() => tourGo(step + 1)} className="rounded-md bg-dp px-3 py-1.5 text-[12.5px] font-semibold text-sub-950 hover:brightness-110">Next</button>
          : <button onClick={() => tourGo(null)} className="rounded-md bg-out px-3 py-1.5 text-[12.5px] font-semibold text-sub-950 hover:brightness-110">Finish the tour</button>}
        <button onClick={() => tourGo(null)} className="ml-auto text-[12.5px] text-sub-400 hover:text-sub-100">End tour</button>
      </div>
      <p className="text-[11.5px] text-sub-400">You can step, play and hover at any point of the tour.</p>
    </div>
  )
}

function Quiz() {
  const snap = useSnap()
  const pe = useApp((s) => s.pe)
  const step = useApp((s) => s.step)
  const q = useMemo(() => question(snap, pe), [snap.cycle, pe]) // eslint-disable-line react-hooks/exhaustive-deps
  const [guess, setGuess] = useState('')
  const [shown, setShown] = useState(false)
  useEffect(() => { setGuess(''); setShown(false) }, [q?.text])
  if (!q) return <p className="mb-2 text-[12px] text-sub-400">No question at this cycle: step to a cycle where something moves.</p>
  const right = guess.trim() !== '' && +guess === q.answer
  return (
    <div className="mb-2.5 rounded-lg border border-ctl/50 bg-ctl/10 p-2.5">
      <p className="text-[12.5px] leading-snug text-sub-100">{q.text}</p>
      <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); setShown(true) }}>
        <input value={guess} onChange={(e) => { setGuess(e.target.value); setShown(false) }} inputMode="numeric" aria-label="Your answer"
          className="w-24 rounded border border-sub-700 bg-sub-950 px-2 py-1 font-mono text-[12.5px] text-sub-100" />
        <button className="rounded border border-ctl px-2.5 text-[12.5px] text-ctl hover:bg-ctl/15">Check</button>
        <button type="button" onClick={() => step(1)} className="rounded border border-sub-700 px-2.5 text-[12.5px] text-sub-200 hover:border-sub-400">Step to see it</button>
      </form>
      {shown && (
        <p className={`mt-1.5 text-[12px] leading-snug ${right ? 'text-out' : 'text-hot'}`}>
          {right ? 'Right. ' : `Not quite: the answer is ${q.answer}. `}<span className="text-sub-300">{q.why}</span>
        </p>
      )}
    </div>
  )
}

function Glossary() {
  const [open, setOpen] = useState(false)
  return (
    <div className="relative">
      <button onClick={() => setOpen(!open)} aria-expanded={open}
        className="rounded-md border border-sub-700 px-3 py-1.5 text-[12.5px] text-sub-300 hover:border-sub-400">Glossary</button>
      {open && (
        <div className="absolute bottom-full left-0 z-50 mb-2 max-h-[60vh] w-[320px] overflow-y-auto rounded-lg border border-sub-700 bg-sub-900 p-3 shadow-2xl">
          <dl className="flex flex-col gap-2">
            {Object.values(GLOSSARY).map((g) => (
              <div key={g.term}><dt className="text-[12.5px] font-semibold text-sub-100">{g.term}</dt><dd className="text-[12px] leading-snug text-sub-300">{g.def}</dd></div>
            ))}
          </dl>
        </div>
      )}
    </div>
  )
}
