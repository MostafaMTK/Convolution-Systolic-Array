import { create } from 'zustand'
import { Engine, type Snapshot } from './sim/engine'
import type { Test } from './sim/jobs'
import { PRESETS } from './data/repo'
import type { Hover } from './explain/types'
import { BLOCKS } from './graph/overview'
import { TOUR } from './explain/tour'

export type View = 'overview' | 'array'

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
  tip: { link: string; wire: string; x: number; y: number } | null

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
  set: (p: Partial<AppState>) => void
}

/** First cycle worth looking at: the job is accepted. */
const firstInteresting = (e: Engine) => e.acceptCycle[0] ?? 0

const initial = PRESETS.find((t) => t.name === 'p1') ?? PRESETS[0]
const initialEngine = new Engine(initial)

export const useApp = create<AppState>((set, get) => ({
  engine: initialEngine,
  test: initial,
  cycle: firstInteresting(initialEngine),
  playing: false,
  speed: 8,
  view: 'overview',
  selected: null,
  code: null,
  pe: null,
  waveOpen: true,
  jobOpen: false,
  follow: false,
  explainOpen: typeof window === 'undefined' || window.innerWidth >= 1100,
  hover: null,
  tour: null,
  quizOn: false,
  zoomLevel: 1,
  routes: {},
  tip: null,

  loadTest: (t) => {
    const engine = new Engine(t)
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
  select: (id) => {
    set({ selected: id })
    // in debugger mode, selecting a block shows that block's code
    if (id && get().follow) {
      const file = BLOCKS.find((b) => b.id === id)?.file
      if (file) set({ code: { file } })
    }
  },
  openCode: (c) => set({ code: c }),
  selectPe: (n) => {
    set({ pe: n })
    // in debugger mode, picking a PE shows the PE code
    if (n !== null && get().follow) set({ code: { file: 'pe.v' } })
  },
  setHover: (h) => { if (get().hover?.key !== h?.key) set({ hover: h }) },
  tourGo: (step) => {
    if (step === null || step < 0 || step >= TOUR.length) return set({ tour: null })
    const e = get().engine
    const t = TOUR[step].setup(e)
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
    set({ follow: on, code: on ? (cur ?? { file: get().view === 'array' ? 'pe.v' : 'controller.v' }) : cur })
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
