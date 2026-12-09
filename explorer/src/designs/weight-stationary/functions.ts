// The weight-stationary design's function groups: the named, dashed frames of its logic views.
// Plain data (only a type import), so tools/schematics.ts can load it under node.
import type { FunctionGroup } from '../../logic/functions.ts'

export const FUNCTIONS: Record<string, FunctionGroup[]> = {
  'controller.v': [
    { title: 'Layer 1: the job FSM', about: 'The state machine that walks a job through its phases, and the flags it gives the other blocks.',
      signals: ['state', 'next_state', 'ready', 'job_accept', 'load_kernel', 'load_image', 'out_active', 'done'] },
    { title: 'Job constants', about: 'N, K, M and s, held for the whole job, and the numbers that follow from them (split mode for K ≤ 4, segment length).',
      signals: ['n', 'k', 'scale', 'shift', 'k_sq', 'n_sq', 'out_pixels', 'wout', 'kernel_words', 'image_words', 'total_words', 'big', 'split', 'r_step', 'l_raw', 'l_round', 'seg_len'] },
    { title: 'Layer 2: the segment sequencer', about: 'Which output row r and kernel chunk ci come next, the one pending, and the one streaming now.',
      signals: ['phase', 'nx_r', 'nx_ci', 'seg_left', 'nx_final', 'pending', 'pend_cnt', 'pd_r', 'cur_r', 'pd_ci', 'cur_ci', 'cur_valid', 'j'] },
    { title: 'Room in the output buffer, and the weight load', about: 'A segment of final rows starts only when the circular buffer has room and the next chunk\'s weights are loaded.',
      signals: ['pair_end', 'band_end', 'room_end', 'room_ok', 'cur_open', 'wl_quiet', 'wl_ok', 'decide', 'seq_done'] },
    { title: 'The command of this cycle', about: 'The commands to the weight feeder (load a chunk), the pixel feeders (start a segment) and the psum feeder.',
      signals: ['switch', 's_r', 's_ci', 's_j', 's_on', 's_v', 's_v2', 'wl_start', 'wl_ci', 'fd_start', 'fd_ra', 'fd_v0w',
        'cmd_v', 'cmd_v2', 'cmd_b', 'cmd_m', 'cmd_rd', 'cmd_f', 'cmd_sw'] },
  ],
  'input_side.v': [
    { title: 'Word counters and the handshake', about: 'Counts kernel and image words and decides in_ready.',
      signals: ['k_count', 'i_count', 'kernel_in', 'image_in', 'in_ready', 'take', 'take_k', 'take_i', 'kernel_done', 'image_done'] },
    { title: 'The row realigner', about: 'Shifts the stream so that every row (image or kernel) starts on a fresh word.',
      signals: ['row', 'col', 'hold', 'finished', 'len', 'take_r', 'left_in_row', 'row_ends', 'm', 'bytes_now', 'combined', 'word_addr', 'k2'] },
    { title: 'Write channel A', about: 'The word for the current row, to the image RAM (or the kernel area of the output RAM).',
      signals: ['ia_en', 'ia_bank', 'ia_addr', 'ia_data', 'ia_mask'] },
    { title: 'Pending tail word (channel B)', about: 'When a row ends inside a word, the bytes left over are written on the next cycle.',
      signals: ['pend_en', 'pend_bank', 'pend_addr', 'pend_data', 'pend_mask', 'ib_en', 'ib_bank', 'ib_addr', 'ib_data', 'ib_mask'] },
  ],
  'pixel_feeder.v': [
    { title: 'Segment start, passed down the chain', about: 'A segment\'s start, image row and first column reach feeder i one cycle after feeder i-1.',
      signals: ['dly', 'tc', 'active', 'ra_q', 'v0w_q'] },
    { title: 'Read phases of the two streams', about: 'Each feeder reads stream A and stream B on its own phases of an 8-cycle round, so the 4 feeders on a port take turns.',
      signals: ['PH_A', 'PH_B', 'rd_a', 'rd_b', 'img_row', 'word', 'rd_en', 'rd_addr'] },
    { title: 'S1 and S2: the read travels', about: 'The read request moves two stages while the SRAM answers.',
      signals: ['s1_read', 's1_b', 's1_bank', 's1_rowok', 's1_col', 's2_read', 's2_b', 's2_bank', 's2_rowok', 's2_col'] },
    { title: 'Word buffers and the pixel', about: 'Each stream keeps the word being used and the next one; pixels leave one per cycle, outside the image masked to 0.',
      signals: ['dout', 'masked', 'nxt_a', 'nxt_b', 'cur_a', 'cur_b', 'v', 'pixel'] },
  ],
  'psum_feeder.v': [
    { title: 'The command, delayed', about: 'The psum command waits while a parked psum is read back from the output RAM.',
      signals: ['d_v', 'd_v2', 'd_f', 'd_sw', 'd_rd', 'd_b', 'rd_addr'] },
    { title: 'Into the snake', about: 'The psum that enters PE 0: 0 for a first chunk, else the parked value, with its valid, final and swap bits.',
      signals: ['p', 'pv', 'pf', 'sw', 'pv2'] },
  ],
  'weight_feeder.v': [
    { title: 'Read request', about: 'Which kernel word to read next for the chunk being loaded; the psum feeder has priority on port 1.',
      signals: ['u0', 'v0w', 'rd_n', 'rd_u', 'rd_j', 'want', 'rd_addr', 'rd_en', 'busy'] },
    { title: 'The word read last cycle', about: 'Weights outside the kernel are set to 0.', signals: ['s1_v', 's1_n', 's1_u', 's1_v0', 'dout', 'masked'] },
    { title: 'Word buffer and tokens', about: 'Weights leave one per cycle as tokens with a hop count: the PE where the count runs out keeps the weight.',
      signals: ['em_n', 'lane', 'cnt', 'b0', 'b1', 'pop', 'tok_w', 'tok_tag', 'tok_v'] },
  ],
  'pe.v': [
    { title: 'Weight token (along the snake)', about: 'A token moves one PE per cycle; tag 0 means "this weight is mine".', signals: ['wt_q', 'tag_q', 'wv_q', 'mine'] },
    { title: 'Stationary weights', about: 'The shadow weight is loaded while the active one is used; swap makes it active.', signals: ['w_sh', 'w_act'] },
    { title: 'Pixel register (counter-flow)', about: 'Pixels move the other way along the row.', signals: ['x_q'] },
    { title: 'Psum: add this PE\'s product', about: 'p_q = p_in + x × w, passed to the next PE on the snake with its valid, final and swap bits.',
      signals: ['product', 'p_q', 'pv_q', 'pf_q', 'sw_q'] },
  ],
  'output_side.v': [
    { title: 'Start a read', about: 'Reads the next word when it is complete, nothing is in flight, the output register will be free and the port is not taken.',
      signals: ['next_word', 'in_flight', 'in_flight_bank', 'in_flight_last', 'reg_free', 'port_taken', 'rd_en', 'rd_addr', 'transfer'] },
    { title: 'Output register', about: 'The word arrives, unused bytes of the last word cleared, and waits for out_ready.', signals: ['dout', 'keep', 'out_data', 'out_valid'] },
    { title: 'Progress', about: 'Counts the words the host took.', signals: ['words_sent', 'all_sent'] },
  ],
  'image_ram.v': [
    { title: 'Port 0 and port 1 of each bank', about: 'Writes and the reads of feeders 0..3 on port 0, feeders 4..7 on port 1.',
      signals: ['p0_csb', 'p0_web', 'p0_mask', 'p0_addr', 'p0_din', 'p1_csb', 'p1_addr'] },
    { title: 'The two SRAM macros', about: 'Even image rows in bank 0, odd rows in bank 1.', signals: ['u_bank0', 'u_bank1'] },
    { title: 'Catch the words read', about: 'The macro outputs are valid on one edge only; they are kept in registers for the feeders.',
      signals: ['p0_rd_q', 'p1_rd_q', 'p0_dout_bank0', 'p0_dout_bank1', 'p1_dout_bank0', 'p1_dout_bank1'] },
  ],
  'out_ram.v': [
    { title: 'Port 0 and port 1 of each bank', about: 'Port 0 writes (kernel, results, parked psums); port 1 reads: psums first, then weights, then the output side.',
      signals: ['p0_csb', 'p0_web', 'p0_mask', 'p0_addr', 'p0_din', 'p1_csb', 'p1_addr'] },
    { title: 'The two SRAM macros', about: 'Output buffer, parked psums and the kernel.', signals: ['u_bank0', 'u_bank1'] },
  ],
}
