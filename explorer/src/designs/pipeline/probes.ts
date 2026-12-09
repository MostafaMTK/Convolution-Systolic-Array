// =============================================================================
// probes.ts - the pipeline RTL lines that "run" in a cycle (debugger view)
// =============================================================================
// The feeders, the PEs, the rescalers, the writer's channels and the RAM muxes are the base
// design's lines (same RTL text), so their probes are reused. The controller, the input side
// and the output side are new.
// =============================================================================
import type { Focus, Probe } from '../../explain/probes'
import { hex } from '../../ui/format'
import { PROBES as BASE } from '../base/probes'
import {
  C_FLUSH, C_IDLE, C_NAMES, C_RUN, F_IDLE, F_IMAGE, F_KERNEL, F_NAMES, F_WAIT, type Snap as Snapshot,
} from './state'

type P = Omit<Probe, 'active' | 'values'> & {
  active: (s: Snapshot, f: Focus) => boolean
  values?: (s: Snapshot, f: Focus) => string
}
const lastIdx = (s: Snapshot) => s.st.ctrl.idx === ((s.sig.period - 1) & 63)
const lastU = (s: Snapshot) => s.st.ctrl.u === ((s.sig.k - 1) & 31)
const goImg = (s: Snapshot) => !!(s.sig.take_i && !s.st.inp.finished)
const run = (s: Snapshot) => s.st.ctrl.cstate === C_RUN
const relNow = (s: Snapshot) => run(s) && !(s.sig.issue && s.sig.band_start) && s.st.ctrl.rel_wait === 1

/** Files whose RTL is the base design's (anchors and meaning unchanged). */
const SAME = new Set(['pixel_feeder.v', 'weight_feeder.v', 'pe.v', 'rescale.v', 'image_ram.v', 'output_writer.v', 'out_ram.v'])
const KEEP = (p: Probe) => SAME.has(p.file) && !p.anchor.startsWith('assign rd_addr = 8\'d128')

const OWN: P[] = [
  // ------------------------------------------------------------------ controller.v: LOAD stage
  { file: 'controller.v', anchor: 'assign job_accept  = (fstate == F_IDLE) && ready && start;', kind: 'comb',
    active: (s) => s.st.ctrl.fstate === F_IDLE && !!s.st.ctrl.ready,
    values: (s) => `ready = 1, start = ${s.inp.start}${s.inp.start ? ': the job is accepted' : ''}`,
    why: 'The LOAD stage is free: a new job may start, even while the previous job still computes.' },
  { file: 'controller.v', anchor: 'F_KERNEL: if (kernel_done) next_fstate = F_IMAGE;', kind: 'comb', active: (s) => s.st.ctrl.fstate === F_KERNEL,
    values: (s) => `kernel words ${s.st.inp.k_count}/${s.sig.l_kernel_words}`, why: 'Loading the kernel into the job\'s slot.' },
  { file: 'controller.v', anchor: 'F_IMAGE:  if (image_done)  next_fstate = F_WAIT;', kind: 'comb', active: (s) => s.st.ctrl.fstate === F_IMAGE,
    values: (s) => `image words ${s.st.inp.i_count}/${s.sig.l_image_words}`, why: 'Loading the image.' },
  { file: 'controller.v', anchor: 'F_WAIT:   if (take)        next_fstate = F_IDLE;', kind: 'comb', active: (s) => s.st.ctrl.fstate === F_WAIT,
    values: (s) => (s.sig.take ? 'COMPUTE takes the job now' : s.st.ctrl.cstate !== C_IDLE ? `COMPUTE is busy (${C_NAMES[s.st.ctrl.cstate]})` : 'the output queue is full'),
    why: 'The loaded job waits for the COMPUTE stage.' },
  { file: 'controller.v', anchor: "wire take = (fstate == F_WAIT) && (cstate == C_IDLE) && (o_count != 2'd2);", kind: 'comb',
    active: (s) => s.st.ctrl.fstate === F_WAIT,
    values: (s) => `fstate WAIT, cstate ${C_NAMES[s.st.ctrl.cstate]}, o_count ${s.st.ctrl.o_count}: take = ${s.sig.take}`,
    why: 'A job moves from LOAD to COMPUTE when COMPUTE is idle and fewer than 2 jobs are still streaming out.' },
  { file: 'controller.v', anchor: 'l_slot <= ~l_slot;', kind: 'edge', active: (s) => !!s.sig.job_accept,
    values: (s) => `slot ${s.st.ctrl.l_slot} → ${s.st.ctrl.l_slot ^ 1}`, why: 'Jobs alternate between the two kernel slots.' },
  { file: 'controller.v', anchor: 'l_n     <= cfg_image_size;', kind: 'edge', active: (s) => !!s.sig.job_accept,
    values: (s) => `N = ${s.inp.cfg_image_size}, K = ${s.inp.cfg_kernel_size}, M = ${s.inp.cfg_scale}, s = ${s.inp.cfg_shift}`,
    why: 'The LOAD stage keeps its own copy of the configuration.' },
  { file: 'controller.v', anchor: 'fstate <= next_fstate;', kind: 'edge', active: (s) => s.sig.next_fstate !== s.st.ctrl.fstate && !!s.inp.rst_n,
    values: (s) => `${F_NAMES[s.st.ctrl.fstate]} → ${F_NAMES[s.sig.next_fstate]}`, why: 'The LOAD stage moves on.' },
  // ------------------------------------------------------------------ controller.v: COMPUTE stage
  { file: 'controller.v', anchor: 'c_base  <= next_base;', kind: 'edge', active: (s) => !!s.sig.take,
    values: (s) => `the job's output starts at absolute word ${s.st.ctrl.next_base}`,
    why: 'COMPUTE copies the job\'s configuration, its kernel slot and where its output goes in the ring.' },
  { file: 'controller.v', anchor: "next_base <= next_base + {6'd0, t_total};", kind: 'edge', active: (s) => !!s.sig.take,
    values: (s) => `${s.st.ctrl.next_base} + ${s.sig.t_total} = ${(s.st.ctrl.next_base + s.sig.t_total) & 0xffff}`,
    why: 'The next job\'s output follows this one\'s, without a gap.' },
  { file: 'controller.v', anchor: "o_count <= o_count + {1'b0, take} - {1'b0, done};", kind: 'edge', active: (s) => !!(s.sig.take || s.sig.done),
    values: (s) => `jobs in the output queue: ${s.st.ctrl.o_count} → ${(s.st.ctrl.o_count + s.sig.take - s.sig.done) & 3}`,
    why: '+1 when a job enters COMPUTE, -1 at a done.' },
  { file: 'controller.v', anchor: 'cstate      <= C_RUN;', kind: 'edge', active: (s) => s.st.ctrl.cstate === C_IDLE && !!s.sig.take,
    values: (s) => `job ${s.st.ctrl.l_job + 1} starts computing`, why: 'COMPUTE takes the waiting job.' },
  { file: 'controller.v', anchor: "wire        room_ok     = (ahead <= 16'd256);", kind: 'comb',
    active: (s) => run(s) && !!s.sig.band_start && !s.st.ctrl.seq_done,
    values: (s) => `band ends at word ${s.sig.band_end_w}, ${s.sig.sent_abs} sent: ${s.sig.ahead} ahead ${s.sig.room_ok ? '≤ 256, room' : '> 256, wait'}`,
    why: 'A band starts only if all its words fit in the 256-word ring next to the words not yet sent (of any job).' },
  { file: 'controller.v', anchor: 'cmd_shift <= issue && is_shift;', kind: 'edge', active: (s) => !!s.sig.issue,
    values: (s) => `idx ${s.st.ctrl.idx}: shift = ${s.sig.is_shift}, mac = ${s.sig.is_mac}${s.sig.is_first ? ', first' : ''}${s.sig.is_last ? ', last' : ''}`,
    why: 'One command per cycle, as in the base design.' },
  { file: 'controller.v', anchor: 'cmd_row <= r0 + u;', kind: 'edge', active: (s) => !!s.sig.issue,
    values: (s) => `r0 + u = ${s.st.ctrl.r0} + ${s.st.ctrl.u} = ${s.st.ctrl.r0 + s.st.ctrl.u}`, why: 'The image row this command asks for.' },
  { file: 'controller.v', anchor: 'cmd_col <= c0 + idx;', kind: 'edge', active: (s) => !!s.sig.issue,
    values: (s) => `c0 + idx = ${s.st.ctrl.c0} + ${s.st.ctrl.idx} = ${s.st.ctrl.c0 + s.st.ctrl.idx}`, why: 'The image column this command asks for.' },
  { file: 'controller.v', anchor: "wi <= is_last ? 8'd0 : wi + 8'd1;", kind: 'edge', active: (s) => !!(s.sig.issue && s.sig.is_mac),
    values: (s) => `wi ${s.st.ctrl.wi} → ${s.sig.is_last ? 0 : s.st.ctrl.wi + 1}`, why: 'The weight index walks the kernel once per tile.' },
  { file: 'controller.v', anchor: 'tile_base         <= c_base;', kind: 'edge', active: (s) => !!(s.sig.issue && s.sig.is_last),
    values: (s) => `tile (${s.st.ctrl.r0}, ${s.st.ctrl.c0}) of the job at base ${s.st.ctrl.c_base}, Wout ${s.sig.wout}`,
    why: 'Each finished tile carries its own job\'s numbers to the writer and the rescalers.' },
  { file: 'controller.v', anchor: "idx <= idx + 6'd1;", kind: 'edge', active: (s) => !!s.sig.issue && !lastIdx(s),
    values: (s) => `idx ${s.st.ctrl.idx} → ${s.st.ctrl.idx + 1}`, why: 'Next step of the kernel-row stream.' },
  { file: 'controller.v', anchor: "u <= u + 5'd1;", kind: 'edge', active: (s) => !!s.sig.issue && lastIdx(s) && !lastU(s),
    values: (s) => `kernel row ${s.st.ctrl.u} → ${s.st.ctrl.u + 1}`, why: 'Next kernel row.' },
  { file: 'controller.v', anchor: "c0 <= c0 + 7'd8;", kind: 'edge', active: (s) => !!s.sig.issue && lastIdx(s) && lastU(s) && !s.sig.last_tile_in_band,
    values: (s) => `next tile: c0 ${s.st.ctrl.c0} → ${s.st.ctrl.c0 + 8}`, why: 'The next tile to the right.' },
  { file: 'controller.v', anchor: "r0 <= r0 + 7'd8;", kind: 'edge', active: (s) => !!s.sig.issue && lastIdx(s) && lastU(s) && !!s.sig.last_tile_in_band,
    values: (s) => `next band: r0 ${s.st.ctrl.r0} → ${s.st.ctrl.r0 + 8}`, why: 'The next band, 8 output rows down.' },
  { file: 'controller.v', anchor: "seq_done <= 1'b1;", kind: 'edge',
    active: (s) => !!s.sig.issue && lastIdx(s) && lastU(s) && !!s.sig.last_tile_in_band && !!s.sig.last_band,
    values: () => 'the last command of the job', why: 'Every command of the job has been issued.' },
  { file: 'controller.v', anchor: "rel_wait <= 5'd16;", kind: 'edge', active: (s) => !!(s.sig.issue && s.sig.band_start),
    values: (s) => `band ${s.st.ctrl.r0} starts: rows below ${s.st.ctrl.r0} are free in 16 cycles`,
    why: 'Commands of the previous band may still read those rows for a few cycles.' },
  { file: 'controller.v', anchor: 'img_rel_row <= rel_pending;', kind: 'edge', active: relNow,
    values: (s) => `img_rel_row ${s.st.ctrl.img_rel_row} → ${s.st.ctrl.rel_pending}`,
    why: 'The next image may now overwrite these rows.' },
  { file: 'controller.v', anchor: 'cstate <= C_FLUSH;', kind: 'edge', active: (s) => run(s) && !!s.st.ctrl.seq_done,
    values: () => 'every command issued: flush for 16 cycles', why: 'The last pixel reads must leave the feeders before every image row is freed.' },
  { file: 'controller.v', anchor: "flush <= flush + 5'd1;", kind: 'edge', active: (s) => s.st.ctrl.cstate === C_FLUSH,
    values: (s) => `flush ${s.st.ctrl.flush}${s.st.ctrl.flush === 15 ? ' → COMPUTE is idle' : ''}`, why: 'Count the flush cycles.' },

  // ------------------------------------------------------------------ input_side.v
  { file: 'input_side.v', anchor: 'assign in_ready = (load_kernel && !kernel_done && !k_busy) ||', kind: 'comb',
    active: (s) => !!(s.sig.load_kernel || s.sig.load_image),
    values: (s) => s.sig.in_ready ? `in_ready = 1, in_valid = ${s.inp.in_valid}${s.inp.in_valid ? ': a word moves' : ''}`
      : s.sig.load_kernel ? (s.sig.kernel_done ? 'kernel complete' : 'wait: the writer uses this bank') : s.sig.image_in ? 'image complete'
      : !s.sig.row_free ? `wait: row ${s.st.inp.row} is still used (free below ${s.sig.img_rel_row})` : s.sig.bank_busy ? 'wait: a feeder reads this bank' : 'wait: the row tail is not written yet',
    why: 'An input word is taken only when its write can happen in this very cycle without disturbing the computing job.' },
  { file: 'input_side.v', anchor: 'wire   row_free   = img_free_all || (row < img_rel_row);', kind: 'comb', active: (s) => !!s.sig.load_image && !s.sig.image_in,
    values: (s) => (s.sig.img_free_all ? 'COMPUTE is idle: every row is free' : `row ${s.st.inp.row} < ${s.sig.img_rel_row}? ${s.sig.row_free ? 'yes' : 'no'}`),
    why: 'Row R of the new image may be written once the computing job is past it.' },
  { file: 'input_side.v', anchor: 'wire   pend_write = pend_en && !pend_busy;', kind: 'comb', active: (s) => !!s.st.inp.pend_en,
    values: (s) => (s.sig.pend_write ? 'the tail is written now' : 'a feeder reads that bank: the tail waits'), why: 'The row tail waits for a free cycle of its bank.' },
  { file: 'input_side.v', anchor: "assign k_wr_addr = 8'd128 + {2'b00, slot, 5'd0} + k_count[6:1];", kind: 'comb', active: (s) => !!s.sig.take_k,
    values: (s) => `slot ${s.sig.l_slot}, kernel word ${s.st.inp.k_count} → bank ${s.sig.k_wr_bank}, addr ${s.sig.k_wr_addr}`,
    why: 'Each job writes its kernel into its own slot.' },
  { file: 'input_side.v', anchor: "wire        row_ends    = (left_in_row <= 7'd4);", kind: 'comb', active: goImg,
    values: (s) => `row ${s.st.inp.row}, col ${s.st.inp.col}: ${(s.sig.l_n - s.st.inp.col) & 127} left, row_ends = ${s.sig.row_ends}`,
    why: 'Does the current image row end inside this input word?' },
  { file: 'input_side.v', anchor: 'assign ia_en   = take_i && !finished;', kind: 'comb', active: (s) => !!s.sig.ia_en,
    values: (s) => `bank ${s.sig.ia_bank}, addr ${s.sig.ia_addr}, mask ${s.sig.ia_mask.toString(2).padStart(4, '0')}, data ${hex(s.sig.ia_data)}`,
    why: 'Write A: the realigned word of the current row.' },
  { file: 'input_side.v', anchor: 'assign ib_en   = pend_write;', kind: 'comb', active: (s) => !!s.sig.ib_en,
    values: (s) => `bank ${s.sig.ib_bank}, addr ${s.sig.ib_addr}, mask ${s.sig.ib_mask.toString(2).padStart(4, '0')}`,
    why: 'Write B: the short tail of a row.' },
  { file: 'input_side.v', anchor: "if (take_k) k_count <= k_count + 7'd1;", kind: 'edge', active: (s) => !!s.sig.take_k,
    values: (s) => `k_count ${s.st.inp.k_count} → ${s.st.inp.k_count + 1}`, why: 'Count kernel words.' },
  { file: 'input_side.v', anchor: "if (take_i) i_count <= i_count + 11'd1;", kind: 'edge', active: (s) => !!s.sig.take_i,
    values: (s) => `i_count ${s.st.inp.i_count} → ${s.st.inp.i_count + 1}`, why: 'Count image words.' },
  { file: 'input_side.v', anchor: "col <= col + 7'd4;", kind: 'edge', active: (s) => goImg(s) && !s.sig.row_ends,
    values: (s) => `col ${s.st.inp.col} → ${s.st.inp.col + 4}`, why: 'All 4 pixels belong to the current row.' },
  { file: 'input_side.v', anchor: "row <= row + 7'd1;", kind: 'edge',
    active: (s) => goImg(s) && !!s.sig.row_ends && s.st.inp.row !== ((s.sig.l_n - 1) & 127),
    values: (s) => `row ${s.st.inp.row} → ${s.st.inp.row + 1}`, why: 'The row ends inside this word.' },
  { file: 'input_side.v', anchor: "finished <= 1'b1;", kind: 'edge',
    active: (s) => goImg(s) && !!s.sig.row_ends && s.st.inp.row === ((s.sig.l_n - 1) & 127),
    values: () => 'the last image pixel', why: 'The last pixel of the image.' },
  { file: 'input_side.v', anchor: "pend_en <= 1'b1;", kind: 'edge', active: (s) => goImg(s) && !!s.sig.row_ends && s.sig.bytes_now > 4,
    values: (s) => `${s.sig.bytes_now} bytes for row ${s.st.inp.row}: a tail to write`, why: 'The end of a row can make a second word for the same row.' },

  // ------------------------------------------------------------------ weight_feeder.v (slot)
  { file: 'weight_feeder.v', anchor: "assign rd_addr = 8'd128 + {2'b00, slot, 5'd0} + kword[5:1];", kind: 'comb', active: (s) => !!s.sig.wt_rd_en,
    values: (s) => `slot ${s.sig.c_slot}: bank ${s.sig.wt_rd_bank}, addr ${s.sig.wt_rd_addr}`, why: 'The computing job reads its own kernel slot.' },

  // ------------------------------------------------------------------ output_writer.v (absolute words)
  { file: 'output_writer.v', anchor: "wire [15:0] w0         = base + {6'd0, q[11:2]};", kind: 'comb', active: (s) => !!s.sig.row_valid,
    values: (s) => `base ${s.sig.tile_base} + q/4 ${s.sig.wr_q >> 2} = word ${s.sig.wr_w0} (ring position ${s.sig.wr_w0 & 255})`,
    why: 'Word numbers are absolute: the job\'s base plus the word inside the job.' },

  // ------------------------------------------------------------------ output_side.v
  { file: 'output_side.v', anchor: 'assign rd_en   = have && !in_flight && reg_free && !port_taken;', kind: 'comb', active: (s) => !!s.sig.os_have,
    values: (s) => s.sig.os_rd_en ? `read word ${s.st.os.next_word}` :
      s.st.os.in_flight ? 'wait: a read is in flight' : s.sig.os_port_taken ? 'wait: the weight feeder uses the bank' : 'wait: the host has not taken the last word',
    why: 'Read the next complete word of the ring.' },
  { file: 'output_side.v', anchor: "wire        in_e0   = (to_e0 != 16'd0) && !to_e0[15];", kind: 'comb', active: (s) => !!s.sig.os_rd_en,
    values: (s) => `word ${s.st.os.next_word} belongs to the ${s.sig.os_in_e0 ? 'first' : 'second'} queued job (ends at ${s.sig.os_in_e0 ? s.st.os.e0_end : s.st.os.e1_end})`,
    why: 'Which job does this word belong to? It decides the bytes kept in its last word.' },
  { file: 'output_side.v', anchor: "out_valid <= 1'b1;", kind: 'edge', active: (s) => !!s.st.os.in_flight,
    values: () => 'the word read last cycle is offered to the host', why: 'The SRAM answered: offer the word.' },
  { file: 'output_side.v', anchor: 'out_data <= dout & keep;', kind: 'edge', active: (s) => !!s.st.os.in_flight,
    values: (s) => `out_data ← ${hex(s.st.out[s.st.os.in_flight_bank].dout1)}`, why: 'Unused bytes of a job\'s last word are cleared.' },
  { file: 'output_side.v', anchor: "sent_abs <= sent_abs + 16'd1;", kind: 'edge', active: (s) => !!s.sig.os_transfer,
    values: (s) => `word ${s.sig.sent_abs} taken by the host`, why: 'out_valid and out_ready are both 1: the word moves.' },
  { file: 'output_side.v', anchor: "wire job_end = transfer && (sent_abs + 16'd1 == e0_end);", kind: 'comb', active: (s) => !!s.sig.os_job_end,
    values: (s) => `the last word of the job ending at ${s.st.os.e0_end}`, why: 'done pulses on the next cycle.' },
  { file: 'output_side.v', anchor: 'e0_end <= e1_end;  e0_lb <= e1_lb;', kind: 'edge', active: (s) => !!s.st.os.done,
    values: (s) => `pop: entry 1 (end ${s.st.os.e1_end}) moves up`, why: 'The finished job leaves the queue.' },
  { file: 'output_side.v', anchor: 'e0_end <= q_end;  e0_lb <= q_last_bytes;', kind: 'edge',
    active: (s) => !!s.sig.q_push && ((s.st.os.q_count - s.st.os.done) & 3) === 0,
    values: (s) => `the queue is empty: entry 0 ← end ${s.sig.q_end}`, why: 'A job entering COMPUTE is queued for output.' },
  { file: 'output_side.v', anchor: 'e1_end <= q_end;  e1_lb <= q_last_bytes;', kind: 'edge',
    active: (s) => !!s.sig.q_push && ((s.st.os.q_count - s.st.os.done) & 3) !== 0,
    values: (s) => `a job is still being sent: entry 1 ← end ${s.sig.q_end}`, why: 'Two jobs in the output queue at once.' },

  // ------------------------------------------------------------------ out_ram.v / image_ram.v / conv_accel.v
  { file: 'out_ram.v', anchor: 'end else if (kc_en && kc_bank == b) begin', kind: 'comb', active: (s) => !!s.sig.k_wr_en,
    values: (s) => `bank ${s.sig.k_wr_bank}: kernel write, addr ${s.sig.k_wr_addr}`, why: 'Kernel words use port 0 when the result writes leave the bank free.' },
  { file: 'image_ram.v', anchor: "if (rd_en[f]) busy[rd_bank[f]] = 1'b1;", kind: 'comb', active: (s) => s.sig.img_busy !== 0,
    values: (s) => `port 0 busy: bank${s.sig.img_busy === 3 ? 's 0 and 1' : ` ${s.sig.img_busy >> 1}`}`, why: 'Tells the input side which bank it must not write.' },
  { file: 'conv_accel.v', anchor: ".k_bank0_busy ((wa_en && !wa_bank) || (wb_en && !wb_bank)),", kind: 'comb', active: (s) => !!s.sig.load_kernel,
    values: (s) => `bank 0 busy = ${s.sig.k_bank0_busy}, bank 1 busy = ${s.sig.k_bank1_busy}`, why: 'Result writes of the computing job come first.' },
]

export const PROBES: Probe[] = [...BASE.filter(KEEP), ...(OWN as Probe[])]
