import { create } from 'zustand'
import { Engine, type Snapshot } from './sim/engine'
import type { Test } from './sim/jobs'
import { PRESETS } from './data/repo'
import type { Hover } from './explain/types'
import { D, VIEW_KEY } from './designs/active'

export type View = 'overview' | 'array' | 'logic' | 'memory' | 'optim'
/** the memory user shown in the memory view */
export type MemUnit = 'input' | 'feeder' | 'weight' | 'writer' | 'output'
/** simple: only the essentials (the default); full: every teaching feature */
export type Mode = 'simple' | 'full'

export interface CodeTarget {
  file: string
  line?: number
  wireLine?: number
  /** several lines to mark (port connections), and the instance they belong to */
  lines?: number[]
  range?: [number, number]
  note?: string
}

interface AppState {
  mode: Mode
  /** the block whose logic view is open (view = 'logic') */
  logicBlock: string | null
  engine: Engine
  test: Test
  cycle: number
  playing: boolean
  speed: number              // cycles per second
  view: View
  selected: string | null    // block id in the overview
  code: CodeTarget | null
  pe: number | null          // selected PE (8*i + j)
  waveOpen: boolean
  jobOpen: boolean
  /** debugger mode: the code panel follows the simulation */
  follow: boolean
  /** the left explainer column */
  explainOpen: boolean
  /** the thing under the mouse, explained in the left column */
  hover: Hover | null
  /** guided tour step, or null */
  tour: number | null
  /** the "check yourself" card */
  quizOn: boolean
  /** block-diagram zoom, coarse: 0 far (wires only), 1 names, 2 names and values */
  zoomLevel: 0 | 1 | 2
  /** wire bundles moved by the user: shift of their middle segment, per link id */
  routes: Record<string, { dx: number; dy: number }>
  /** the wire under the mouse, for the small tooltip next to it */
  tip: { link: string; wire: string | null; x: number; y: number } | null
  /** the block diagram draws every signal as a pin and a wire */
  wiring: boolean
  memUnit: MemUnit
  /** memory view, pixel feeders: one feeder (0..7) or all (null) */
  memFeeder: number | null
  /** blocks moved in the detailed-wiring view, from their default places */
  wiringPos: Record<string, { dx: number; dy: number }>

  loadTest: (t: Test) => void
  setCycle: (c: number) => void
  step: (d: number) => void
  setPlaying: (p: boolean) => void
  setSpeed: (s: number) => void
  setView: (v: View) => void
  select: (id: string | null) => void
  openCode: (c: CodeTarget | null) => void
  selectPe: (n: number | null) => void
  setHover: (h: Hover | null) => void
  setFollow: (on: boolean) => void
  /** go to a tour step (null ends the tour) */
  tourGo: (step: number | null) => void
  setMode: (m: Mode) => void
  /** open the logic view of a block */
  openLogic: (id: string) => void
  setWiring: (on: boolean) => void
  /** move a block in the detailed-wiring view (save: remember it for the next visit) */
  moveBlock: (id: string, dx: number, dy: number, save?: boolean) => void
  resetWiringPos: () => void
  set: (p: Partial<AppState>) => void
}

/** First cycle worth looking at: the job is accepted. */
const firstInteresting = (e: Engine) => e.acceptCycle[0] ?? 0

// the mode is remembered between visits (storage may be missing: then the default)
const MODE_KEY = 'conv-accel-explorer-mode'
function savedMode(): Mode {
  try { return localStorage.getItem(MODE_KEY) === 'full' ? 'full' : 'simple' } catch { return 'simple' }
}
const WIRING_KEY = 'conv-accel-explorer-wiring'
function savedWiring(): boolean {
  try { return localStorage.getItem(WIRING_KEY) === '1' } catch { return false }
}
const POS_KEY = `conv-accel-explorer-wiring-pos${D.id === 'base' ? '' : `:${D.id}`}`
function savedPos(): Record<string, { dx: number; dy: number }> {
  try { return JSON.parse(localStorage.getItem(POS_KEY) ?? '{}') ?? {} } catch { return {} }
}
const savePos = (p: Record<string, { dx: number; dy: number }>) => {
  try { localStorage.setItem(POS_KEY, JSON.stringify(p)) } catch { /* not remembered */ }
}
const startMode = typeof window === 'undefined' ? 'full' : savedMode()
const wide = typeof window === 'undefined' || window.innerWidth >= 1100
// what Full mode had open, restored when coming back from Simple
let fullPanels = { explainOpen: wide, waveOpen: true, follow: false }

/** The tab to open on: the one open when the user switched designs, if this design has it. */
function startView(): View {
  try {
    const v = localStorage.getItem(VIEW_KEY)
    localStorage.removeItem(VIEW_KEY)
    if (v === 'array' || v === 'optim' || (v === 'memory' && D.MEMORY)) return v
  } catch { /* no storage */ }
  return 'overview'
}

const initial = PRESETS.find((t) => t.name === 'p1') ?? PRESETS[0]
const initialEngine = new Engine(initial, D)

export const useApp = create<AppState>((set, get) => ({
  mode: startMode,
  logicBlock: null,
  engine: initialEngine,
  test: initial,
  cycle: firstInteresting(initialEngine),
  playing: false,
  speed: 8,
  view: typeof window === 'undefined' ? 'overview' : startView(),
  selected: null,
  code: null,
  pe: null,
  waveOpen: startMode === 'full',
  jobOpen: false,
  follow: false,
  explainOpen: startMode === 'full' && wide,
  hover: null,
  tour: null,
  quizOn: false,
  zoomLevel: 1,
  routes: {},
  tip: null,
  wiring: typeof window === 'undefined' ? false : savedWiring(),
  memUnit: 'input',
  memFeeder: null,
  wiringPos: typeof window === 'undefined' ? {} : savedPos(),

  loadTest: (t) => {
    const engine = new Engine(t, D)
    set({ engine, test: t, cycle: firstInteresting(engine), playing: false, pe: null })
  },
  setCycle: (c) => {
    const e = get().engine
    set({ cycle: Math.max(0, Math.min(e.cycles - 1, Math.round(c))) })
  },
  step: (d) => get().setCycle(get().cycle + d),
  setPlaying: (p) => set({ playing: p }),
  setSpeed: (s) => set({ speed: s }),
  setView: (v) => set({ view: v }),
  moveBlock: (id, dx, dy, save) => {
    const p = { ...get().wiringPos, [id]: { dx, dy } }
    if (!dx && !dy) delete p[id]
    set({ wiringPos: p })
    if (save) savePos(p)
  },
  resetWiringPos: () => { savePos({}); set({ wiringPos: {} }) },
  setWiring: (on) => {
    try { localStorage.setItem(WIRING_KEY, on ? '1' : '0') } catch { /* not remembered */ }
    set({ wiring: on, tip: null, selected: null })
  },
  select: (id) => {
    set({ selected: id })
    // in debugger mode, selecting a block shows that block's code
    if (id && get().follow) {
      const file = D.BLOCKS.find((b) => b.id === id)?.file
      if (file) set({ code: { file } })
    }
  },
  openCode: (c) => set({ code: c }),
  selectPe: (n) => {
    set({ pe: n })
    // in debugger mode, picking a PE shows the PE code
    if (n !== null && get().follow) set({ code: { file: D.defaultFile.pe } })
  },
  setHover: (h) => { if (get().hover?.key !== h?.key) set({ hover: h }) },
  setMode: (m) => {
    if (m === get().mode) return
    try { localStorage.setItem(MODE_KEY, m) } catch { /* not remembered */ }
    if (m === 'simple') {
      const s = get()
      fullPanels = { explainOpen: s.explainOpen, waveOpen: s.waveOpen, follow: s.follow }
      set({ mode: m, explainOpen: false, waveOpen: false, follow: false, tour: null, quizOn: false, hover: null })
    } else set({ mode: m, ...fullPanels })
  },
  openLogic: (id) => set({ view: 'logic', logicBlock: id, playing: false }),
  tourGo: (step) => {
    if (step !== null && get().mode === 'simple') get().setMode('full')
    if (step === null || step < 0 || step >= D.TOUR.length) return set({ tour: null })
    const e = get().engine
    const t = D.TOUR[step].setup(e)
    set({
      tour: step, playing: false, explainOpen: true, view: t.view,
      cycle: Math.max(0, Math.min(e.cycles - 1, t.cycle)),
      selected: t.select === undefined ? get().selected : t.select,
      pe: t.pe === undefined ? get().pe : t.pe,
      ...(t.code ? { follow: true, code: { file: t.code } } : {}),
    })
  },
  setFollow: (on) => {
    const cur = get().code
    set({ follow: on, code: on ? (cur ?? { file: get().view === 'array' ? D.defaultFile.array : D.defaultFile.overview }) : cur })
  },
  set: (p) => set(p),
}))

/** The design at the current cycle. Re-renders the caller on every cycle change. */
export function useSnap(): Snapshot {
  const engine = useApp((s) => s.engine)
  const cycle = useApp((s) => s.cycle)
  return engine.at(cycle)
}

// debugging and performance checks from the browser console (dev server only)
if (import.meta.env.DEV) (window as unknown as { __app: typeof useApp }).__app = useApp
