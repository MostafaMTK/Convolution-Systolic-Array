// The designs under test, with the signals each one compares against its iverilog trace.
import { readFileSync } from 'node:fs'
import { DESIGNS } from '../src/designs/active'
import type { Check } from '../src/designs/check'
import type { DesignDef } from '../src/designs/types'
import { parseIn } from '../src/sim/jobs'
import { CHECKS as base } from '../src/designs/base/checks'
import { CHECKS as pipeline } from '../src/designs/pipeline/checks'
import { CHECKS as baseOptimized } from '../src/designs/base-optimized/checks'
import { CHECKS as weightStationary } from '../src/designs/weight-stationary/checks'
import { CHECKS as wsOptimized } from '../src/designs/ws-optimized/checks'

const CHECKS: Record<string, Check[]> = { base, pipeline, 'base-optimized': baseOptimized, 'weight-stationary': weightStationary, 'ws-optimized': wsOptimized }

export const ALL: { design: DesignDef; checks: Check[] }[] = DESIGNS.map((design) => ({ design, checks: CHECKS[design.id] ?? [] }))

const repo = new URL('../../', import.meta.url).pathname
export const load = (t: string) => parseIn(t, readFileSync(`${repo}tests/public/${t}.in`, 'utf8'))
export const design = (id: string) => DESIGNS.find((d) => d.id === id)!
