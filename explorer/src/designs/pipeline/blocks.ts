// =============================================================================
// blocks.ts - the blocks of designs/pipeline/rtl/conv_accel.v and the wires between them
// =============================================================================
// Hand-placed (the RTL has no layout), but every wire name, width and connection comes
// from the port lists in conv_accel.v. Values are read live from the model.
// =============================================================================
import type { Snapshot as Snap } from '../../sim/engine'
import type { Block, Link, Wire } from '../../graph/overview'
import { C_NAMES, C_RUN, F_NAMES, type Sig, type State } from './state'

type Snapshot = Snap<State, Sig>

const any = (a: ArrayLike<number>) => { for (let i = 0; i < a.length; i++) if (a[i]) return true; return false }
const count = (a: ArrayLike<number>) => { let n = 0; for (let i = 0; i < a.length; i++) if (a[i]) n++; return n }

export const BLOCKS: Block[] = [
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
    about: 'The conductor, now with three job stages that work at the same time. The LOAD stage takes job n+1 (kernel, then image); the COMPUTE stage issues one command per cycle for job n; up to two jobs wait in the output queue. Each stage keeps its own copy of N, K, M and s.',
    badge: (s) => {
      const c = s.st.ctrl
      const run = c.cstate === C_RUN ? `: tile (${c.r0}, ${c.c0}), row ${c.u}, step ${c.idx}` : ''
      return `LOAD ${F_NAMES[c.fstate]} · COMPUTE ${C_NAMES[c.cstate]}${run} · ${c.o_count} in output queue`
    },
    busy: (s) => s.st.ctrl.fstate !== 0 || s.st.ctrl.cstate !== 0,
  },
  {
    id: 'input_side', title: 'Input side', module: 'input_side', instance: 'u_in', file: 'input_side.v',
    role: 'ctl', x: 0, y: 270, w: 220, h: 120,
    about: 'Takes the input stream of the job being loaded, while the previous job may still compute. Kernel words go to that job\'s kernel slot in the output RAM. Image words go through the row realigner into the image RAM, but a row is written only once the computing job no longer needs it, and only in a cycle when the feeders leave its bank alone.',
    badge: (s) => {
      const st = s.st.inp, g = s.sig
      const wait = g.load_image && !g.image_in && !g.in_ready ? (!g.row_free ? ' (row not free yet)' : ' (bank busy)') : g.load_kernel && g.k_busy ? ' (bank busy)' : ''
      return `kernel ${st.k_count}/${g.l_kernel_words}, image ${st.i_count}/${g.l_image_words}${wait}`
    },
    busy: (s) => !!(s.sig.take_k || s.sig.take_i || s.sig.ib_en),
  },
  {
    id: 'image_ram', title: 'Image RAM', module: 'image_ram', instance: 'u_img (2 × 2 KB SRAM)', file: 'image_ram.v',
    role: 'mem', x: 880, y: 700, w: 270, h: 110,
    about: 'Holds one image in two sky130 SRAM macros of 2 KB: even rows in bank 0, odd rows in bank 1, 16 words per row. With overlapped jobs, the next image overwrites the rows the computing job has finished with: rows below its current band are released 16 cycles after the band starts.',
    badge: (s) => {
      const w = (s.sig.ia_en ? 1 : 0) + (s.sig.ib_en ? 1 : 0)
      const r = count(s.sig.px_rd_en)
      return w ? `${w} write${w > 1 ? 's' : ''} this cycle` : r ? `${r} read${r > 1 ? 's' : ''} this cycle` : 'idle'
    },
    busy: (s) => !!(s.sig.ia_en || s.sig.ib_en || any(s.sig.px_rd_en)),
  },
  {
    id: 'pixel_feeder', title: 'Pixel feeders', module: 'pixel_feeder', instance: 'feeder[0..7].u_feeder (× 8)', file: 'pixel_feeder.v',
    role: 'dp', x: 900, y: 480, w: 210, h: 120,
    about: 'One feeder per array row. Each reads 4 pixels at a time from the image RAM and hands one pixel per shift to the right-most PE of its row. Feeder i works exactly i cycles after feeder 0, matching the token that reaches row i i cycles later.',
    badge: (s) => { const r = count(s.sig.px_rd_en); return r ? `${r} SRAM read${r > 1 ? 's' : ''}` : count(s.sig.fd_cmd_shift) ? `${count(s.sig.fd_cmd_shift)} rows shifting` : 'idle' },
    busy: (s) => any(s.sig.fd_cmd_shift),
  },
  {
    id: 'weight_feeder', title: 'Weight feeder', module: 'weight_feeder', instance: 'u_wfeed', file: 'weight_feeder.v',
    role: 'dp', x: 560, y: 140, w: 240, h: 82,
    about: 'Turns each controller command into a token: the weight W[u][v], read from the computing job\'s kernel slot (addresses 128.. or 160..) in the output RAM, plus four control bits (shift, mac, first, last). Tokens enter the top row of the array.',
    badge: (s) => (s.sig.tok_mac ? `token: MAC with w = ${s.sig.tok_w}` : s.sig.tok_shift ? 'token: shift only' : 'no token'),
    busy: (s) => !!(s.sig.tok_mac || s.sig.tok_shift),
  },
  {
    id: 'pe_array', title: 'Systolic array, 8 × 8 PEs', module: 'pe_array', instance: 'u_array (64 × pe)', file: 'pe_array.v',
    role: 'dp', x: 520, y: 290, w: 320, h: 310, drill: 'array',
    about: 'The heart of the chip: 64 processing elements (PEs). Each PE owns one output pixel of the current 8 × 8 tile and adds x × w to its running sum. Pixels move left, tokens move down, finished sums move up and leave at the top.',
    badge: (s) => { const n = count(s.st.pe.mac_q); return n ? `${n} of 64 PEs multiplying` : 'no MAC this cycle' },
    busy: (s) => any(s.st.pe.mac_q) || any(s.st.pe.res_valid_q) || any(s.st.pe.shift_q),
  },
  {
    id: 'rescale', title: 'Rescalers', module: 'rescale', instance: 'rescaler[0..7].u_rescale (× 8)', file: 'rescale.v',
    role: 'out', x: 900, y: 280, w: 210, h: 88,
    about: 'Eight rescalers, one per array column, turn a 24-bit sum into an 8-bit pixel: round(sum × M / 2^s), clamped to 255. M and s come with each tile (tile_scale, tile_shift), so a tile always uses its own job\'s rule.',
    badge: (s) => (s.sig.row_valid ? 'a tile row is ready' : any(s.st.rs.valid_1) ? 'multiplying' : 'idle'),
    busy: (s) => any(s.st.rs.valid_1) || !!s.sig.row_valid,
  },
  {
    id: 'output_writer', title: 'Output writer', module: 'output_writer', instance: 'u_writer', file: 'output_writer.v',
    role: 'out', x: 1150, y: 300, w: 230, h: 100,
    about: 'Puts each finished row of 8 pixels at its final place in the shared output ring. Every job owns the stretch of absolute word numbers that starts at its base (the sum of the word counts of the jobs before it), so job n+1 can be written while job n is still being sent.',
    badge: (s) => `ready up to word ${s.sig.words_ready}`,
    busy: (s) => !!(s.sig.row_valid || s.st.wr.pend_en),
  },
  {
    id: 'out_ram', title: 'Output RAM', module: 'out_ram', instance: 'u_out_ram (2 × 1 KB SRAM)', file: 'out_ram.v',
    role: 'mem', x: 1150, y: 40, w: 250, h: 110,
    about: 'Two sky130 SRAM macros of 1 KB. Addresses 0 to 127 of each bank form the circular output ring (256 words) shared by all jobs. Addresses 128 to 159 hold kernel slot 0 and 160 to 191 slot 1: jobs alternate slots, so the next kernel loads while the current one is read.',
    badge: (s) => {
      const p = [s.sig.k_wr_en && 'kernel write', (s.sig.wa_en || s.sig.wb_en) && !s.sig.k_wr_en && 'result write',
                 s.sig.wt_rd_en && 'weight read', s.sig.os_rd_en && 'output read'].filter(Boolean)
      return p.length ? (p as string[]).join(', ') : 'idle'
    },
    busy: (s) => !!(s.sig.k_wr_en || s.sig.wa_en || s.sig.wb_en || s.sig.wt_rd_en || s.sig.os_rd_en),
  },
  {
    id: 'output_side', title: 'Output side', module: 'output_side', instance: 'u_out', file: 'output_side.v',
    role: 'out', x: 1500, y: 40, w: 220, h: 110,
    about: 'Sends the ready words of the ring in order (absolute numbers 0, 1, 2, ...). A 2-entry queue holds where each job ends: at the last word of the first entry it clears the unused bytes, pulses done and drops the entry.',
    badge: (s) => `sent ${s.sig.sent_abs} words · ${s.st.os.q_count} job${s.st.os.q_count === 1 ? '' : 's'} queued`,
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

const w = (name: string, width: number, get: Wire['get'], dir: 1 | -1 = 1): Wire => ({ name, width, get, dir })

export const LINKS: Link[] = [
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
      w('job_accept', 1, (s) => s.sig.job_accept), w('l_n', 7, (s) => s.sig.l_n),
      w('l_kernel_words', 7, (s) => s.sig.l_kernel_words), w('l_image_words', 11, (s) => s.sig.l_image_words),
      w('l_slot', 1, (s) => s.sig.l_slot), w('img_free_all', 1, (s) => s.sig.img_free_all),
      w('img_rel_row', 7, (s) => s.sig.img_rel_row),
      w('kernel_done', 1, (s) => s.sig.kernel_done, -1), w('image_done', 1, (s) => s.sig.image_done, -1),
    ],
    live: (s) => !!(s.sig.load_kernel || s.sig.load_image),
  },
  {
    id: 'img_busy', kind: 'control', from: ['image_ram', 'left', 0.8], to: ['input_side', 'bottom', 0.15], label: 'bank busy',
    wires: [w('img_busy', 2, (s) => s.sig.img_busy)],
    live: (s) => !!(s.sig.load_image && s.sig.bank_busy),
  },
  {
    id: 'k_busy', kind: 'control', from: ['output_writer', 'bottom', 0.3], to: ['input_side', 'right', 0.8], label: 'kernel bank busy',
    wires: [w('wa_en', 1, (s) => s.sig.wa_en), w('wa_bank', 1, (s) => s.sig.wa_bank),
            w('wb_en', 1, (s) => s.sig.wb_en), w('wb_bank', 1, (s) => s.sig.wb_bank)],
    live: (s) => !!(s.sig.load_kernel && s.sig.k_busy),
  },
  {
    id: 'kernel', kind: 'memory', from: ['input_side', 'top', 0.85], to: ['out_ram', 'left', 0.3], label: 'kernel',
    wires: [w('k_wr_en', 1, (s) => s.sig.k_wr_en), w('k_wr_bank', 1, (s) => s.sig.k_wr_bank),
            w('k_wr_addr', 8, (s) => s.sig.k_wr_addr), w('k_wr_data', 32, (s) => s.sig.k_wr_data)],
    live: (s) => !!s.sig.k_wr_en,
  },
  {
    id: 'img_wr', kind: 'memory', from: ['input_side', 'bottom', 0.5], to: ['image_ram', 'left', 0.5], label: 'image writes',
    wires: [
      w('ia_en', 1, (s) => s.sig.ia_en), w('ia_bank', 1, (s) => s.sig.ia_bank), w('ia_addr', 9, (s) => s.sig.ia_addr),
      w('ia_data', 32, (s) => s.sig.ia_data), w('ia_mask', 4, (s) => s.sig.ia_mask),
      w('ib_en', 1, (s) => s.sig.ib_en), w('ib_bank', 1, (s) => s.sig.ib_bank), w('ib_addr', 9, (s) => s.sig.ib_addr),
      w('ib_data', 32, (s) => s.sig.ib_data), w('ib_mask', 4, (s) => s.sig.ib_mask),
    ],
    live: (s) => !!(s.sig.ia_en || s.sig.ib_en),
  },
  {
    id: 'cmd_px', kind: 'control', from: ['controller', 'bottom', 0.775], to: ['pixel_feeder', 'right', 0.3], label: 'pixel commands',
    wires: [w('cmd_shift', 1, (s) => s.sig.cmd_shift), w('cmd_row', 7, (s) => s.sig.cmd_row), w('cmd_col', 7, (s) => s.sig.cmd_col)],
    live: (s) => !!s.sig.cmd_shift,
  },
  {
    id: 'px_rd', kind: 'memory', from: ['pixel_feeder', 'bottom', 0.5], to: ['image_ram', 'top', 0.45], label: 'reads',
    wires: [
      w('px_rd_en', 8, (s) => s.sig.px_rd_en), w('px_rd_bank', 8, (s) => s.sig.px_rd_bank),
      w('px_rd_addr', 72, (s) => s.sig.px_rd_addr),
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
    id: 'cmd_w', kind: 'control', from: ['controller', 'bottom', 0.466], to: ['weight_feeder', 'top', 0.5], label: 'commands',
    wires: [
      w('cmd_shift', 1, (s) => s.sig.cmd_shift), w('cmd_mac', 1, (s) => s.sig.cmd_mac),
      w('cmd_first', 1, (s) => s.sig.cmd_first), w('cmd_last', 1, (s) => s.sig.cmd_last), w('cmd_wi', 8, (s) => s.sig.cmd_wi),
      w('c_slot', 1, (s) => s.sig.c_slot),
    ],
    live: (s) => !!(s.sig.cmd_shift || s.sig.cmd_mac),
  },
  {
    id: 'wt_rd', kind: 'memory', from: ['weight_feeder', 'right', 0.5], to: ['out_ram', 'left', 0.75], label: 'weight reads',
    wires: [
      w('wt_rd_en', 1, (s) => s.sig.wt_rd_en), w('wt_rd_bank', 1, (s) => s.sig.wt_rd_bank), w('wt_rd_addr', 8, (s) => s.sig.wt_rd_addr),
      w('out_p1_bank0', 32, (s) => s.st.out[0].dout1, -1), w('out_p1_bank1', 32, (s) => s.st.out[1].dout1, -1),
    ],
    live: (s) => !!s.sig.wt_rd_en,
  },
  {
    id: 'wt_busy', kind: 'control', from: ['weight_feeder', 'top', 0.9], to: ['output_side', 'bottom', 0.25], label: 'port in use',
    wires: [w('wt_rd_en', 1, (s) => s.sig.wt_rd_en), w('wt_rd_bank', 1, (s) => s.sig.wt_rd_bank)],
    live: (s) => !!s.sig.wt_rd_en,
  },
  {
    id: 'tok', kind: 'bus', from: ['weight_feeder', 'bottom', 0.5], to: ['pe_array', 'top', 0.5], label: 'tokens',
    wires: [
      w('tok_w', 8, (s) => s.sig.tok_w), w('tok_shift', 1, (s) => s.sig.tok_shift), w('tok_mac', 1, (s) => s.sig.tok_mac),
      w('tok_first', 1, (s) => s.sig.tok_first), w('tok_last', 1, (s) => s.sig.tok_last),
    ],
    live: (s) => !!(s.sig.tok_shift || s.sig.tok_mac),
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
    id: 'tile', kind: 'control', from: ['controller', 'bottom', 0.97], to: ['output_writer', 'right', 0.3], label: 'tile position',
    wires: [
      w('tile_r0', 7, (s) => s.sig.tile_r0), w('tile_c0', 7, (s) => s.sig.tile_c0),
      w('tile_last_in_band', 1, (s) => s.sig.tile_last_in_band), w('tile_last_band', 1, (s) => s.sig.tile_last_band),
      w('tile_wout', 7, (s) => s.sig.tile_wout), w('tile_total', 10, (s) => s.sig.tile_total),
      w('tile_base', 16, (s) => s.sig.tile_base),
    ],
    live: () => false,
  },
  {
    id: 'rescale_cfg', kind: 'control', from: ['controller', 'bottom', 0.69], to: ['rescale', 'top', 0.5], label: 'M and s',
    wires: [w('tile_scale', 8, (s) => s.sig.tile_scale), w('tile_shift', 5, (s) => s.sig.tile_shift)],
    live: () => false,
  },
  {
    id: 'wr', kind: 'memory', from: ['output_writer', 'top', 0.5], to: ['out_ram', 'bottom', 0.5], label: 'result writes',
    wires: [
      w('wa_en', 1, (s) => s.sig.wa_en), w('wa_bank', 1, (s) => s.sig.wa_bank), w('wa_addr', 8, (s) => s.sig.wa_addr),
      w('wa_data', 32, (s) => s.sig.wa_data), w('wa_mask', 4, (s) => s.sig.wa_mask),
      w('wb_en', 1, (s) => s.sig.wb_en), w('wb_bank', 1, (s) => s.sig.wb_bank), w('wb_addr', 8, (s) => s.sig.wb_addr),
      w('wb_data', 32, (s) => s.sig.wb_data), w('wb_mask', 4, (s) => s.sig.wb_mask),
    ],
    live: (s) => !!(s.sig.wa_en || s.sig.wb_en),
  },
  {
    id: 'words_ready', kind: 'control', from: ['output_writer', 'right', 0.7], to: ['output_side', 'bottom', 0.5], label: 'words ready',
    wires: [w('words_ready', 16, (s) => s.sig.words_ready)],
    live: (s) => s.sig.words_ready !== s.sig.sent_abs,
  },
  {
    id: 'os_rd', kind: 'memory', from: ['output_side', 'left', 0.5], to: ['out_ram', 'right', 0.5], label: 'reads',
    wires: [
      w('os_rd_en', 1, (s) => s.sig.os_rd_en), w('os_rd_bank', 1, (s) => s.sig.os_rd_bank), w('os_rd_addr', 8, (s) => s.sig.os_rd_addr),
      w('out_p1_bank0', 32, (s) => s.st.out[0].dout1, -1), w('out_p1_bank1', 32, (s) => s.st.out[1].dout1, -1),
    ],
    live: (s) => !!s.sig.os_rd_en,
  },
  {
    id: 'out', kind: 'handshake', from: ['output_side', 'right', 0.5], to: ['host_out', 'left', 0.5], label: 'out_data',
    wires: [w('out_data', 32, (s) => s.sig.out_data), w('out_valid', 1, (s) => s.sig.out_valid), w('out_ready', 1, (s) => s.inp.out_ready, -1)],
    live: (s) => !!(s.sig.out_valid && s.inp.out_ready),
  },
  {
    id: 'os_ctl', kind: 'control', from: ['output_side', 'top', 0.5], to: ['controller', 'right', 0.5], label: 'job queue',
    wires: [
      w('sent_abs', 16, (s) => s.sig.sent_abs), w('done', 1, (s) => s.sig.done),
      w('q_push', 1, (s) => s.sig.q_push, -1), w('q_end', 16, (s) => s.sig.q_end, -1),
      w('q_last_bytes', 2, (s) => s.sig.q_last_bytes, -1),
    ],
    live: (s) => !!(s.sig.q_push || s.sig.done),
  },
]
