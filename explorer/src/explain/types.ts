import type { Snapshot } from '../sim/engine'
import type { Engine } from '../sim/engine'

/** What the explainer shows for the thing under the mouse. Rebuilt every cycle from live values. */
export interface Explanation {
  title: string
  /** short role line under the title */
  kind?: string
  body?: string
  /** label / value / meaning */
  rows?: { label: string; value?: string; meaning?: string }[]
  /** a worked formula with live numbers */
  formula?: string
  /** what happens on the next clock edge */
  next?: string
  note?: string
}

export interface Hover {
  /** stable id, so the same hover does not re-trigger */
  key: string
  make: (snap: Snapshot, engine: Engine) => Explanation
}
