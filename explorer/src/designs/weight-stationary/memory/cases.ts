// =============================================================================
// cases.ts - every situation each memory user of the weight-stationary design handles
// =============================================================================
import { anyOf, loading, type Case } from '../../../memory/cases'
import type { Packer } from '../state'

export const CASES: Case[] = [
  // ---------------------------------------------------------------- input side
  { unit: 'input', id: 'kernel', title: 'A kernel row goes to the output RAM',
    explain: 'While loading the kernel, the row realigner works as for the image: kernel row u starts on a fresh word at 128 + (u/2)·4 of bank u mod 2, so each row can be read back on its own.',
    code: { file: 'input_side.v', find: 'assign ia_addr = k2' }, active: (s) => !!s.sig.load_kernel && !!s.sig.ia_en },
  { unit: 'input', id: 'full', title: 'An image word lies inside one row',
    explain: 'The 4 pixels belong to the current row R: shifted past the bytes already held, they fill a whole word at row R\'s next address.',
    code: { file: 'input_side.v', find: 'assign ia_en' }, active: (s) => !!s.sig.load_image && !!s.sig.ia_en && !s.sig.row_ends },
  { unit: 'input', id: 'rowend', title: 'A row ends inside the word',
    explain: 'Only the first bytes complete row R (partial byte mask). The bytes after the end of the row are held: they start row R+1 on a fresh word.',
    code: { file: 'input_side.v', find: 'wire        row_ends' }, active: (s) => !!s.sig.ia_en && !!s.sig.row_ends },
  { unit: 'input', id: 'pending', title: 'The pending word is written (channel B)',
    explain: 'When a row ends with more than 4 bytes to write, the leftover bytes go out on channel B the next cycle.',
    code: { file: 'input_side.v', find: 'assign ib_en' }, active: (s) => !!s.sig.ib_en && !s.sig.k2,
    hint: 'a job whose N is not a multiple of 4 (Change job, e.g. N = 17)' },
  { unit: 'input', id: 'pushback', title: 'The chip does not take a word',
    explain: 'in_valid is high but in_ready is low (not loading, or this phase already has all its words): the host must hold the word.',
    code: { file: 'input_side.v', find: 'assign in_ready' }, active: (s) => !!s.inp.in_valid && !s.sig.in_ready },
  { unit: 'input', id: 'hostpause', title: 'The host pauses',
    explain: 'in_valid is low while the chip is ready: nothing is taken and nothing is written.',
    code: { file: 'input_side.v', find: 'wire   take ' }, active: (s) => loading(s) && !!s.sig.in_ready && !s.inp.in_valid,
    hint: 'job p5 (its host pauses)' },

  // ---------------------------------------------------------------- pixel feeders
  { unit: 'feeder', id: 'readA', title: 'A feeder reads a word of stream A',
    explain: 'On its phase PH_A of the 8-cycle round the feeder reads image row r + u0 + i (stream A), the next word of 4 pixels. Feeders 0..3 use port 0, 4..7 port 1, each on a different phase.',
    code: { file: 'pixel_feeder.v', find: 'wire       rd_a' }, active: (s) => anyOf(s.sig.px_rd_en, (x, f) => !!x && !s.sig.fd_rd_b[f]) },
  { unit: 'feeder', id: 'readB', title: 'A feeder reads a word of stream B',
    explain: 'One cycle later (PH_B) it reads the row of the second output row (stream B): the two streams take turns cycle by cycle in the snake.',
    code: { file: 'pixel_feeder.v', find: 'wire       rd_b' }, active: (s) => anyOf(s.sig.px_rd_en, (x, f) => !!x && !!s.sig.fd_rd_b[f]) },
  { unit: 'feeder', id: 'both', title: 'Both ports and both banks busy',
    explain: 'Feeders on port 0 and port 1 read in the same cycle: each macro has a read/write port and a read port, so 4 reads can happen at once.',
    code: { file: 'image_ram.v', find: '// ---- read requests of the 8 pixel feeders' },
    active: (s) => anyOf(s.sig.px_rd_en, (x, f) => !!x && f < 4) && anyOf(s.sig.px_rd_en, (x, f) => !!x && f >= 4) },
  { unit: 'feeder', id: 'outside', title: 'Pixels outside the image are sent as 0',
    explain: 'A word past the last column (or a row past N) is masked: those pixels are 0, so the psums of the last output columns stay right.',
    code: { file: 'pixel_feeder.v', find: 'masked[8*l +: 8] = (s2_rowok' },
    active: (s) => anyOf(s.st.fd.s2_read, (x, f) => !!x && (!s.st.fd.s2_rowok[f] || s.st.fd.s2_col[f] + 3 >= s.sig.n)) },

  // ---------------------------------------------------------------- weight and psum feeders
  { unit: 'weight', id: 'read', title: 'A kernel word is read',
    explain: 'To load a kernel chunk into the PEs\' shadow weights, the feeder reads 4 weights of row u at a time from the output RAM (port 1).',
    code: { file: 'weight_feeder.v', find: 'assign rd_addr = 8\'d128' }, active: (s) => !!s.sig.wt_rd_en },
  { unit: 'weight', id: 'masked', title: 'Weights outside the kernel are cleared',
    explain: 'A word past column K-1 or row K-1 of the chunk is masked to 0: those PEs get weight 0 and add nothing.',
    code: { file: 'weight_feeder.v', find: 'masked[8*l +: 8] = ({1\'b0, s1_u} < k' }, active: (s) => !!s.st.wf.s1_v && (s.sig.wt_masked >>> 0) !== (s.st.out[0].dout1 >>> 0) && (s.sig.wt_masked >>> 0) !== (s.st.out[1].dout1 >>> 0) },
  { unit: 'weight', id: 'wait', title: 'The psum feeder has the bank: the weight read waits',
    explain: 'Port 1 serves the psum feeder first. A weight read that wants the same bank waits a cycle (the buffer of two words hides it).',
    code: { file: 'weight_feeder.v', find: 'assign rd_en   = want' }, active: (s) => !!s.sig.wt_want && !s.sig.wt_rd_en,
    hint: 'a job with K > 8 (p3)' },
  { unit: 'weight', id: 'psum', title: 'A parked psum is read back',
    explain: 'For K > 8 the snake runs once per kernel chunk. The psum of output column m from the previous chunk is read from 160 + m and enters PE 0 instead of 0.',
    code: { file: 'psum_feeder.v', find: 'assign rd_addr = 8\'d160' }, active: (s) => !!s.sig.ps_rd_en,
    hint: 'a job with K > 8 (p3)' },

  // ---------------------------------------------------------------- output writer
  { unit: 'writer', id: 'word', title: 'A packed word of output pixels is written',
    explain: 'A packer has 4 pixels of an output row (or the row ended): the word goes to bank w mod 2, address w/2 of the circular buffer.',
    code: { file: 'output_writer.v', find: 'assign c0_en' }, active: (s) => !!(s.sig.grant & 15) },
  { unit: 'writer', id: 'two', title: 'Both banks are written in one cycle',
    explain: 'An even word on bank 0 and an odd word on bank 1: the two write channels work at once.',
    code: { file: 'output_writer.v', find: 'assign grant' }, active: (s) => !s.sig.load_kernel && !!s.sig.c0_en && !!s.sig.c1_en },
  { unit: 'writer', id: 'park', title: 'A psum is parked for the next kernel chunk',
    explain: 'The psum at the end of the snake is not final (more chunks follow): it is written whole (24 bits) at 160 + column, stream A in bank 0, B in bank 1.',
    code: { file: 'output_writer.v', find: 'wire       ps_wr' }, active: (s) => !!s.sig.ps_wr,
    hint: 'a job with K > 8 (p3)' },
  { unit: 'writer', id: 'waits', title: 'A finished word waits for its bank',
    explain: 'Two packers have words for the same bank, or a psum takes the channel: one word waits in its packer (pnd) for the next cycle.',
    code: { file: 'output_writer.v', find: 'wire       g0_any' },
    active: (s) => s.st.wr.pk.some((p: Packer, k: number) => !!p.pnd_v && !((s.sig.grant >> k) & 1)) },

  // ---------------------------------------------------------------- output side
  { unit: 'output', id: 'read', title: 'A complete word is read',
    explain: 'The next word is complete (below words_ready), nothing is in flight, the register will be free and port 1 of its bank is free: it is read.',
    code: { file: 'output_side.v', find: 'assign rd_en' }, active: (s) => !!s.sig.os_rd_en },
  { unit: 'output', id: 'send', title: 'The host takes a word',
    explain: 'out_valid and out_ready are both 1: the word on out_data is transferred on this edge.',
    code: { file: 'output_side.v', find: 'wire       transfer' }, active: (s) => !!s.sig.os_transfer },
  { unit: 'output', id: 'stall', title: 'The host is not ready',
    explain: 'A word waits in the output register while out_ready is low; no new word is read.',
    code: { file: 'output_side.v', find: 'wire       reg_free' }, active: (s) => !!s.sig.out_valid && !s.inp.out_ready,
    hint: 'job p5 (its host pauses)' },
]
