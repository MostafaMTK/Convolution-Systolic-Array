// =============================================================================
// active.ts - every design the explorer can show, and the one shown now
// =============================================================================
// The design comes from the page address (#<id>, or ?design=<id>); switching designs reloads the page,
// so every module can read the active design once (D) without subscribing to changes.
// Tests do not use D: they build an Engine with a design of their choice.
// =============================================================================
import type { DesignDef } from './types'
import { base } from './base'
import { pipeline } from './pipeline'
import { baseOptimized } from './base-optimized'
import { weightStationary } from './weight-stationary'
import { wsOptimized } from './ws-optimized'

export const DESIGNS: DesignDef[] = [base, pipeline, baseOptimized, weightStationary, wsOptimized]

// The hash is the only part of the address a hosted copy (a shared artifact page) passes on.
const fromHash = (): string | null => {
  try { return (globalThis.location?.hash ?? '').replace(/^#/, '') || null } catch { return null }
}

function pick(): DesignDef {
  let id = fromHash()
  if (!DESIGNS.some((d) => d.id === id)) {
    try { id = new URLSearchParams(globalThis.location?.search ?? '').get('design') } catch { /* no window */ }
  }
  return DESIGNS.find((d) => d.id === id) ?? DESIGNS[0]
}

/** The design on screen. */
export const D: DesignDef = pick()

/** Shows another design: the address gets #<id> (and loses ?design=), then the page reloads. */
/** The tab open when the design was switched, for the next design to open on (read once). */
export const VIEW_KEY = 'conv-accel-explorer-switch-view'
export function switchDesign(id: string, view?: string): void {
  try { if (view) localStorage.setItem(VIEW_KEY, view) } catch { /* opens on the block diagram */ }
  const u = new URL(globalThis.location.href)
  u.searchParams.delete('design')
  u.hash = id
  try { history.replaceState(null, '', u.toString()) } catch { globalThis.location.hash = id }
  globalThis.location.reload()
}

// a design typed or pasted into the address (#<id>) is shown too
try {
  globalThis.addEventListener?.('hashchange', () => {
    const id = fromHash()
    if (id && id !== D.id && DESIGNS.some((d) => d.id === id)) globalThis.location.reload()
  })
} catch { /* no window */ }
