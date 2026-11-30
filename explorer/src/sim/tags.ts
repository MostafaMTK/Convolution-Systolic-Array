// Shadow tags: small packed integers that travel with the data (not part of the RTL).

/** A command of the sequencer: tile (r0, c0), kernel row u, stream index idx. */
export const cmdTag = (r0: number, c0: number, u: number, idx: number) =>
  r0 | (c0 << 7) | (u << 14) | (idx << 19)

export const unCmdTag = (t: number) => ({
  r0: t & 127, c0: (t >> 7) & 127, u: (t >> 14) & 31, idx: (t >> 19) & 63,
})

/** A pixel position (image or output): row R, column C. */
export const posTag = (r: number, c: number) => (r << 7) | c
export const unPosTag = (t: number) => ({ r: (t >> 7) & 127, c: t & 127 })
