// Terms the base-optimized explanations use.
import { GLOSSARY as BASE } from '../base/glossary'

export const GLOSSARY: Record<string, { term: string; def: string }> = {
  ...BASE,
  shadow: { term: 'shadow pixel', def: 'A second pixel register in each PE. It captures the window of the next kernel row from the PE below, so that row starts without refilling the array.' },
  drain: { term: 'drain', def: 'Finished sums leave the array through acc itself: each drain step copies the sum of the PE below.' },
  ring: { term: 'image ring', def: '24 image rows in a circle. The image keeps streaming in while the array works; row R replaces row R - 24 once no band needs it.' },
  skid: { term: 'skid buffer', def: 'A spare output register. A word read early can wait there, so the output side never misses a cycle.' },
}
