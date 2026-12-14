// What the ws-optimized design's wires mean. Wires shared with the base design keep its text.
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
  in_p: 'The psum entering snake position 0.', in_sw: 'The swap bit entering the snake (also slot 0 of the segment for the writer).',
  tok_w: 'A weight token (no tag: the first PE with a free shadow register keeps it).', tok_v: 'A token is present.',
  mid_p: 'The psum leaving position 31 (split mode).', out_p: 'The psum leaving position 63.',
  out_sw: 'The swap bit leaving position 63: the next slot is slot 0 of a segment.',
  c_en: 'Write into the output RAM (a parked psum, or the oldest pending output word).',
  words_ready: 'Output words complete in the circular buffer.', port_busy: 'Port 1 is used by the psum feeder this cycle.',
  rows_done: 'Image rows already written into the ring.', free_row: 'Rows below this are no longer read: their ring slots may be reused.',
  pend_busy: 'The input side writes a row tail next cycle: the weight feeder keeps off that bank.',
  wt_rd_en: 'The weight feeder reads a kernel word (port 0 of the image RAM).', init: 'The writer\'s counters are reset (loading the kernel, and a few cycles after a job starts).',
}

export function meaning(name: string): string | undefined {
  return S[name] ?? baseMeaning(name)
}
