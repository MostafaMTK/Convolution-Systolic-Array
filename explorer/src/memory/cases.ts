// =============================================================================
// cases.ts - every situation each memory user handles, and when it happens
// =============================================================================
// Each case is read off the simulation's signals for one cycle (active), so "show me"
// jumps to a real cycle of the job. findCases scans a job once and remembers, per case,
// every cycle it happens in.
// =============================================================================
import type { Engine, Snapshot } from '../sim/engine'
import type { Unit } from './layout'

export interface Case {
  unit: Unit
  id: string
  title: string
  explain: string
  /** where in the RTL this is handled */
  code: { file: string; find: string }
  active: (s: Snapshot) => boolean
  /** what kind of job shows the case, when this one does not */
  hint?: string
}

const anyOf = (a: ArrayLike<number>, f: (x: number, i: number) => boolean) => { for (let i = 0; i < a.length; i++) if (f(a[i], i)) return true; return false }
const loading = (s: Snapshot) => !!(s.sig.load_kernel || s.sig.load_image)

export const CASES: Case[] = [
  // ---------------------------------------------------------------- input side
  { unit: 'input', id: 'kernel', title: 'A kernel word goes to the kernel area',
    explain: 'While loading the kernel, each 32-bit word (4 weights) is written as it is into the output RAM: word k to bank k mod 2, address 128 + k/2.',
    code: { file: 'input_side.v', find: 'assign k_wr_addr' }, active: (s) => !!s.sig.k_wr_en },
  { unit: 'input', id: 'full', title: 'An image word lies inside one row',
    explain: 'The 4 pixels belong to the current row R: shifted past the bytes already held, they fill whole words at row R\'s next address (all 4 bytes written).',
    code: { file: 'input_side.v', find: 'assign ia_en' }, active: (s) => !!s.sig.ia_en && !s.sig.row_ends },
  { unit: 'input', id: 'rowend', title: 'A row ends inside the word',
    explain: 'Only the first bytes complete row R; that word is written with a partial byte mask. The bytes after the end of the row are kept in hold: they start row R+1, which begins on a fresh word.',
    code: { file: 'input_side.v', find: 'wire        row_ends' }, active: (s) => !!s.sig.ia_en && !!s.sig.row_ends },
  { unit: 'input', id: 'spill', title: 'Row R\'s bytes spill into a second word',
    explain: 'Bytes held from before plus the new ones are more than 4 at the end of a row: channel A writes the first word now, and the rest is kept as a pending word.',
    code: { file: 'input_side.v', find: 'pend_en <= take_i' }, active: (s) => !!s.sig.ia_en && !!s.sig.row_ends && s.sig.bytes_now > 4,
    hint: 'a job whose N is not a multiple of 4 (Change job, e.g. N = 17)' },
  { unit: 'input', id: 'pending', title: 'The pending word is written (channel B)',
    explain: 'One cycle after a spill, channel B writes the leftover bytes of row R to the next word (bytes 4..6 moved to lanes 0..2).',
    code: { file: 'input_side.v', find: 'assign ib_en' }, active: (s) => !!s.sig.ib_en,
    hint: 'a job whose N is not a multiple of 4 (Change job, e.g. N = 17)' },
  { unit: 'input', id: 'last', title: 'The last image row is complete',
    explain: 'When row N-1 ends, finished is set: no more image words are written, and image_done follows once the pending word is out.',
    code: { file: 'input_side.v', find: 'finished <= 1' }, active: (s) => !!s.sig.ia_en && !!s.sig.row_ends && s.st.inp.row === s.sig.n - 1 },
  { unit: 'input', id: 'hostpause', title: 'The host pauses',
    explain: 'in_valid is low while the chip is ready: nothing is taken and nothing is written; the counters wait.',
    code: { file: 'input_side.v', find: 'wire   take ' }, active: (s) => loading(s) && !!s.sig.in_ready && !s.inp.in_valid,
    hint: 'job p5 (its host pauses)' },
  { unit: 'input', id: 'pushback', title: 'The chip does not take a word',
    explain: 'in_valid is high but in_ready is low (not loading, or this phase already has all its words): the host must hold the word.',
    code: { file: 'input_side.v', find: 'assign in_ready' }, active: (s) => !!s.inp.in_valid && !s.sig.in_ready },

  // ---------------------------------------------------------------- pixel feeders
  { unit: 'feeder', id: 'read', title: 'A new word is needed: read it',
    explain: 'The command\'s pixel is the first of its word (column mod 4 = 0): the feeder reads image row R = r0 + u + i, word C/4, from bank R mod 2.',
    code: { file: 'pixel_feeder.v', find: 'assign rd_en' }, active: (s) => anyOf(s.sig.px_rd_en, (x) => !!x) },
  { unit: 'feeder', id: 'reuse', title: 'Lanes 1 to 3 come from the word already caught',
    explain: 'The next three pixels of a row are in the same 32-bit word: no read, the feeder picks byte 1, 2 or 3 from word_q.',
    code: { file: 'pixel_feeder.v', find: 'assign pixel' }, active: (s) => anyOf(s.sig.fd_cmd_shift, (x, f) => !!x && s.sig.fd_lane[f] !== 0) },
  { unit: 'feeder', id: 'odd', title: 'An odd image row: bank 1',
    explain: 'Even rows live in bank 0 and odd rows in bank 1, so feeders on neighbouring rows read different banks.',
    code: { file: 'pixel_feeder.v', find: 'assign rd_bank' }, active: (s) => anyOf(s.sig.px_rd_en, (x, f) => !!x && s.sig.px_rd_bank[f] === 1) },
  { unit: 'feeder', id: 'port1', title: 'Feeders 4 to 7 read through port 1',
    explain: 'Each macro has two ports: feeders 0..3 use port 0 (shared with the image writes), feeders 4..7 use the read-only port 1.',
    code: { file: 'image_ram.v', find: 'port 1: a read by feeder' }, active: (s) => anyOf(s.sig.px_rd_en, (x, f) => !!x && f >= 4) },
  { unit: 'feeder', id: 'shared', title: 'Two feeders read in the same cycle, through different ports',
    explain: 'Feeder i runs i cycles after feeder 0 and reads only every 4th cycle, so feeders 0..3 take turns on port 0 and never collide; feeder f + 4 reads in the same cycle as feeder f, so it uses port 1.',
    code: { file: 'image_ram.v', find: 'port 1: a read by feeder' },
    active: (s) => anyOf(s.sig.px_rd_en, (x, f) => !!x && f < 4) && anyOf(s.sig.px_rd_en, (x, f) => !!x && f >= 4) },
  { unit: 'feeder', id: 'arrive', title: 'The word arrives one cycle later (S1)',
    explain: 'The SRAM answers on the next cycle: in stage S1 the feeder catches dout of the bank it asked into word_q; in S2 it picks the byte.',
    code: { file: 'pixel_feeder.v', find: 'catch the SRAM word' }, active: (s) => anyOf(s.st.fd.s1_read, (x) => !!x) },
  { unit: 'feeder', id: 'outside', title: 'A pixel outside the image',
    explain: 'Near the right or bottom edge a tile overhangs the image: the address simply wraps and the PEs that get those pixels compute results that are discarded.',
    code: { file: 'pixel_feeder.v', find: 'so the address may simply wrap' },
    active: (s) => anyOf(s.sig.fd_cmd_shift, (x, f) => !!x && (((s.sig.fd_cmd_row[f] + f) & 127) >= s.sig.n || s.sig.fd_cmd_col[f] >= s.sig.n)),
    hint: 'a job whose N is not a multiple of 8 plus K - 1' },

  // ---------------------------------------------------------------- weight feeder
  { unit: 'weight', id: 'read', title: 'Every 4th weight: read a kernel word',
    explain: 'Weight wi is in kernel word wi/4: when wi mod 4 = 0 the feeder reads it from bank (wi/4) mod 2, address 128 + wi/8.',
    code: { file: 'weight_feeder.v', find: 'assign rd_en' }, active: (s) => !!s.sig.wt_rd_en },
  { unit: 'weight', id: 'reuse', title: 'The other 3 weights come from word_q',
    explain: 'Weights wi+1..wi+3 are in the word already caught: no read, the feeder picks the byte.',
    code: { file: 'weight_feeder.v', find: 'assign tok_w' }, active: (s) => !!s.st.ctrl.cmd_mac && (s.st.ctrl.cmd_wi & 3) !== 0 },
  { unit: 'weight', id: 'arrive', title: 'The kernel word arrives (S1)',
    explain: 'One cycle after the read, word_q catches dout1 of the bank asked; the token\'s control bits wait in S1/S2 so the weight and its bits leave together.',
    code: { file: 'weight_feeder.v', find: 'catch the kernel word' }, active: (s) => !!s.st.wf.s1_read },
  { unit: 'weight', id: 'priority', title: 'Port 1 is busy: the output side waits',
    explain: 'The weight feeder and the output side share port 1 of each bank. The weight read always goes first; the output side does not ask for that bank this cycle.',
    code: { file: 'output_side.v', find: 'wire       port_taken' },
    active: (s) => !!s.sig.os_port_taken && !!s.sig.out_active && s.st.os.next_word < s.sig.words_ready && !s.st.os.in_flight,
    hint: 'job p1, p3, p4, p5 or p6' },

  // ---------------------------------------------------------------- output writer
  { unit: 'writer', id: 'row', title: 'A tile row arrives',
    explain: 'The 8 rescaled pixels of one row of an 8 x 8 tile arrive together; output pixel q = r x Wout + c0 gives the first word w0 = q/4 and its byte q mod 4.',
    code: { file: 'output_writer.v', find: 'wire [11:0] q' }, active: (s) => !!s.sig.row_valid },
  { unit: 'writer', id: 'two', title: 'Channels A and B write two words at once',
    explain: 'Word w0 and word w0+1 are in different banks, so both are written in the same cycle through port 0 of each bank.',
    code: { file: 'output_writer.v', find: 'assign wb_en' }, active: (s) => !!s.sig.row_valid && !!s.sig.wa_en && !!s.sig.wb_en },
  { unit: 'writer', id: 'third', title: 'A third word: written next cycle',
    explain: 'When the row starts late in w0, its last bytes reach word w0+2: they are kept in pend_* and written by channel A one cycle later.',
    code: { file: 'output_writer.v', find: 'pend_en <= row_valid' }, active: (s) => !!s.st.wr.pend_en, hint: 'job p1, p2, p4 or p6' },
  { unit: 'writer', id: 'mask', title: 'A partial word: the neighbour\'s bytes are kept',
    explain: 'A tile row rarely starts on a word boundary; the byte mask writes only its own pixels, so the bytes of the neighbouring tile already in that word stay.',
    code: { file: 'output_writer.v', find: 'wire [11:0] placed_mask' },
    active: (s) => (!!s.sig.wa_en && !s.sig.k_wr_en && s.sig.wa_mask !== 15) || (!!s.sig.wb_en && s.sig.wb_mask !== 15), hint: 'job p1, p2, p4 or p6' },
  { unit: 'writer', id: 'edge', title: 'Columns past the image edge are not written',
    explain: 'In the last tile of a band some of the 8 columns are beyond Wout: col_ok is 0 for them and their bytes are masked out.',
    code: { file: 'output_writer.v', find: 'col_ok[j] = row_in' }, active: (s) => !!s.sig.row_valid && s.sig.wr_col_ok !== 0 && s.sig.wr_col_ok !== 255,
    hint: 'a job whose Wout is not a multiple of 8' },
  { unit: 'writer', id: 'bottom', title: 'A row past the image bottom is dropped',
    explain: 'In the last band, tile rows below Wout have row_in = 0: no byte of them is written.',
    code: { file: 'output_writer.v', find: 'wire        row_in' }, active: (s) => !!s.sig.row_valid && s.sig.wr_col_ok === 0,
    hint: 'a job whose Wout is not a multiple of 8' },
  { unit: 'writer', id: 'band', title: 'A band is complete: words_ready moves',
    explain: 'After row 7 of the last tile of a band, every word of the band is final: words_ready tells the output side how far it may read.',
    code: { file: 'output_writer.v', find: 'if (ready_update)' }, active: (s) => !!s.st.wr.ready_update },

  // ---------------------------------------------------------------- output side
  { unit: 'output', id: 'read', title: 'A complete word is read',
    explain: 'next_word is below words_ready, no read is in flight, the output register will be free and the weight feeder leaves the bank: read word next_word through port 1.',
    code: { file: 'output_side.v', find: 'assign rd_en' }, active: (s) => !!s.sig.os_rd_en },
  { unit: 'output', id: 'arrive', title: 'The word arrives into out_data',
    explain: 'One cycle after the read the word lands in the output register; out_valid goes high.',
    code: { file: 'output_side.v', find: 'the word arrives' }, active: (s) => !!s.st.os.in_flight },
  { unit: 'output', id: 'notready', title: 'Waiting for the band to be complete',
    explain: 'next_word has reached words_ready: the words after it may still change, so the output side waits for the writer.',
    code: { file: 'output_side.v', find: 'next_word < words_ready' },
    active: (s) => !!s.sig.out_active && s.st.os.next_word >= s.sig.words_ready && s.st.os.next_word < s.sig.total_words },
  { unit: 'output', id: 'taken', title: 'The bank is taken by the weight feeder',
    explain: 'The weight feeder reads the same bank\'s port 1 this cycle: the output side waits one cycle.',
    code: { file: 'output_side.v', find: 'wire       port_taken' },
    active: (s) => !!s.sig.os_port_taken && !!s.sig.out_active && s.st.os.next_word < s.sig.words_ready && !s.st.os.in_flight,
    hint: 'job p1, p3, p4, p5 or p6' },
  { unit: 'output', id: 'stall', title: 'The host stalls: the word is held',
    explain: 'out_valid is high but out_ready is low: out_data stays as it is until the host takes it, and no new read starts.',
    code: { file: 'output_side.v', find: 'wire       transfer' }, active: (s) => !!s.sig.out_valid && !s.inp.out_ready,
    hint: 'job p5 (its host stalls)' },
  { unit: 'output', id: 'last', title: 'The last word: unused bytes cleared',
    explain: 'When Wout² is not a multiple of 4, the last word holds fewer pixels: keep clears the bytes after them.',
    code: { file: 'output_side.v', find: 'wire [31:0] keep' }, active: (s) => !!s.st.os.in_flight && !!s.st.os.in_flight_last && s.sig.last_word_bytes !== 0,
    hint: 'job p2, p4 or p6' },
  { unit: 'output', id: 'wrap', title: 'The circular buffer wraps',
    explain: 'The buffer holds 256 words; output word w uses slot w mod 256, so words of a later band reuse the slots of one already sent.',
    code: { file: 'output_side.v', find: 'assign rd_addr' }, active: (s) => !!s.sig.os_rd_en && s.st.os.next_word >= 256,
    hint: 'job p4 or p6 (more than 256 output words)' },
]

export interface Found { first: number; count: number; cycles: number[] }

const cache = new WeakMap<Engine, Map<string, Found>>()
export const caseKey = (c: Case) => `${c.unit}:${c.id}`

/** Every cycle of the job each case happens in (computed once per job). */
export function findCases(e: Engine): Map<string, Found> {
  const hit = cache.get(e)
  if (hit) return hit
  const out = new Map<string, Found>(CASES.map((c) => [caseKey(c), { first: -1, count: 0, cycles: [] }]))
  for (let c = 0; c < e.cycles; c++) {
    const s = e.at(c)
    for (const k of CASES) if (k.active(s)) {
      const f = out.get(caseKey(k))!
      if (f.first < 0) f.first = c
      f.count++
      f.cycles.push(c)
    }
  }
  cache.set(e, out)
  return out
}
