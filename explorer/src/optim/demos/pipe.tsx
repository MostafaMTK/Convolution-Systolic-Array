// Demos of the pipeline design: jobs overlapped in three stages, each stage with its own copy
// of the job's numbers, two kernel slots, image rows released early, one shared output ring.
import { useState } from 'react'
import { DESIGNS } from '../../designs/active'
import { PRESETS } from '../../data/repo'
import { useApp } from '../../store'
import { JobTimeline } from '../Race'
import { C, Fig, Legend, Player, Stat, useFrames } from '../kit'

/** The current job on the base and on the pipeline, phase by phase (real simulations). */
export function OverlapDemo() {
  const test = useApp((s) => s.test)
  const two = DESIGNS.filter((d) => d.id === 'base' || d.id === 'pipeline')
  const p4 = PRESETS.find((p) => p.name === 'p4')
  return (
    <div className="flex flex-col gap-3 pl-7">
      {test.jobs.length < 2 && p4 && (
        <p className="-ml-7 text-[12.5px] text-sub-300">
          This job has one job only, so nothing can overlap.{' '}
          <button className="rounded-md border border-sub-700 px-2 py-0.5 text-sub-100 hover:border-sub-400" onClick={() => useApp.getState().loadTest(p4)}>Load p4 (three jobs back to back)</button>
        </p>
      )}
      <JobTimeline key={test.name} designs={two} />
    </div>
  )
}

const JOBS = [{ N: 16, K: 2 }, { N: 40, K: 7 }, { N: 16, K: 3 }, { N: 32, K: 5 }]
export function StageDemo() {
  const f = useFrames(JOBS.length + 2, 0, 1)
  const t = f.t
  const at = (k: number) => (t - k >= 0 && t - k < JOBS.length ? t - k : -1)
  const stage = (x: number, name: string, j: number, what: string) => (
    <g transform={`translate(${x},20)`}>
      <rect width={190} height={120} rx={8} fill={j >= 0 ? '#16314a' : C.idle} stroke={j >= 0 ? C.pixel : C.edge} />
      <text x={12} y={20} fontSize={13} fill={C.text}>{name}</text>
      <text x={12} y={38} fontSize={11} fill={C.dim}>{what}</text>
      {j >= 0 ? <>
        <text x={12} y={66} fontSize={14} fill={C.fill}>{`job ${j + 1}`}</text>
        <text x={12} y={86} fontSize={11} fill={C.text}>{`its own N = ${JOBS[j].N}, K = ${JOBS[j].K}`}</text>
        <text x={12} y={104} fontSize={11} fill={C.dim}>{name === 'OUTPUT' ? 'words in the ring' : `kernel slot ${j % 2}`}</text>
      </> : <text x={12} y={70} fontSize={12} fill={C.pad}>empty</text>}
    </g>
  )
  return (
    <div className="flex flex-col gap-3">
      <Fig w={640} h={250} label="Jobs moving through the three stages">
        {stage(0, 'LOAD', at(0), 'kernel + image come in')}
        {stage(220, 'COMPUTE', at(1), 'the array works')}
        {stage(440, 'OUTPUT', at(2), 'the last words go out')}
        <text x={0} y={170} fontSize={11.5} fill={C.text}>kernel slots in the output RAM</text>
        {[0, 1].map((s) => {
          const owner = [at(0), at(1)].find((j) => j >= 0 && j % 2 === s) ?? -1
          return (
            <g key={s} transform={`translate(${s * 220},180)`}>
              <rect width={190} height={36} rx={6} fill={owner >= 0 ? '#4a3a1d' : C.idle} stroke={C.edge} />
              <text x={12} y={23} fontSize={12} fill={owner >= 0 ? C.fill : C.pad}>{`slot ${s}: ${owner >= 0 ? `kernel of job ${owner + 1}` : 'free'}`}</text>
            </g>
          )
        })}
        <text x={0} y={240} fontSize={11} fill={C.dim}>Base: one job at a time, so the next job waits for done before even its kernel can come in.</text>
      </Fig>
      <Player f={f} label={`step ${t}`} />
    </div>
  )
}

/** Image rows of job A are released band by band; job B's rows go into them. */
export function ReleaseDemo() {
  const NA = 40, K = 5, NB = 32
  const bands = Math.ceil((NA - K + 1) / 8)
  const f = useFrames(bands + 4, 0, 1.5)
  const b = f.t                                  // band of job A in work (b >= bands: job A done)
  const released = Math.min(NA, 8 * b)           // rows below the band in work: no tile needs them
  const bWritten = Math.min(NB, Math.max(0, released - 4))  // job B's input lags a little behind
  return (
    <div className="flex flex-col gap-3">
      <Fig w={640} h={230} label="Image RAM rows of two jobs">
        <text x={0} y={14} fontSize={12} fill={C.text}>{b < bands ? `job A computes band ${b} (rows ${8 * b} … ${Math.min(NA, 8 * b + K + 7) - 1})` : 'job A has finished computing'}</text>
        {Array.from({ length: 64 }, (_, R) => {
          const inA = R < NA, need = inA && R >= 8 * b && R < 8 * b + K + 7 && b < bands
          const isB = R < bWritten
          const fill = isB ? C.out : !inA ? C.idle : R < released ? '#2b3566' : need ? C.mac : C.fill
          return (
            <g key={R} transform={`translate(${(R % 16) * 40},${30 + Math.floor(R / 16) * 44})`}>
              <rect width={36} height={36} rx={4} fill={fill} />
              <text x={18} y={15} textAnchor="middle" fontSize={9} fill="#0a0f1f">{R}</text>
              <text x={18} y={29} textAnchor="middle" fontSize={9} fill="#0a0f1f">{isB ? `B${R}` : inA ? `A${R}` : ''}</text>
            </g>
          )
        })}
      </Fig>
      <Player f={f} label={b < bands ? `band ${b}` : 'A done'} />
      <Legend items={[[C.fill, 'job A rows still needed'], [C.mac, 'rows the band in work reads'], ['#2b3566', 'released: no tile needs them'], [C.out, 'job B rows, written into released rows']]} />
      <div className="flex flex-wrap gap-2"><Stat k="job B rows in before job A ends" v={`${Math.min(NB, Math.max(0, 8 * bands - 4))} of ${NB}`} tone={C.mac} /><Stat k="base" v="0: B waits for A's done" tone={C.hot} /></div>
    </div>
  )
}

/** One output ring of 256 words, numbered across jobs, and the queue of job ends. */
export function QueueDemo() {
  const A = 100, B = 150
  const f = useFrames(28, 0, 3)
  const t = f.t
  const readyA = Math.min(A, t * 14), readyB = t > 7 ? Math.min(B, (t - 7) * 12) : 0
  const ready = readyA < A ? readyA : A + readyB
  const sent = Math.max(0, Math.min(ready, (t - 2) * 10))
  const q = [sent < A ? `e0_end = ${A}` : null, t > 7 && sent < A + B ? `${sent < A ? 'e1' : 'e0'}_end = ${A + B}` : null].filter(Boolean)
  return (
    <div className="flex flex-col gap-3">
      <Fig w={660} h={190} label="The shared output ring">
        <text x={0} y={14} fontSize={12} fill={C.text}>256-word ring: absolute word w lives at w mod 256</text>
        {Array.from({ length: 64 }, (_, k) => {
          const lo = k * 4
          // the newest absolute word in this group of 4 slots
          const abs = ready > lo ? lo + 256 * Math.floor((ready - 1 - lo) / 256) : -1
          const job = abs < 0 ? -1 : abs < A ? 0 : abs < A + B ? 1 : -1
          const gone = abs >= 0 && abs + 3 < sent
          return <rect key={k} x={k * 10.2} y={26} width={9.2} height={40} rx={2} fill={job < 0 ? C.idle : job === 0 ? C.pixel : C.out} opacity={gone ? 0.25 : 1} />
        })}
        <text x={0} y={90} fontSize={11.5} fill={C.text}>{`written (ready) up to word ${ready} · sent up to word ${sent}`}</text>
        <text x={0} y={112} fontSize={11.5} fill={C.text}>output job queue:</text>
        {q.map((x, k) => (
          <g key={k} transform={`translate(${120 + k * 150},98)`}><rect width={140} height={22} rx={5} fill="#2a2440" stroke={C.edge} /><text x={8} y={15} fontSize={11.5} fill={C.fill}>{x}</text></g>
        ))}
        <text x={0} y={150} fontSize={11} fill={C.dim}>The output side sends job A's words up to e0_end, raises done for job A, and goes on with job B</text>
        <text x={0} y={166} fontSize={11} fill={C.dim}>without a gap. Job B's words land behind job A's in the same ring.</text>
      </Fig>
      <Player f={f} label={`step ${t}`} />
      <Legend items={[[C.pixel, 'job A words'], [C.out, 'job B words'], [C.idle, 'free'], ['#45c4e640', 'already sent']]} />
    </div>
  )
}
