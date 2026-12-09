// What the weight-stationary design's wires mean. Wires shared with the base design keep its text.
import { meaning as baseMeaning } from '../base/signals'

const S: Record<string, string> = {
  fd_start: 'Start pulse for the pixel feeders: a new segment begins (it reaches feeder i 8·i cycles later).',
  fd_ra: 'First image row of the segment, r + u0.', fd_v0w: 'First kernel column of the chunk, in words (0 or 2).',
  wl_start: 'The weight feeder starts loading a kernel chunk.', wl_ci: 'Which 8 × 8 kernel chunk.',
  wl_busy: 'The weight feeder still has tokens to send.',
  cmd_v: 'Psum command: a real output pixel enters the snake.', cmd_v2: 'Split mode: one enters the second half too.',
  cmd_b: 'Stream: 0 = output row r (A), 1 = row r + 1 (B).', cmd_m: 'Output column of the psum.',
  cmd_rd: 'Start from the psum the previous chunk parked.', cmd_f: 'This is the last chunk: the sum is final.',
  cmd_sw: 'Swap bit: every PE takes its shadow weight as the new chunk passes.',
  parity: 'Cycle parity: which stream the psums leaving the snake belong to.', split: 'K ≤ 4: the snake is cut into two halves.',
  in_p: 'The psum entering snake position 0.', in_pv: 'It is a real output pixel.', in_pf: 'It is in its last chunk.',
  in_sw: 'The swap bit entering the snake.', in2_pv: 'Split mode: a new psum enters position 32.',
  tok_w: 'A weight token.', tok_tag: 'Its target snake position (hops left).', tok_v: 'A token is present.',
  mid_p: 'The psum leaving position 31 (split mode).', out_p: 'The psum leaving position 63.',
  out_pv: 'It belongs to a real output pixel.', out_pf: 'It is final (not parked for another chunk).',
  c0_en: 'Write into output-RAM bank 0.', c1_en: 'Write into output-RAM bank 1.',
  words_ready: 'Output words complete in the circular buffer.', port_busy: 'Port 1 of that bank is used by a feeder this cycle.',
}

export function meaning(name: string): string | undefined {
  return S[name] ?? baseMeaning(name)
}
