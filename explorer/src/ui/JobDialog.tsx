import { useState } from 'react'
import { PRESETS } from '../data/repo'
import { D } from '../designs/active'
import { checkJob, makeJob, type DataKind, type Test } from '../sim/jobs'
import { useApp } from '../store'

const KINDS: [DataKind, string][] = [
  ['small', 'Small values (0 to 7), easy to follow'], ['random', 'Random (0 to 255)'], ['ramp', 'Ramp (0, 1, 2, ...)'],
  ['ones', 'All ones'], ['max', 'All 255'],
]

function Num({ label, value, set, min, max, hint }: { label: string; value: number; set: (v: number) => void; min: number; max: number; hint: string }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-[12.5px] text-sub-200">{label} <span className="text-sub-400">({hint})</span></span>
      <input type="number" value={value} min={min} max={max} onChange={(e) => set(+e.target.value)}
        className="rounded-md border border-sub-700 bg-sub-950 px-2 py-1.5 font-mono text-[13px] text-sub-100" />
    </label>
  )
}

export function JobDialog() {
  const { test, loadTest, set } = useApp()
  const [N, setN] = useState(16), [K, setK] = useState(3), [M, setM] = useState(1), [s, setS] = useState(0)
  const [kind, setKind] = useState<DataKind>('small'), [seed, setSeed] = useState(1)
  const [pin, setPin] = useState(0), [pout, setPout] = useState(0)
  const close = () => set({ jobOpen: false })
  const job = makeJob(N, K, M, s, kind, seed)
  const err = checkJob(job)
  const run = (t: Test) => { loadTest(t); close() }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-sub-950/70 p-4 backdrop-blur-sm" onClick={close}>
      <div role="dialog" aria-modal="true" aria-label="Choose a job"
        className="max-h-[92vh] w-[min(880px,100%)] overflow-y-auto rounded-xl border border-sub-700 bg-sub-900 p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}>
        <div className="flex items-baseline justify-between">
          <h2 className="text-[18px] font-semibold text-sub-100">Choose what the chip computes</h2>
          <button className="text-[13px] text-sub-400 hover:text-sub-100" onClick={close}>Close</button>
        </div>
        <p className="mt-1 max-w-[70ch] text-[13px] text-sub-300">
          A job is one convolution: an N × N image of 8-bit pixels, a K × K kernel of 8-bit weights, and the output rule
          out = round(sum × M / 2^s), clamped to 255. Pick one of the course's public tests, or make your own.
        </p>

        <h3 className="mt-5 text-[14px] font-semibold text-sub-100">Public tests</h3>
        <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
          {PRESETS.map((t) => (
            <button key={t.name} onClick={() => run(t)}
              className={`rounded-lg border p-3 text-left hover:border-dp ${t.name === test.name ? 'border-dp bg-sub-850' : 'border-sub-700 bg-sub-950'}`}>
              <div className="flex items-baseline justify-between">
                <span className="font-mono text-[13px] font-medium text-sub-100">{t.name}</span>
                <span className="font-mono text-[11.5px] text-sub-400">{t.jobs.map((j) => `N${j.N} K${j.K}`).join(', ')}</span>
              </div>
              <div className="mt-1 text-[12.5px] text-sub-300">{D.PRESET_NOTES[t.name] ?? ''}</div>
            </button>
          ))}
        </div>

        <h3 className="mt-6 text-[14px] font-semibold text-sub-100">Your own job</h3>
        <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Num label="N" hint="image size, 16 to 64" value={N} set={setN} min={16} max={64} />
          <Num label="K" hint="kernel size, 2 to 16" value={K} set={setK} min={2} max={16} />
          <Num label="M" hint="scale, 1 to 255" value={M} set={setM} min={1} max={255} />
          <Num label="s" hint="shift, 0 to 31" value={s} set={setS} min={0} max={31} />
          <label className="col-span-2 flex flex-col gap-1">
            <span className="text-[12.5px] text-sub-200">Data</span>
            <select value={kind} onChange={(e) => setKind(e.target.value as DataKind)}
              className="rounded-md border border-sub-700 bg-sub-950 px-2 py-1.5 text-[13px] text-sub-100">
              {KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </label>
          <Num label="Seed" hint="for random data" value={seed} set={setSeed} min={0} max={99999} />
          <div />
          <Num label="Input stalls" hint="% of words delayed" value={pin} set={setPin} min={0} max={100} />
          <Num label="Output stalls" hint="% of cycles paused" value={pout} set={setPout} min={0} max={100} />
        </div>
        <div className="mt-4 flex items-center gap-3">
          <button disabled={!!err}
            onClick={() => run({ name: `N${N} K${K}`, jobs: [job], stallIn: [pin, 4], stallOut: [pout, 6], startDelay: 0, seed })}
            className="rounded-md bg-dp px-4 py-2 text-[13.5px] font-semibold text-sub-950 hover:brightness-110 disabled:opacity-40">
            Run this job
          </button>
          <span className="text-[12.5px] text-sub-400">
            {err ?? `${(N - K + 1) ** 2} output pixels, ${Math.ceil((N - K + 1) / 8) ** 2} tiles of 8 × 8.`}
          </span>
        </div>
      </div>
    </div>
  )
}
