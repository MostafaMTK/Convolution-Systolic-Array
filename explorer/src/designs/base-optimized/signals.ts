// What the base-optimized design's wires mean. Wires shared with the base design keep its text.
import { meaning as baseMeaning } from '../base/signals'

const S: Record<string, string> = {
  state: 'The controller phase: IDLE, LOAD_KERNEL, COMPUTE (the image loads meanwhile), FINISH or DONE.',
  load_image: 'The input side may take image words: in this design that is the whole COMPUTE phase.',
  rows_done: 'Image rows 0 .. rows_done-1 are completely written into the ring.',
  free_row: 'Ring slots of image rows below this one may be overwritten.',
  rows_read: 'Output rows already read out of the output buffer.',
  rows_ready: 'Output rows complete in the output buffer (whole bands).',
  img_p0_busy: 'A pixel, bottom or weight read uses port 0 of that image-RAM bank: no write there this cycle.',
  k_wr_word: 'Kernel word number: it is written to address 192 + word in both image-RAM banks.',
  cmd_drain: 'Command: every finished sum moves up one row (2, 4, .., 14 cycles after the last MAC).',
  cmd_emit: 'Command: the top row now holds a finished tile row (1, 3, .., 15 after the last MAC).',
  cmd_load: 'Command: x ← shadow pixel, the window of the next kernel row (v = 0 of rows 1..K-1).',
  cmd_cap: 'Command: shadow ← pixel of the PE below (v = 1).',
  cmd_bot: 'Command: the bottom feeder reads image row r0 + u + 8.',
  cmd_lane: 'Which byte of its kernel word the weight is.',
  cmd_pop: 'The last weight used from the queued kernel word.',
  cmd_slot: 'Ring slot of image row r0 + u (feeder i adds i).',
  bottom_px: 'The 8 pixels of the image row below the array, for row 7 to capture.',
  wt_req: 'The weight feeder wants a kernel word (its queue has room).',
  wt_gnt: 'A port of the image RAM is free for it this cycle.',
  wt_word: 'Which kernel word it asks for.',
  wt_dout: 'The kernel word arriving (one cycle after the grant).',
  tok_drain: 'Token bit: move the sums up one row.', tok_load: 'Token bit: x ← shadow pixel.',
  tok_cap: 'Token bit: shadow ← pixel below.', tok_emit: 'Not for the array: the top row is a result.',
  wr_en: 'The output writer writes a word of an output row.', wr_addr: 'Output row r mod 16, word.',
  os_dout: 'The output word read from the output buffer.',
}

export function meaning(name: string): string | undefined {
  return S[name] ?? baseMeaning(name)
}
