// Terms the weight-stationary explanations use.
import { GLOSSARY as BASE } from '../base/glossary'

export const GLOSSARY: Record<string, { term: string; def: string }> = {
  ...BASE,
  snake: { term: 'snake', def: 'The path the partial sums take through the 64 PEs: row 0 right to left, row 1 left to right, and so on.' },
  chunk: { term: 'kernel chunk', def: 'An 8 × 8 piece of the kernel: one for K ≤ 8, four for K = 9..16.' },
  segment: { term: 'segment', def: 'One pair of output rows (four in split mode) computed with one kernel chunk.' },
  stream: { term: 'streams A and B', def: 'Two output rows interleaved cycle by cycle, so every PE does useful work every cycle.' },
  shadow_w: { term: 'shadow weight', def: 'A second weight register in each PE, loaded by tokens while the current chunk computes.' },
}
