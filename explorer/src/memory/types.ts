// A design's memory view: how its units move data through its RAMs. Each design draws
// its own (the RAM layouts differ); the view is loaded only when its tab is opened.
import type { ComponentType, LazyExoticComponent } from 'react'

export interface MemoryDesign {
  View: ComponentType | LazyExoticComponent<ComponentType>
}
