// =============================================================================
// active.ts - every design the explorer can show, and the one shown now
// =============================================================================
// The design comes from the page address (?design=<id>); switching designs reloads the page,
// so every module can read the active design once (D) without subscribing to changes.
// Tests do not use D: they build an Engine with a design of their choice.
// =============================================================================
import type { DesignDef } from './types'
import { base } from './base'
import { pipeline } from './pipeline'
import { baseOptimized } from './base-optimized'
import { weightStationary } from './weight-stationary'

export const DESIGNS: DesignDef[] = [base, pipeline, baseOptimized, weightStationary]

function pick(): DesignDef {
  let id: string | null = null
  try { id = new URLSearchParams(globalThis.location?.search ?? '').get('design') } catch { /* no window */ }
  return DESIGNS.find((d) => d.id === id) ?? DESIGNS[0]
}

/** The design on screen. */
export const D: DesignDef = pick()

/** Shows another design (reloads the page with ?design=<id>, keeping the other parameters). */
export function switchDesign(id: string): void {
  const u = new URL(globalThis.location.href)
  u.searchParams.set('design', id)
  globalThis.location.assign(u.toString())
}
