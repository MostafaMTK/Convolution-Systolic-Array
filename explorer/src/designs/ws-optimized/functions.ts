// The ws-optimized design's function groups: the named, dashed frames of its logic views.
// Plain data (only a type import), so tools/schematics.ts can load it under node.
import type { FunctionGroup } from '../../logic/functions.ts'

export const FUNCTIONS: Record<string, FunctionGroup[]> = {
  'controller.v': [
    { title: 'Layer 1: the job FSM', about: 'The state machine that walks a job through its phases (the image streams in during COMPUTE), and the flags it gives the other blocks.',
      signals: ['state', 'next_state', 'ready', 'job_accept', 'load_kernel', 'load_image', 'out_active', 'done'] },
    { title: 'Job constants (registered)', about: 'N, K, M and s, held for the whole job, and the numbers that follow from them, all in registers so no multiplier sits on a timing path.',
      signals: ['n', 'k', 'scale', 'shift', 'kernel_words_r', 'image_words_r', 'wout_r', 'out_pixels', 'total_words_r', 'big', 'split', 'r_step', 'l_raw', 'l_round', 'seg_len'] },
    { title: 'Layer 2: the segment sequencer', about: 'Which output row r and kernel chunk ci come next, the one pending, and the one streaming now.',
      signals: ['phase', 'nx_r', 'nx_ci', 'seg_left', 'nx_final', 'pending', 'pend_cnt', 'pd_r', 'cur_r', 'pd_ci', 'cur_ci', 'cur_valid', 'j'] },
    { title: 'May the next segment start?', about: 'Its weights are loaded, the image rows it reads are written, and (final rows) the circular output buffer has room: pair_end is a running sum.',
      signals: ['pair_end', 'band_step', 'band_end', 'room_end', 'room_ok', 'cur_open', 'wl_quiet', 'wl_ok', 'rows_need', 'rows_cap', 'rows_ok', 'decide', 'seq_done'] },
    { title: 'Free ring rows, writer settling', about: 'The first rows of the last decisions give free_row for the image ring; init holds the writer\'s counters while the job constants settle.',
      signals: ['hist', 'free_row', 'settle', 'init'] },
    { title: 'The command of this cycle', about: 'The commands to the weight feeder (load a chunk), the pixel feeders (start a segment) and the psum feeder.',
      signals: ['switch', 's_r', 's_ci', 's_j', 's_on', 's_v', 'wl_start', 'wl_ci', 'fd_start', 'fd_ra', 'fd_v0w', 'cmd_b', 'cmd_m', 'cmd_rd', 'cmd_sw'] },
  ],
  'input_side.v': [
    { title: 'Word counters and the handshake', about: 'Counts kernel and image words and decides in_ready: the ring must have room and port 0 must be free of a kernel read.',
      signals: ['k_count', 'i_count', 'kernel_in', 'image_in', 'ahead', 'ring_ok', 'port_ok', 'in_ready', 'take', 'take_k', 'take_i', 'kernel_done', 'image_done', 'rows_done'] },
    { title: 'The row realigner', about: 'Shifts the stream so that every row (image or kernel) starts on a fresh word; image row R goes to ring slot R mod 28.',
      signals: ['row', 'slot', 'col', 'hold', 'finished', 'len', 'take_r', 'left_in_row', 'row_ends', 'm', 'bytes_now', 'combined', 'word_addr', 'k2'] },
    { title: 'Write channel A', about: 'The word for the current row, to the image RAM (the ring, or the kernel at 224..255).',
      signals: ['ia_en', 'ia_bank', 'ia_addr', 'ia_data', 'ia_mask'] },
    { title: 'Pending tail word (channel B)', about: 'When a row ends inside a word, the bytes left over are written on the next cycle; the weight feeder keeps off that bank.',
      signals: ['pend_en', 'pend_bank', 'pend_addr', 'pend_data', 'pend_mask', 'ib_en', 'ib_bank', 'ib_addr', 'ib_data', 'ib_mask'] },
  ],
  'pixel_feeder.v': [
    { title: 'Segment start, passed down the chain', about: 'A segment\'s start, image row and first column reach feeder i 8 cycles after feeder i-1.',
      signals: ['dly', 'tc', 'ra_q', 'v0w_q'] },
    { title: 'One read phase per feeder', about: 'Feeder i reads at phase i of every 8 cycles, all through port 1: stream B always, stream A only at a chain head. slot_of (a Verilog function, drawn inline) gives the ring slot R mod 28.',
      signals: ['rd', 'row_a', 'row_b', 'word', 'slot_a', 'slot_b', 'rdb_addr', 'rda_en', 'rda_addr'] },
    { title: 'S1 and S2: the read travels', about: 'The read request moves two stages while the SRAM answers and image_ram.v registers the word.',
      signals: ['s1_read', 's1_bnk', 's1_oka', 's1_okb', 's1_col', 's2_read', 's2_bnk', 's2_oka', 's2_okb', 's2_col'] },
    { title: 'Word buffers and the pixel', about: 'Stream B keeps the word being used and the next one; stream A comes from the feeder above (chain_in) unless this is a chain head. Pixels outside the image are 0.',
      signals: ['dout_a', 'dout_b', 'masked_a', 'masked_b', 'nxt_a', 'nxt_b', 'new_a', 'cur_a', 'cur_b', 'v', 'pixel'] },
  ],
  'psum_feeder.v': [
    { title: 'The command, delayed', about: 'The psum command waits while a parked psum is read back from the output RAM (128 + 64b + m).',
      signals: ['rd_addr', 'd_sw', 'd_rd'] },
    { title: 'Into the snake', about: 'The psum that enters PE 0: 0 for a first chunk, else the parked value, with the swap bit.',
      signals: ['p', 'sw'] },
  ],
  'weight_feeder.v': [
    { title: 'Read request', about: 'Which kernel word to read next for the chunk being loaded; a row-tail write of the input side has priority on port 0.',
      signals: ['u0', 'v0w', 'rd_n', 'rd_u', 'rd_j', 'want', 'rd_addr', 'rd_en', 'busy'] },
    { title: 'The word read two cycles ago', about: 'Weights outside the kernel are set to 0.', signals: ['s1_v', 's1_n', 's2_v', 's2_n', 's2_u', 's2_v0', 'masked'] },
    { title: 'Word buffer and tokens', about: 'Weights leave one per cycle as tokens, in snake order, with no tag.',
      signals: ['lane', 'cnt', 'b0', 'b1', 'pop', 'tok_w', 'tok_v'] },
  ],
  'pe.v': [
    { title: 'Weight token (along the snake)', about: 'A token moves one PE per cycle; a PE whose shadow register is free (full = 0) keeps it.', signals: ['wt_q', 'wv_q', 'full', 'mine'] },
    { title: 'Stationary weights', about: 'The shadow weight is loaded while the active one is used; swap makes it active.', signals: ['w_sh', 'w_act'] },
    { title: 'Pixel register (counter-flow)', about: 'Pixels move the other way along the row.', signals: ['x_q'] },
    { title: 'Psum: add this PE\'s product', about: 'p_q = p_in + x × w, passed to the next PE on the snake with the swap bit.',
      signals: ['product', 'p_q', 'sw_q'] },
  ],
  'output_side.v': [
    { title: 'Start a read', about: 'Reads the next word when it is complete, the two slots will not overflow and the psum feeder leaves the port.',
      signals: ['next_word', 'in_flight', 'in_flight_last', 'transfer', 'occupied', 'rd_en', 'rd_addr'] },
    { title: 'Two slots: out_data and the skid', about: 'The word arrives, unused bytes of the last word cleared, into out_data, or into the skid register while out_data waits.',
      signals: ['keep', 'arriving', 'head_free', 'out_data', 'out_valid', 'skid_data', 'skid_valid'] },
    { title: 'Progress', about: 'Counts the words the host took.', signals: ['words_sent', 'all_sent'] },
  ],
  'image_ram.v': [
    { title: 'Port 0 and port 1 of each bank', about: 'Port 0: the input side\'s writes, else the kernel read. Port 1: every pixel-feeder read.',
      signals: ['p0_csb', 'p0_web', 'p0_mask', 'p0_addr', 'p0_din', 'p1_csb', 'p1_addr'] },
    { title: 'The two SRAM macros', about: 'A ring of 28 image rows (even rows in bank 0, odd in bank 1) and the kernel at 224..255.', signals: ['u_bank0', 'u_bank1'] },
    { title: 'Catch the words read', about: 'The macro outputs are valid on one edge only; they are kept in registers for the feeders and the weight feeder.',
      signals: ['p1_rd_q', 'wt_rd_q', 'wt_bank_q', 'p1_dout_bank0', 'p1_dout_bank1', 'wt_dout'] },
  ],
  'out_ram.v': [
    { title: 'Port 1: who reads', about: 'Port 0 only writes (the writer\'s one channel); port 1 reads psums first, then output words.',
      signals: ['p1_csb', 'p1_addr'] },
    { title: 'The SRAM macro', about: 'The circular output buffer and, for K > 8, the parked psums.', signals: ['u_bank0'] },
  ],
}
