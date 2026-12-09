import { ReactFlowProvider } from '@xyflow/react'
import { ROLE_COLOR, ROLE_NAME } from './graph/overview'
import { D, DESIGNS, switchDesign } from './designs/active'
import { useApp, useSnap } from './store'
import { JobDialog } from './ui/JobDialog'
import { Transport } from './ui/Transport'
import { CodePanel } from './views/CodePanel'
import { Overview } from './views/Overview'
import { Waveform } from './views/Waveform'
import { Explainer } from './views/Explainer'
import { LogicView } from './views/LogicView'
import { Wiring } from './views/Wiring'
import { hasLogic } from './logic/active'
import { OptimTab } from './optim/registry'
import { Suspense, useEffect } from 'react'

function TopBar() {
  const { test, engine, view, waveOpen, explainOpen, follow, mode, setView, set, setFollow, setMode } = useApp()
  const full = mode === 'full'
  const ok = engine.passed()
  const all = ok.every(Boolean)
  const tab = (v: typeof view, label: string) => (
    <button onClick={() => setView(v)} aria-pressed={view === v}
      className={`rounded-md px-3 py-1.5 text-[13px] font-medium ${view === v ? 'bg-sub-800 text-sub-100' : 'text-sub-400 hover:text-sub-100'}`}>
      {label}
    </button>
  )
  return (
    <header className="flex shrink-0 flex-wrap items-center gap-x-5 gap-y-2 border-b border-sub-800 bg-sub-950 px-4 py-2.5">
      <div className="flex items-center gap-2.5">
        <svg width="22" height="22" viewBox="0 0 16 16" aria-hidden><rect width="16" height="16" rx="3" fill="#141b3a" />
          {[0, 1, 2].map((r) => [0, 1, 2].map((c) => <rect key={`${r}${c}`} x={2.5 + c * 4} y={2.5 + r * 4} width="3" height="3" rx=".6" fill={r === 1 && c === 1 ? '#ff7a59' : '#45c4e6'} />))}
        </svg>
        <div>
          <h1 className="text-[15px] font-semibold leading-tight text-sub-100">conv_accel, explained</h1>
          <p className="max-w-[52ch] text-[12px] leading-tight text-sub-400">{D.tagline}</p>
        </div>
      </div>
      <DesignPicker />
      <nav className="flex gap-1 rounded-lg border border-sub-800 p-0.5">
        {tab('overview', 'Block diagram')}
        {tab('array', D.arrayTab)}
        {D.MEMORY && tab('memory', 'Memory')}
        {OptimTab && tab('optim', 'Optimizations')}
      </nav>
      <div className="flex rounded-lg border border-sub-800 p-0.5" role="radiogroup" aria-label="How much to show">
        {(['simple', 'full'] as const).map((m) => (
          <button key={m} role="radio" aria-checked={mode === m} onClick={() => setMode(m)}
            title={m === 'simple' ? 'Only the essentials: the diagram, the job and the cycles' : 'Every teaching feature: explanations, the code debugger, the waveform, the tour'}
            className={`rounded-md px-3 py-1.5 text-[13px] font-medium ${mode === m ? 'bg-sub-800 text-sub-100' : 'text-sub-400 hover:text-sub-100'}`}>
            {m === 'simple' ? 'Simple' : 'Full'}
          </button>
        ))}
      </div>
      <div className="ml-auto flex items-center gap-3">
        <button onClick={() => set({ jobOpen: true })}
          className="flex items-center gap-2 rounded-md border border-sub-700 bg-sub-900 px-3 py-1.5 text-[13px] text-sub-100 hover:border-sub-400">
          <span className="font-mono">{test.name}</span>
          <span className="text-sub-400">{test.jobs.map((j) => `N=${j.N} K=${j.K} M=${j.M} s=${j.s}`).join('; ')}</span>
          <span className="text-dp">Change job</span>
        </button>
        <span className={`text-[12.5px] ${all ? 'text-out' : 'text-hot'}`}
          title="The words the simulated chip sent, compared with the gold model (model/gold.py)">
          {all ? `Output matches the gold model (${ok.length} job${ok.length > 1 ? 's' : ''})` : 'Output differs from the gold model'}
        </span>
        {full && <>
        <button onClick={() => set({ explainOpen: !explainOpen })} aria-pressed={explainOpen}
          className={`rounded-md border px-2.5 py-1.5 text-[12.5px] ${explainOpen ? 'border-dp/60 text-dp' : 'border-sub-700 text-sub-300 hover:border-sub-400 hover:text-sub-100'}`}>
          Explain
        </button>
        <button onClick={() => setFollow(!follow)} aria-pressed={follow} title="The code panel follows the simulation, like a debugger (F)"
          className={`rounded-md border px-2.5 py-1.5 text-[12.5px] ${follow ? 'border-hot/70 text-hot' : 'border-sub-700 text-sub-300 hover:border-sub-400 hover:text-sub-100'}`}>
          Follow in code
        </button>
        <button onClick={() => set({ waveOpen: !waveOpen })} aria-pressed={waveOpen}
          className="rounded-md border border-sub-700 px-2.5 py-1.5 text-[12.5px] text-sub-300 hover:border-sub-400 hover:text-sub-100">
          {waveOpen ? 'Hide waveform' : 'Show waveform'}
        </button>
        </>}
      </div>
    </header>
  )
}

/** Which RTL version is simulated. Switching reloads the page on the other design. */
function DesignPicker() {
  return (
    <label className="flex items-center gap-2 text-[12.5px] text-sub-400" title={D.about}>
      Design
      <select value={D.id} onChange={(e) => switchDesign(e.target.value, useApp.getState().view)} aria-label="RTL design (its dataflow)"
        className="rounded-md border border-sub-700 bg-sub-900 px-2 py-1.5 text-[13px] font-medium text-sub-100 hover:border-sub-400">
        {DESIGNS.map((d) => <option key={d.id} value={d.id} title={`${d.name} design`}>{d.dataflow}</option>)}
      </select>
    </label>
  )
}

/** About the selected block, over the diagram. */
function Inspector() {
  const selected = useApp((s) => s.selected)
  const { select, openCode, setView } = useApp.getState()
  const snap = useSnap()
  const explainOpen = useApp((s) => s.explainOpen)
  const wiring = useApp((s) => s.wiring)
  const b = D.BLOCKS.find((x) => x.id === selected)
  if (!b && explainOpen) return null
  if (!b) return (
    <div className="pointer-events-none absolute right-4 top-4 max-w-[320px] rounded-lg border border-sub-800 bg-sub-950/85 px-4 py-3 text-[12.5px] leading-relaxed text-sub-300 backdrop-blur">
      Click a block to read what it does, or press Logic on it to see inside. {wiring ? 'Every pin is one signal; hover a wire or pin for its value. Scroll to zoom, drag to pan.' : 'Each dot on a cable is one signal, lit when active. Tick Detailed wiring to see every signal as a pin and a wire.'} Press Play below to watch data move.
    </div>
  )
  return (
    <div className="absolute right-4 top-4 w-[360px] rounded-lg border bg-sub-950/92 p-4 shadow-2xl shadow-black/40 backdrop-blur"
      style={{ borderColor: ROLE_COLOR[b.role] }}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-[16px] font-semibold text-sub-100">{b.title}</h2>
          <p className="font-mono text-[11.5px] text-sub-400">{b.module}, {b.instance}</p>
        </div>
        <button className="text-[12.5px] text-sub-400 hover:text-sub-100" onClick={() => select(null)}>Close</button>
      </div>
      <p className="mt-2 text-[13px] leading-relaxed text-sub-200">{b.about}</p>
      {b.badge && <p className="mt-2 font-mono text-[12px]" style={{ color: ROLE_COLOR[b.role] }}>Now: {b.badge(snap)}</p>}
      <p className="mt-1 text-[11.5px] text-sub-400">Role: {ROLE_NAME[b.role]}</p>
      <div className="mt-3 flex gap-2">
        {b.file && <button className="rounded-md border border-sub-700 px-2.5 py-1 text-[12.5px] text-sub-100 hover:border-sub-400" onClick={() => openCode({ file: b.file! })}>Show the code</button>}
        {hasLogic(b.id) && <button className="rounded-md border border-sub-700 px-2.5 py-1 text-[12.5px] text-sub-100 hover:border-sub-400" onClick={() => useApp.getState().openLogic(b.id)}>Logic view</button>}
        {b.drill && <button className="rounded-md border px-2.5 py-1 text-[12.5px] font-medium" style={{ borderColor: ROLE_COLOR[b.role], color: ROLE_COLOR[b.role] }} onClick={() => setView(b.drill!)}>Open the array view</button>}
      </div>
    </div>
  )
}

export function App() {
  const view = useApp((s) => s.view)
  const wiring = useApp((s) => s.wiring)
  const waveOpen = useApp((s) => s.waveOpen)
  const jobOpen = useApp((s) => s.jobOpen)
  const explainOpen = useApp((s) => s.explainOpen)
  const full = useApp((s) => s.mode === 'full')
  // F toggles the debugger view (Full mode)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest?.('input,select,textarea') || e.ctrlKey || e.metaKey || e.altKey) return
      const s = useApp.getState()
      if ((e.key === 'f' || e.key === 'F') && s.mode === 'full') s.setFollow(!s.follow)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  return (
    <div className="flex h-full flex-col">
      <TopBar />
      <div className="flex min-h-0 flex-1">
        {full && explainOpen && <Explainer />}
        <main className="relative min-w-0 flex-1">
          {view === 'overview' ? (
            wiring && D.WIRING ? <><Wiring /><Inspector /></> : <ReactFlowProvider><Overview /><Inspector /></ReactFlowProvider>
          ) : view === 'array' ? <Suspense fallback={null}><D.ArrayView /></Suspense> : view === 'memory' && D.MEMORY ? <Suspense fallback={null}><D.MEMORY.View /></Suspense> : view === 'logic' ? <LogicView /> : view === 'optim' && OptimTab ? <Suspense fallback={null}><OptimTab /></Suspense> : <Suspense fallback={null}><D.ArrayView /></Suspense>}
        </main>
        <CodePanel />
      </div>
      <Transport />
      {full && waveOpen && <Waveform />}
      {jobOpen && <JobDialog />}
    </div>
  )
}
