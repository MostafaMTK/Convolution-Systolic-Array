// The Optimizations tab: a design's optimizations step by step. Each step says what was slow,
// what the design does instead and what it buys; a small demo shows the idea, and a button
// jumps into the real simulation at a cycle where it happens.
import { useState } from 'react'
import { PRESETS } from '../data/repo'
import { D } from '../designs/active'
import { useApp } from '../store'
import { Race } from './Race'
import type { OptimDesign, OptimStep, SimJump } from './types'

export function OptimView({ data }: { data: OptimDesign }) {
  const [i, setI] = useState(0)
  const step = data.steps[i]
  return (
    <div className="substrate h-full w-full overflow-y-auto">
      <div className="mx-auto flex max-w-[1240px] flex-col gap-4 p-4 md:p-5">
        <header className="rounded-xl border border-sub-800 bg-sub-950/80 px-5 py-4">
          <p className="text-[12px] text-sub-400">{D.name} design</p>
          <h2 className="text-[22px] font-semibold leading-tight text-sub-100">{D.dataflow}</h2>
          <p className="mt-1 text-[14px] font-medium text-sub-200">{data.headline}</p>
          <p className="mt-2 max-w-[90ch] text-[13px] leading-relaxed text-sub-300">{data.intro}</p>
        </header>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[270px_minmax(0,1fr)]">
          <nav className="flex flex-col gap-1.5" aria-label="Steps">
            {data.steps.map((s, k) => (
              <button key={s.id} onClick={() => setI(k)} aria-current={k === i}
                className={`flex items-start gap-2.5 rounded-lg border px-3 py-2 text-left ${k === i ? 'border-dp/70 bg-sub-850' : 'border-sub-800 bg-sub-950/60 hover:border-sub-600'}`}>
                <span className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full font-mono text-[11px] font-semibold ${k === i ? 'bg-dp text-sub-950' : 'bg-sub-800 text-sub-300'}`}>{k + 1}</span>
                <span className={`text-[13px] leading-snug ${k === i ? 'font-semibold text-sub-100' : 'text-sub-300'}`}>{s.title}</span>
              </button>
            ))}
          </nav>
          <Step key={step.id} s={step} n={i + 1} total={data.steps.length} onNext={i + 1 < data.steps.length ? () => setI(i + 1) : undefined} />
        </div>

        <Race />
      </div>
    </div>
  )
}

function Step({ s, n, total, onNext }: { s: OptimStep; n: number; total: number; onNext?: () => void }) {
  const Demo = s.Demo
  return (
    <article className="flex min-w-0 flex-col gap-3 rounded-xl border border-sub-800 bg-sub-950/80 p-4 md:p-5">
      <div>
        <p className="text-[11.5px] text-sub-400">Step {n} of {total}</p>
        <h3 className="text-[18px] font-semibold leading-snug text-sub-100">{s.title}</h3>
      </div>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <Box tone="#ff7a59" title="The problem" text={s.problem} />
        <Box tone="#45c4e6" title="The idea" text={s.idea} />
        <Box tone="#5fcf8c" title="What it buys" text={s.gain} />
      </div>
      {Demo && (
        <div className="rounded-lg border border-sub-800 bg-[#0d1229] p-3 md:p-4">
          <Demo />
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {s.sim && <SimButton j={s.sim} />}
        {onNext && <button onClick={onNext} className="ml-auto rounded-md border border-sub-700 px-3 py-1.5 text-[12.5px] text-sub-200 hover:border-sub-400 hover:text-sub-100">Next step →</button>}
      </div>
    </article>
  )
}

function Box({ tone, title, text }: { tone: string; title: string; text: string }) {
  return (
    <div className="rounded-lg border border-sub-800 p-3" style={{ borderTopColor: tone, borderTopWidth: 2 }}>
      <div className="text-[11.5px] font-semibold" style={{ color: tone }}>{title}</div>
      <p className="mt-1 text-[13px] leading-relaxed text-sub-200">{text}</p>
    </div>
  )
}

/** The next cycle (after the current one, wrapping round) where the step happens, or -1. */
function findCycle(j: SimJump): number {
  const { engine, cycle } = useApp.getState()
  for (let k = 1; k <= engine.cycles; k++) {
    const c = (cycle + k) % engine.cycles
    if (j.find(engine.at(c))) return c
  }
  return -1
}

function SimButton({ j }: { j: SimJump }) {
  const test = useApp((s) => s.test)
  const [missing, setMissing] = useState(false)
  const go = () => {
    const c = findCycle(j)
    if (c < 0) return setMissing(true)
    setMissing(false)
    useApp.getState().set({ cycle: c, view: j.view, playing: false, ...(j.memUnit ? { memUnit: j.memUnit } : {}) })
  }
  const preset = PRESETS.find((p) => p.name === j.preset)
  return (
    <>
      <button onClick={go} className="rounded-md border border-dp/70 bg-dp/10 px-3 py-1.5 text-[12.5px] font-medium text-dp hover:bg-dp/20">{j.label} in the simulation →</button>
      {missing && preset && (
        <span className="flex flex-wrap items-center gap-2 text-[12px] text-sub-300">
          Job {test.name} never does this.
          <button className="rounded-md border border-sub-700 px-2 py-1 text-sub-100 hover:border-sub-400"
            onClick={() => { useApp.getState().loadTest(preset); setMissing(false); setTimeout(go, 0) }}>
            Load {preset.name} ({preset.jobs.map((x) => `N=${x.N} K=${x.K}`).join(', ')}) and show it
          </button>
        </span>
      )}
    </>
  )
}
