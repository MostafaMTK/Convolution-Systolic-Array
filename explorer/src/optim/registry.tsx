// The Optimizations tab of the active design, loaded on demand (its demos are not needed until
// the tab is opened).
import { lazy, type ComponentType, type LazyExoticComponent } from 'react'
import { D } from '../designs/active'

const BY_ID: Record<string, () => Promise<{ Optim: ComponentType }>> = {
  base: () => import('../designs/base/optim'),
  'base-optimized': () => import('../designs/base-optimized/optim'),
  pipeline: () => import('../designs/pipeline/optim'),
  'weight-stationary': () => import('../designs/weight-stationary/optim'),
  'ws-optimized': () => import('../designs/ws-optimized/optim'),
}

export const OptimTab: LazyExoticComponent<ComponentType> | null =
  BY_ID[D.id] ? lazy(() => BY_ID[D.id]().then((m) => ({ default: m.Optim }))) : null
