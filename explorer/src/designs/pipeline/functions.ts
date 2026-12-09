// The pipeline design's function groups: the named, dashed frames of its logic views.
// Plain data (only a type import), so tools/schematics.ts can load it under node.
import type { FunctionGroup } from '../../logic/functions.ts'

export const FUNCTIONS: Record<string, FunctionGroup[]> = {
  'controller.v': [
    { title: 'LOAD stage', about: 'Takes a job from the host while another may compute, picks its kernel slot, and loads its kernel and image.',
      signals: ['fstate', 'next_fstate', 'ready', 'job_accept', 'take', 'load_kernel', 'load_image', 'l_slot', 'l_n', 'l_k', 'l_scale', 'l_shift', 'l_k_sq', 'l_kernel_words', 'l_n_sq', 'l_image_words'] },
    { title: 'COMPUTE stage: the job\'s own copy', about: 'N, K, M and s copied from LOAD when the job starts computing, and the numbers that follow from them.',
      signals: ['cstate', 'c_n', 'c_k', 'c_scale', 'c_shift', 'c_slot', 'c_base', 'next_base', 'c_wout', 'c_out_pixels', 'c_total', 'stream_len', 'period', 'flush'] },
    { title: 'Room for a new band in the shared ring', about: 'A band may start only when the 256-word output ring has room for it.',
      signals: ['band_start', 'band_end_px', 'band_end_w', 'ahead', 'room_ok'] },
    { title: 'Tile walk counters', about: 'Where the command sequencer is: tile (r0, c0), kernel row u, position idx, weight index wi.',
      signals: ['r0', 'c0', 'u', 'idx', 'wi', 'phase', 'seq_done', 'last_tile_in_band', 'last_band'] },
    { title: 'The command for this position', about: 'Whether a command is issued this cycle, and the command itself (shift, mac, first, last, weight, row, column).',
      signals: ['issue', 'is_shift', 'is_mac', 'is_first', 'is_last', 'cmd_shift', 'cmd_mac', 'cmd_first', 'cmd_last', 'cmd_wi', 'cmd_row', 'cmd_col'] },
    { title: 'Released image rows', about: 'Rows below the band being computed are no longer needed, so the next job may load into them.',
      signals: ['img_rel_row', 'rel_pending', 'rel_wait', 'img_free_all'] },
    { title: 'Tile handed to the writer', about: 'The tile whose results come out next, with its job\'s Wout, word count, first word and output rule.',
      signals: ['tile_r0', 'tile_c0', 'tile_last_in_band', 'tile_last_band', 'tile_wout', 'tile_total', 'tile_base', 'tile_scale', 'tile_shift', 't_wout', 't_out_pixels', 't_total'] },
    { title: 'OUTPUT stage: the job queue', about: 'How many jobs wait to be sent, and the entry pushed to the output side when a job starts computing.',
      signals: ['o_count', 'q_end'] },
  ],
  'input_side.v': [
    { title: 'Word counters and the handshake', about: 'Counts kernel and image words and decides in_ready.',
      signals: ['k_count', 'i_count', 'kernel_done', 'image_in', 'in_ready', 'take', 'take_k', 'take_i', 'image_done'] },
    { title: 'Waiting for free banks', about: 'While the previous job still computes or writes, a word waits until its image rows are released and its bank is not in use.',
      signals: ['k_busy', 'row_free', 'bank_busy', 'pend_busy', 'pend_write'] },
    { title: 'Kernel: straight into the kernel area', about: 'Kernel words go to the output RAM unchanged.', signals: ['k_wr_addr'] },
    { title: 'Image: the row realigner', about: 'Shifts the pixel stream so that every image row starts on a fresh word.',
      signals: ['row', 'col', 'finished', 'hold', 'left_in_row', 'row_ends', 'm', 'bytes_now', 'combined', 'word_addr', 'ia_en', 'ia_mask'] },
    { title: 'Pending third word', about: 'When a row ends inside a word, the bytes left over are written one cycle later on channel B.',
      signals: ['pend_en', 'pend_bank', 'pend_addr', 'pend_data', 'pend_mask'] },
  ],
  'pixel_feeder.v': [
    { title: 'S0: address of the pixel', about: 'Which image word holds the pixel this command asks for.', signals: ['image_row', 'rd_en', 'rd_addr'] },
    { title: 'Pass the command on', about: 'The command goes to the feeder of the next row one cycle later.', signals: ['next_shift', 'next_row', 'next_col'] },
    { title: 'S1 and S2 registers', about: 'The read travels down the pipeline; the SRAM word is caught in word_q.', signals: ['s1_read', 's1_bank', 's1_lane', 's2_lane', 'word_q'] },
    { title: 'S2: pick the pixel', about: 'Takes the byte of the pixel out of the 4-pixel word.', signals: ['pixel'] },
  ],
  'weight_feeder.v': [
    { title: 'S0: which kernel word holds weight wi', about: 'Reads a new kernel word every fourth weight.', signals: ['rd_en', 'rd_addr'] },
    { title: 'S1 / S2: control bits wait for their weight', about: 'shift, mac, first and last travel two stages, like the weight.',
      signals: ['s1_shift', 's1_mac', 's1_first', 's1_last', 'tok_shift', 'tok_mac', 'tok_first', 'tok_last'] },
    { title: 'S1 / S2: the weight', about: 'The kernel word is caught in word_q and the weight byte picked from it.',
      signals: ['s1_read', 's1_bank', 's1_lane', 's2_lane', 'word_q', 'tok_w'] },
  ],
  'pe.v': [
    { title: 'Token pipeline (to the PE below)', about: 'The weight and the control bits move down one row per cycle.', signals: ['shift_q', 'mac_q', 'first_q', 'last_q', 'w_q'] },
    { title: 'Pixel register (from the right)', about: 'Takes the right neighbour\'s pixel when the token says shift.', signals: ['x_q'] },
    { title: 'Multiply-accumulate', about: 'acc += x × w; the first MAC of a tile starts from 0.', signals: ['product', 'acc_next', 'acc'] },
    { title: 'Result path (up)', about: 'A finished sum is born here, or the one from below is passed up.', signals: ['finish_tile', 'res_q', 'res_valid_q'] },
  ],
  'rescale.v': [
    { title: 'Stage 1: multiply', about: 'sum × M.', signals: ['product'] },
    { title: 'Stage 2: round, shift, clamp', about: 'Adds half, shifts right by s, clamps to 255.', signals: ['half', 'sum', 'rounded', 'pixel'] },
    { title: 'Valid bit travels with the data', about: 'Two stages, like the data.', signals: ['valid_1', 'valid_out'] },
  ],
  'output_writer.v': [
    { title: 'Which output row', about: 'The row of the tile being written, and which of its 8 pixels lie inside the image.', signals: ['row_idx', 'r', 'row_in', 'col_ok'] },
    { title: 'Place the 8 bytes', about: 'Shifts the row to its byte position inside 3 consecutive words.', signals: ['q', 'w0', 'placed', 'placed_mask', 'w1', 'w2'] },
    { title: 'Write channels A and B', about: 'Cycle A writes words w0 and w0+1, one per bank.',
      signals: ['wa_en', 'wa_bank', 'wa_addr', 'wa_data', 'wa_mask', 'wb_en', 'wb_addr'] },
    { title: 'Pending third word (cycle B)', about: 'Word w0+2 is kept in registers and written the next cycle.', signals: ['pend_en', 'pend_word', 'pend_data', 'pend_mask'] },
    { title: 'Band complete: words_ready', about: 'After the last row of a band, tells the output side how many words are complete.',
      signals: ['band_end_q', 'ready_update', 'new_ready', 'words_ready'] },
  ],
  'output_side.v': [
    { title: 'The job queue', about: 'Up to two jobs: where each ends in the ring, and how many bytes its last word holds.',
      signals: ['q_count', 'e0_end', 'e0_lb', 'e1_end', 'e1_lb', 'job_end', 'to_e0', 'in_e0', 'cur_end', 'cur_lb', 'done'] },
    { title: 'Start a read', about: 'Reads the next word when it is complete, nothing is in flight, the output register will be free and the weight feeder leaves the bank.',
      signals: ['avail', 'have', 'rd_en', 'rd_addr', 'reg_free', 'transfer', 'port_taken', 'next_word', 'in_flight', 'in_flight_bank', 'in_flight_last', 'in_flight_lb'] },
    { title: 'Output register', about: 'The word arrives, unused bytes of a job\'s last word cleared, and waits for out_ready.', signals: ['dout', 'keep', 'out_valid', 'out_data'] },
    { title: 'Progress', about: 'Counts the words the host took, as an absolute word number.', signals: ['sent_abs'] },
  ],
  'image_ram.v': [
    { title: 'Port 0 of each bank: a write, else a read by feeders 0–3', about: 'Write channel A first, then B; otherwise the read request of feeder 0..3. busy tells the input side a bank is in use.',
      signals: ['busy', 'p0_csb', 'p0_web', 'p0_mask', 'p0_addr', 'p0_din'] },
    { title: 'Port 1 of each bank: a read by feeders 4–7', about: 'The read request of feeder 4..7 that targets this bank.', signals: ['p1_csb', 'p1_addr'] },
    { title: 'The two SRAM macros', about: 'Even image rows in bank 0, odd rows in bank 1.', signals: ['u_bank0', 'u_bank1'] },
  ],
  'out_ram.v': [
    { title: 'Port 0 of each bank: the write for this bank', about: 'Write channel A or B, whichever targets this bank.', signals: ['p0_csb', 'p0_web', 'p0_mask', 'p0_addr', 'p0_din'] },
    { title: 'Port 1 of each bank: a read', about: 'The weight feeder first, otherwise the output side.', signals: ['p1_csb', 'p1_addr'] },
    { title: 'The two SRAM macros', about: 'Output buffer at addresses 0..127, kernel at 128..159.', signals: ['u_bank0', 'u_bank1'] },
  ],
}

/** The group an element belongs to, by the signal it builds. */
