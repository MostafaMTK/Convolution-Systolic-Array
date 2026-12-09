// =============================================================================
// blocks.ts - the blocks of designs/base-optimized/rtl/conv_accel.v and the wires between them
// =============================================================================
import type { Snapshot as Snap } from '../../sim/engine'
import type { Block, Link, Wire } from '../../graph/overview'
import { STATE_NAMES, S_COMPUTE, type Sig, type State } from './state'

type Snapshot = Snap<State, Sig>

const any = (a: ArrayLike<number>) => { for (let i = 0; i < a.length; i++) if (a[i]) return true; return false }
const count = (a: ArrayLike<number>) => { let n = 0; for (let i = 0; i < a.length; i++) if (a[i]) n++; return n }
type B = Omit<Block, 'badge' | 'busy'> & { badge: (s: Snapshot) => string; busy: (s: Snapshot) => boolean }

const BL: B[] = [
  {
    id: 'host_in', title: 'Host: sends', module: 'top-level ports', instance: 'conv_accel', file: 'conv_accel.v',
    role: 'io', x: -320, y: 250, w: 180, h: 150,
    about: 'Whoever uses the chip. It starts a job by giving N, K, M and s, then streams the kernel weights and the image pixels, four 8-bit values per 32-bit word.',
    badge: (s) => (s.inp.rst_n ? (s.inp.in_valid ? 'sending a word' : s.inp.start ? 'asking to start' : 'waiting') : 'in reset'),
    busy: (s) => !!(s.inp.in_valid || s.inp.start),
  },
  {
    id: 'controller', title: 'Controller', module: 'controller', instance: 'u_ctrl', file: 'controller.v',
    role: 'ctl', x: 0, y: -120, w: 1460, h: 92,
    about: 'The conductor. The job goes IDLE → LOAD_KERNEL → COMPUTE → FINISH → DONE: there is no separate image phase, because the image streams in while the array computes. A kernel row starts as soon as the image rows it reads are in the ring. Kernel row 0 refills the array rows with pixels; rows 1..K-1 just load the shadow window, so a tile takes far fewer cycles than in the base design.',
    badge: (s) => {
      const c = s.st.ctrl
      const name = STATE_NAMES[c.state]
      return c.state === S_COMPUTE ? `${name}: tile (${c.r0}, ${c.c0}), kernel row ${c.u}, step ${c.idx}${!s.sig.rows_ok && s.sig.row_start ? ' (waits for image rows)' : ''}` : name
    },
    busy: (s) => s.st.ctrl.state !== 0,
  },
  {
    id: 'input_side', title: 'Input side', module: 'input_side', instance: 'u_in', file: 'input_side.v',
    role: 'ctl', x: 0, y: 270, w: 220, h: 120,
    about: 'Takes the input stream. Kernel words go to the kernel area of the image RAM (both banks). Image words go through the row realigner into a ring of 24 image rows; a row is written only when the ring has room (the computing band no longer needs the row it replaces) and the feeders leave its bank alone.',
    badge: (s) => `kernel ${s.st.inp.k_count}/${s.sig.kernel_words}, image rows in ${s.sig.rows_done}${s.sig.load_image && !s.sig.image_in && !s.sig.in_ready ? (s.sig.ring_room ? ' (bank busy)' : ' (ring full)') : ''}`,
    busy: (s) => !!(s.sig.take_k || s.sig.take_i || s.sig.ib_en),
  },
  {
    id: 'image_ram', title: 'Image RAM', module: 'image_ram', instance: 'u_img (2 × 1 KB SRAM)', file: 'image_ram.v',
    role: 'mem', x: 880, y: 700, w: 270, h: 110,
    about: 'Two sky130 SRAM macros of 1 KB. Addresses 0..191 hold a ring of 24 image rows (row R in slot R mod 24, 16 words each; even slots in bank 0, odd in bank 1). Addresses 192..255 hold the kernel, in both banks. The weight feeder gets whichever port the pixel feeders leave free.',
    badge: (s) => {
      const w = (s.sig.ia_en ? 1 : 0) + (s.sig.ib_en ? 1 : 0) + (s.sig.k_wr_en ? 1 : 0)
      const r = count(s.sig.px_rd_en) + s.sig.bt_rd0_en + s.sig.bt_rd1_en + (s.sig.wt_req && s.sig.wt_gnt ? 1 : 0)
      return w ? `${w} write${w > 1 ? 's' : ''} this cycle` : r ? `${r} read${r > 1 ? 's' : ''} this cycle` : 'idle'
    },
    busy: (s) => !!(s.sig.ia_en || s.sig.ib_en || s.sig.k_wr_en || any(s.sig.px_rd_en) || s.sig.bt_rd1_en || (s.sig.wt_req && s.sig.wt_gnt)),
  },
  {
    id: 'pixel_feeder', title: 'Pixel feeders', module: 'pixel_feeder', instance: 'feeder[0..7].u_feeder (× 8)', file: 'pixel_feeder.v',
    role: 'dp', x: 900, y: 480, w: 210, h: 120,
    about: 'One feeder per array row, chained so feeder i works i cycles after feeder 0. Each reads 4 pixels at a time from its row\'s ring slot and hands one per shift to the right-most PE of its row.',
    badge: (s) => { const r = count(s.sig.px_rd_en); return r ? `${r} SRAM read${r > 1 ? 's' : ''}` : count(s.sig.fd_cmd_shift) ? `${count(s.sig.fd_cmd_shift)} rows shifting` : 'idle' },
    busy: (s) => any(s.sig.fd_cmd_shift),
  },
  {
    id: 'bottom_feeder', title: 'Bottom feeder', module: 'bottom_feeder', instance: 'u_bottom', file: 'bottom_feeder.v',
    role: 'dp', x: 560, y: 660, w: 240, h: 82,
    about: 'Feeds the row below the array. Before each kernel row u < K-1 it reads the 8 pixels of image row r0 + u + 8 (two words) so that array row 7 can capture its next window from below, like every other row captures from the PE under it.',
    badge: (s) => (s.sig.bt_rd1_en || s.sig.bt_rd0_en ? `reads image row ${(s.st.fd.next_row[7] + 8) & 127}` : 'idle'),
    busy: (s) => !!(s.sig.bt_rd1_en || s.sig.bt_rd0_en),
  },
  {
    id: 'weight_feeder', title: 'Weight feeder', module: 'weight_feeder', instance: 'u_wfeed', file: 'weight_feeder.v',
    role: 'dp', x: 560, y: 140, w: 240, h: 82,
    about: 'Turns each command into a token (a weight plus the bits shift, mac, first, load, cap, drain). It keeps a small queue of kernel words, fetched from the image RAM whenever a port is free, so the kernel can stay in the image macros.',
    badge: (s) => (s.sig.tok_mac ? `token: MAC with w = ${s.sig.tok_w}` : s.sig.tok_load ? 'token: load the shadow window' : s.sig.tok_drain ? 'token: drain sums up' : s.sig.tok_shift ? 'token: shift only' : `${s.st.wf.count} word${s.st.wf.count === 1 ? '' : 's'} queued`),
    busy: (s) => !!(s.sig.tok_mac || s.sig.tok_shift || s.sig.tok_drain || s.sig.tok_load),
  },
  {
    id: 'pe_array', title: 'Systolic array, 8 × 8 PEs', module: 'pe_array', instance: 'u_array (64 × pe)', file: 'pe_array.v',
    role: 'dp', x: 520, y: 290, w: 320, h: 310, drill: 'array',
    about: 'Output-stationary like the base array, with two additions per PE: a shadow pixel s that captures the window of the next kernel row from the PE below (cap) and replaces x in one cycle (load), and a drain path: finished sums move up through acc itself and leave at the top.',
    badge: (s) => { const n = count(s.st.pe.mac_q); return n ? `${n} of 64 PEs multiplying` : any(s.st.pe.drain_q) ? 'sums draining up' : 'no MAC this cycle' },
    busy: (s) => any(s.st.pe.mac_q) || any(s.st.pe.drain_q) || any(s.st.pe.shift_q),
  },
  {
    id: 'rescale', title: 'Rescalers', module: 'rescale', instance: 'rescaler[0..7].u_rescale (× 8)', file: 'rescale.v',
    role: 'out', x: 900, y: 280, w: 210, h: 88,
    about: 'Eight rescalers, one per column, turn a 24-bit sum into an 8-bit pixel: round(sum × M / 2^s), clamped to 255.',
    badge: (s) => (s.sig.row_valid ? 'a tile row is ready' : any(s.st.rs.valid_1) ? 'multiplying' : 'idle'),
    busy: (s) => any(s.st.rs.valid_1) || !!s.sig.row_valid,
  },
  {
    id: 'output_writer', title: 'Output writer', module: 'output_writer', instance: 'u_writer', file: 'output_writer.v',
    role: 'out', x: 1150, y: 300, w: 230, h: 100,
    about: 'Writes each row of 8 pixels into its output-row slot (row r in slot r mod 16, 16 words per row), two words over two cycles. It follows the tiles itself, and tells the output side how many output rows are complete.',
    badge: (s) => `${s.sig.rows_ready} output rows ready`,
    busy: (s) => !!(s.sig.row_valid || s.st.wr.pend_en),
  },
  {
    id: 'out_ram', title: 'Output RAM', module: 'out_ram', instance: 'u_out_ram (1 KB SRAM)', file: 'out_ram.v',
    role: 'mem', x: 1150, y: 40, w: 250, h: 110,
    about: 'One sky130 SRAM macro of 1 KB: 16 slots of one output row each (two bands). Port 0 takes the writer\'s words, port 1 serves the output side.',
    badge: (s) => [s.sig.wr_en && 'result write', s.sig.os_rd_en && 'output read'].filter(Boolean).join(', ') || 'idle',
    busy: (s) => !!(s.sig.wr_en || s.sig.os_rd_en),
  },
  {
    id: 'output_side', title: 'Output side', module: 'output_side', instance: 'u_out', file: 'output_side.v',
    role: 'out', x: 1500, y: 40, w: 220, h: 110,
    about: 'Reads the output rows word by word and packs them into the stream (rows of Wout pixels do not end on word boundaries, so up to 3 bytes wait in a hold register). A skid buffer lets it read ahead, so it can send one word every cycle.',
    badge: (s) => `sent ${s.sig.words_sent}/${s.sig.total_words} words`,
    busy: (s) => !!(s.sig.os_rd_en || s.sig.out_valid),
  },
  {
    id: 'host_out', title: 'Host: receives', module: 'top-level ports', instance: 'conv_accel', file: 'conv_accel.v',
    role: 'io', x: 1800, y: 40, w: 180, h: 130,
    about: 'The host takes the output image, four pixels per word, in row-major order. It may hold out_ready low to pause the stream.',
    badge: (s) => (s.sig.out_valid && s.inp.out_ready ? 'taking a word' : s.sig.out_valid ? 'word waiting' : 'waiting'),
    busy: (s) => !!(s.sig.out_valid && s.inp.out_ready),
  },
]
export const BLOCKS = BL as unknown as Block[]

type G = (s: Snapshot) => number | ArrayLike<number>
const w = (name: string, width: number, get: G, dir: 1 | -1 = 1): Wire => ({ name, width, get: get as Wire['get'], dir })
type L = Omit<Link, 'live'> & { live: (s: Snapshot) => boolean }

const LK: L[] = [
  {
    id: 'job', kind: 'handshake', from: ['host_in', 'right', 0.2], to: ['controller', 'left', 0.5], label: 'job',
    wires: [
      w('cfg_image_size', 7, (s) => s.inp.cfg_image_size), w('cfg_kernel_size', 5, (s) => s.inp.cfg_kernel_size),
      w('cfg_scale', 8, (s) => s.inp.cfg_scale), w('cfg_shift', 5, (s) => s.inp.cfg_shift),
      w('start', 1, (s) => s.inp.start), w('ready', 1, (s) => s.sig.ready, -1), w('done', 1, (s) => s.sig.done, -1),
    ],
    live: (s) => !!(s.inp.start || s.sig.done),
  },
  {
    id: 'in', kind: 'handshake', from: ['host_in', 'right', 0.75], to: ['input_side', 'left', 0.5], label: 'in_data',
    wires: [w('in_data', 32, (s) => s.inp.in_data), w('in_valid', 1, (s) => s.inp.in_valid), w('in_ready', 1, (s) => s.sig.in_ready, -1)],
    live: (s) => !!(s.inp.in_valid && s.sig.in_ready),
  },
  {
    id: 'ctl_in', kind: 'control', from: ['controller', 'bottom', 0.075], to: ['input_side', 'top', 0.5], label: 'phase',
    wires: [
      w('load_kernel', 1, (s) => s.sig.load_kernel), w('load_image', 1, (s) => s.sig.load_image),
      w('job_accept', 1, (s) => s.sig.job_accept), w('n', 7, (s) => s.sig.n), w('kernel_words', 7, (s) => s.sig.kernel_words),
      w('free_row', 7, (s) => s.sig.free_row),
      w('kernel_done', 1, (s) => s.sig.kernel_done, -1), w('image_done', 1, (s) => s.sig.image_done, -1),
      w('rows_done', 7, (s) => s.sig.rows_done, -1),
    ],
    live: (s) => !!(s.sig.load_kernel || s.sig.take_i),
  },
  {
    id: 'kernel', kind: 'memory', from: ['input_side', 'bottom', 0.85], to: ['image_ram', 'left', 0.25], label: 'kernel',
    wires: [w('k_wr_en', 1, (s) => s.sig.k_wr_en), w('k_wr_word', 6, (s) => s.sig.k_wr_word), w('k_wr_data', 32, (s) => s.sig.k_wr_data)],
    live: (s) => !!s.sig.k_wr_en,
  },
  {
    id: 'img_wr', kind: 'memory', from: ['input_side', 'bottom', 0.5], to: ['image_ram', 'left', 0.5], label: 'image writes',
    wires: [
      w('ia_en', 1, (s) => s.sig.ia_en), w('ia_bank', 1, (s) => s.sig.ia_bank), w('ia_addr', 8, (s) => s.sig.ia_addr),
      w('ia_data', 32, (s) => s.sig.ia_data), w('ia_mask', 4, (s) => s.sig.ia_mask),
      w('ib_en', 1, (s) => s.sig.ib_en), w('ib_bank', 1, (s) => s.sig.ib_bank), w('ib_addr', 8, (s) => s.sig.ib_addr),
      w('ib_data', 32, (s) => s.sig.ib_data), w('ib_mask', 4, (s) => s.sig.ib_mask),
    ],
    live: (s) => !!(s.sig.ia_en || s.sig.ib_en),
  },
  {
    id: 'img_busy', kind: 'control', from: ['image_ram', 'left', 0.8], to: ['input_side', 'bottom', 0.15], label: 'port 0 busy',
    wires: [w('img_p0_busy', 2, (s) => s.sig.img_p0_busy)],
    live: (s) => !!(s.sig.load_image && s.sig.img_p0_busy),
  },
  {
    id: 'cmd_px', kind: 'control', from: ['controller', 'bottom', 0.775], to: ['pixel_feeder', 'right', 0.3], label: 'pixel commands',
    wires: [w('cmd_shift', 1, (s) => s.sig.cmd_shift), w('cmd_bot', 1, (s) => s.sig.cmd_bot), w('cmd_cap', 1, (s) => s.sig.cmd_cap),
            w('cmd_slot', 5, (s) => s.sig.cmd_slot), w('cmd_col', 7, (s) => s.sig.cmd_col)],
    live: (s) => !!s.sig.cmd_shift,
  },
  {
    id: 'px_rd', kind: 'memory', from: ['pixel_feeder', 'bottom', 0.5], to: ['image_ram', 'top', 0.45], label: 'reads',
    wires: [
      w('px_rd_en', 8, (s) => s.sig.px_rd_en), w('px_rd_bank', 8, (s) => s.sig.px_rd_bank), w('px_rd_addr', 64, (s) => s.sig.px_rd_addr),
      w('img_p0_bank0', 32, (s) => s.st.img[0].dout0, -1), w('img_p0_bank1', 32, (s) => s.st.img[1].dout0, -1),
      w('img_p1_bank0', 32, (s) => s.st.img[0].dout1, -1), w('img_p1_bank1', 32, (s) => s.st.img[1].dout1, -1),
    ],
    live: (s) => any(s.sig.px_rd_en),
  },
  {
    id: 'px', kind: 'bus', from: ['pixel_feeder', 'left', 0.5], to: ['pe_array', 'right', 0.77], label: 'pixels',
    wires: [w('feeder_px', 64, (s) => s.sig.feeder_px)],
    live: (s) => { for (let i = 0; i < 8; i++) if (s.sig.pe_shift_in[8 * i + 7]) return true; return false },
  },
  {
    id: 'chain_bt', kind: 'control', from: ['pixel_feeder', 'bottom', 0.15], to: ['bottom_feeder', 'right', 0.5], label: 'commands',
    wires: [w('chain_bot', 9, (s) => s.st.fd.next_bot[7]), w('chain_cap', 9, (s) => s.st.fd.next_cap[7]),
            w('chain_slot', 45, (s) => s.st.fd.next_slot[7]), w('chain_col', 63, (s) => s.st.fd.next_col[7])],
    live: (s) => !!(s.st.fd.next_bot[7] || s.st.fd.next_cap[7]),
  },
  {
    id: 'bt_k', kind: 'control', from: ['controller', 'bottom', 0.3], to: ['bottom_feeder', 'left', 0.5], label: 'K',
    wires: [w('k', 5, (s) => s.sig.k)],
    live: () => false,
  },
  {
    id: 'bt_rd', kind: 'memory', from: ['bottom_feeder', 'bottom', 0.5], to: ['image_ram', 'left', 0.75], label: 'reads',
    wires: [w('bt_rd0_en', 1, (s) => s.sig.bt_rd0_en), w('bt_rd1_en', 1, (s) => s.sig.bt_rd1_en), w('bt_rd_bank', 1, (s) => s.sig.bt_rd_bank),
            w('bt_rd0_addr', 8, (s) => s.sig.bt_rd0_addr), w('bt_rd1_addr', 8, (s) => s.sig.bt_rd1_addr),
            w('img_p0_bank0', 32, (s) => s.st.img[0].dout0, -1), w('img_p0_bank1', 32, (s) => s.st.img[1].dout0, -1),
            w('img_p1_bank0', 32, (s) => s.st.img[0].dout1, -1), w('img_p1_bank1', 32, (s) => s.st.img[1].dout1, -1)],
    live: (s) => !!(s.sig.bt_rd0_en || s.sig.bt_rd1_en),
  },
  {
    id: 'bt_px', kind: 'bus', from: ['bottom_feeder', 'top', 0.5], to: ['pe_array', 'bottom', 0.5], label: 'row below',
    wires: [w('bottom_px', 64, (s) => s.sig.bottom_px)],
    live: (s) => { for (let j = 56; j < 64; j++) if (s.st.pe.cap_q[j]) return true; return false },
  },
  {
    id: 'cmd_w', kind: 'control', from: ['controller', 'bottom', 0.466], to: ['weight_feeder', 'top', 0.5], label: 'commands',
    wires: [
      w('cmd_shift', 1, (s) => s.sig.cmd_shift), w('cmd_mac', 1, (s) => s.sig.cmd_mac), w('cmd_first', 1, (s) => s.sig.cmd_first),
      w('cmd_drain', 1, (s) => s.sig.cmd_drain), w('cmd_load', 1, (s) => s.sig.cmd_load), w('cmd_cap', 1, (s) => s.sig.cmd_cap),
      w('cmd_emit', 1, (s) => s.sig.cmd_emit), w('cmd_lane', 2, (s) => s.sig.cmd_lane), w('cmd_pop', 1, (s) => s.sig.cmd_pop),
      w('job_accept', 1, (s) => s.sig.job_accept), w('out_active', 1, (s) => s.sig.out_active), w('kernel_words', 7, (s) => s.sig.kernel_words),
    ],
    live: (s) => !!(s.sig.cmd_shift || s.sig.cmd_mac || s.sig.cmd_drain),
  },
  {
    id: 'wt_rd', kind: 'memory', from: ['weight_feeder', 'right', 0.5], to: ['image_ram', 'top', 0.85], label: 'kernel reads',
    wires: [w('wt_req', 1, (s) => s.sig.wt_req), w('wt_word', 6, (s) => s.sig.wt_word),
            w('wt_gnt', 1, (s) => s.sig.wt_gnt, -1), w('wt_dout', 32, (s) => s.sig.wt_dout, -1)],
    live: (s) => !!(s.sig.wt_req && s.sig.wt_gnt),
  },
  {
    id: 'tok', kind: 'bus', from: ['weight_feeder', 'bottom', 0.5], to: ['pe_array', 'top', 0.5], label: 'tokens',
    wires: [
      w('tok_w', 8, (s) => s.sig.tok_w), w('tok_shift', 1, (s) => s.sig.tok_shift), w('tok_mac', 1, (s) => s.sig.tok_mac),
      w('tok_first', 1, (s) => s.sig.tok_first), w('tok_drain', 1, (s) => s.sig.tok_drain),
      w('tok_load', 1, (s) => s.sig.tok_load), w('tok_cap', 1, (s) => s.sig.tok_cap), w('tok_emit', 1, (s) => s.sig.tok_emit),
    ],
    live: (s) => !!(s.sig.tok_shift || s.sig.tok_mac || s.sig.tok_drain || s.sig.tok_load),
  },
  {
    id: 'res', kind: 'bus', from: ['pe_array', 'right', 0.17], to: ['rescale', 'left', 0.5], label: 'sums',
    wires: [w('top_res', 192, (s) => s.sig.top_res), w('top_res_valid', 1, (s) => s.sig.top_res_valid)],
    live: (s) => !!s.sig.top_res_valid,
  },
  {
    id: 'rows', kind: 'bus', from: ['rescale', 'right', 0.5], to: ['output_writer', 'left', 0.5], label: 'tile rows',
    wires: [w('row_valid_col', 8, (s) => s.st.rs.valid_out), w('row_pixels', 64, (s) => s.sig.row_pixels)],
    live: (s) => !!s.sig.row_valid,
  },
  {
    id: 'wout', kind: 'control', from: ['controller', 'bottom', 0.97], to: ['output_writer', 'right', 0.3], label: 'Wout',
    wires: [w('wout', 7, (s) => s.sig.wout), w('job_accept', 1, (s) => s.sig.job_accept)],
    live: () => false,
  },
  {
    id: 'rescale_cfg', kind: 'control', from: ['controller', 'bottom', 0.69], to: ['rescale', 'top', 0.5], label: 'M and s',
    wires: [w('scale', 8, (s) => s.sig.scale), w('shift', 5, (s) => s.sig.shift)],
    live: () => false,
  },
  {
    id: 'wr', kind: 'memory', from: ['output_writer', 'top', 0.5], to: ['out_ram', 'bottom', 0.5], label: 'result writes',
    wires: [w('wr_en', 1, (s) => s.sig.wr_en), w('wr_addr', 8, (s) => s.sig.wr_addr), w('wr_data', 32, (s) => s.sig.wr_data), w('wr_mask', 4, (s) => s.sig.wr_mask)],
    live: (s) => !!s.sig.wr_en,
  },
  {
    id: 'rows_ready', kind: 'control', from: ['output_writer', 'right', 0.7], to: ['output_side', 'bottom', 0.5], label: 'rows ready',
    wires: [w('rows_ready', 7, (s) => s.sig.rows_ready)],
    live: (s) => s.sig.rows_ready > s.sig.rows_read,
  },
  {
    id: 'os_rd', kind: 'memory', from: ['output_side', 'left', 0.5], to: ['out_ram', 'right', 0.5], label: 'reads',
    wires: [w('os_rd_en', 1, (s) => s.sig.os_rd_en), w('os_rd_addr', 8, (s) => s.sig.os_rd_addr), w('os_dout', 32, (s) => s.sig.os_dout, -1)],
    live: (s) => !!s.sig.os_rd_en,
  },
  {
    id: 'out', kind: 'handshake', from: ['output_side', 'right', 0.5], to: ['host_out', 'left', 0.5], label: 'out_data',
    wires: [w('out_data', 32, (s) => s.sig.out_data), w('out_valid', 1, (s) => s.sig.out_valid), w('out_ready', 1, (s) => s.inp.out_ready, -1)],
    live: (s) => !!(s.sig.out_valid && s.inp.out_ready),
  },
  {
    id: 'os_ctl', kind: 'control', from: ['output_side', 'top', 0.5], to: ['controller', 'right', 0.5], label: 'progress',
    wires: [w('rows_read', 7, (s) => s.sig.rows_read), w('words_sent', 10, (s) => s.sig.words_sent), w('all_sent', 1, (s) => s.sig.all_sent),
            w('job_accept', 1, (s) => s.sig.job_accept, -1), w('out_active', 1, (s) => s.sig.out_active, -1),
            w('wout', 7, (s) => s.sig.wout, -1), w('total_words', 10, (s) => s.sig.total_words, -1)],
    live: (s) => !!s.sig.os_transfer,
  },
]
export const LINKS = LK as unknown as Link[]
