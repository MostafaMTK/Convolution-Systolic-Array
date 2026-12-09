// =============================================================================
// overview.ts - the blocks of rtl/conv_accel.v and the wires between them
// =============================================================================
// Hand-placed (the RTL has no layout), but every wire name, width and connection comes
// from the port lists in rtl/conv_accel.v. Values are read live from the model.
// =============================================================================
import type { Snapshot } from '../sim/engine'
import { STATE_NAMES, S_COMPUTE } from '../sim/state'

export type Role = 'ctl' | 'mem' | 'dp' | 'out' | 'io'
export type Side = 'top' | 'right' | 'bottom' | 'left'

export interface Block {
  id: string
  title: string             // what it is, in plain words
  module: string            // RTL module
  instance: string          // instance name(s) in conv_accel.v
  file?: string             // rtl/<file>
  role: Role
  x: number; y: number; w: number; h: number
  about: string
  badge?: (s: Snapshot) => string
  busy?: (s: Snapshot) => boolean
  drill?: 'array'
  /** has a logic view (see src/logic/bind.ts) */
  logic?: boolean
}

export interface Wire {
  name: string
  width: number
  /** 1: travels with the edge direction, -1: comes back */
  dir?: 1 | -1
  get: (s: Snapshot) => number | ArrayLike<number>
}

/** What a link carries, which decides how it is drawn. */
export type LinkKind = 'bus' | 'control' | 'handshake' | 'memory'

export interface Link {
  id: string
  kind: LinkKind
  from: [string, Side, number]
  to: [string, Side, number]
  label: string
  wires: Wire[]
  live: (s: Snapshot) => boolean
}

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
    about: 'The conductor. A small state machine walks each job through its phases (load kernel, load image, compute, finish). While computing it issues one command every clock cycle: which image pixel and which weight must meet in the array.',
    badge: (s) => {
      const c = s.st.ctrl
      const name = STATE_NAMES[c.state]
      return c.state === S_COMPUTE ? `${name}: tile (${c.r0}, ${c.c0}), kernel row ${c.u}, step ${c.idx}` : name
    },
    busy: (s) => s.st.ctrl.state !== 0,
  },
  {
    id: 'input_side', title: 'Input side', module: 'input_side', instance: 'u_in', file: 'input_side.v',
    role: 'ctl', x: 0, y: 270, w: 220, h: 120,
    about: 'Takes the input stream. Kernel words go straight to the kernel area of the output RAM. Image words go through the row realigner, so that every image row starts on a fresh 32-bit word in the image RAM.',
    badge: (s) => `kernel ${s.st.inp.k_count}/${s.sig.kernel_words}, image ${s.st.inp.i_count}/${s.sig.image_words}`,
    busy: (s) => !!(s.sig.take_k || s.sig.take_i || s.sig.ib_en),
  },
  {
    id: 'image_ram', title: 'Image RAM', module: 'image_ram', instance: 'u_img (2 × 2 KB SRAM)', file: 'image_ram.v',
    role: 'mem', x: 880, y: 700, w: 270, h: 110,
    about: 'Holds the whole image in two sky130 SRAM macros of 2 KB. Even image rows live in bank 0, odd rows in bank 1, 16 words per row. Each macro has two ports, so up to four reads (or writes) can happen per cycle.',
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
    about: 'Turns each controller command into a token: the weight W[u][v], read from the kernel area of the output RAM, plus four control bits (shift, mac, first, last). Tokens enter the top row of the array.',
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
    about: 'Eight rescalers, one per array column, turn a 24-bit sum into an 8-bit pixel: round(sum × M / 2^s), clamped to 255. Two pipeline stages: multiply, then round, shift and clamp.',
    badge: (s) => (s.sig.row_valid ? 'a tile row is ready' : any(s.st.rs.valid_1) ? 'multiplying' : 'idle'),
    busy: (s) => any(s.st.rs.valid_1) || !!s.sig.row_valid,
  },
  {
    id: 'output_writer', title: 'Output writer', module: 'output_writer', instance: 'u_writer', file: 'output_writer.v',
    role: 'out', x: 1150, y: 300, w: 230, h: 100,
    about: 'Puts each finished row of 8 pixels at its final place in the output buffer. Byte masks make sure neighbouring tiles never overwrite each other. When a band of 8 output rows is complete, it tells the output side how many words are ready.',
    badge: (s) => `${s.sig.words_ready} words ready`,
    busy: (s) => !!(s.sig.row_valid || s.st.wr.pend_en),
  },
  {
    id: 'out_ram', title: 'Output RAM', module: 'out_ram', instance: 'u_out_ram (2 × 1 KB SRAM)', file: 'out_ram.v',
    role: 'mem', x: 1150, y: 40, w: 250, h: 110,
    about: 'Two sky130 SRAM macros of 1 KB. Addresses 0 to 127 of each bank form a circular output buffer (1024 pixels, two bands). Addresses 128 to 159 hold the kernel (up to 256 weights).',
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
    about: 'Reads finished words from the output buffer in order, and offers each on out_data with out_valid. It keeps the word steady until the host takes it (out_ready).',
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
      w('job_accept', 1, (s) => s.sig.job_accept), w('n', 7, (s) => s.sig.n),
      w('kernel_words', 7, (s) => s.sig.kernel_words), w('image_words', 11, (s) => s.sig.image_words),
      w('kernel_done', 1, (s) => s.sig.kernel_done, -1), w('image_done', 1, (s) => s.sig.image_done, -1),
    ],
    live: (s) => !!(s.sig.load_kernel || s.sig.load_image),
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
      w('job_accept', 1, (s) => s.sig.job_accept),
      w('tile_r0', 7, (s) => s.sig.tile_r0), w('tile_c0', 7, (s) => s.sig.tile_c0),
      w('tile_last_in_band', 1, (s) => s.sig.tile_last_in_band), w('tile_last_band', 1, (s) => s.sig.tile_last_band),
      w('wout', 7, (s) => s.sig.wout), w('total_words', 10, (s) => s.sig.total_words),
    ],
    live: () => false,
  },
  {
    id: 'rescale_cfg', kind: 'control', from: ['controller', 'bottom', 0.69], to: ['rescale', 'top', 0.5], label: 'M and s',
    wires: [w('scale', 8, (s) => s.sig.scale), w('shift', 5, (s) => s.sig.shift)],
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
    wires: [w('words_ready', 10, (s) => s.sig.words_ready)],
    live: (s) => s.sig.words_ready > s.sig.words_sent,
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
    id: 'os_ctl', kind: 'control', from: ['output_side', 'top', 0.5], to: ['controller', 'right', 0.5], label: 'progress',
    wires: [
      w('words_sent', 10, (s) => s.sig.words_sent), w('all_sent', 1, (s) => s.sig.all_sent),
      w('out_active', 1, (s) => s.sig.out_active, -1), w('job_accept', 1, (s) => s.sig.job_accept, -1),
      w('total_words', 10, (s) => s.sig.total_words, -1), w('last_word_bytes', 2, (s) => s.sig.last_word_bytes, -1),
    ],
    live: (s) => !!s.sig.os_transfer,
  },
]

export const ROLE_COLOR: Record<Role, string> = {
  ctl: 'var(--color-ctl)', mem: 'var(--color-mem)', dp: 'var(--color-dp)', out: 'var(--color-out)', io: 'var(--color-io)',
}
export const ROLE_NAME: Record<Role, string> = {
  ctl: 'control', mem: 'memory', dp: 'datapath', out: 'output path', io: 'chip port',
}

/** Total bits going forward (with the link) and back. */
export function linkBits(l: Link): { fwd: number; back: number } {
  let fwd = 0, back = 0
  for (const w of l.wires) (w.dir === -1 ? (back += w.width) : (fwd += w.width))
  return { fwd, back }
}

/** The valid/ready pair of a handshake link: is a word moving, or is the sender waiting? */
export function handshakeState(l: Link, s: Snapshot): 'move' | 'wait' | 'idle' {
  const v = l.id === 'job' ? s.inp.start : l.id === 'in' ? s.inp.in_valid : s.sig.out_valid
  const r = l.id === 'job' ? s.sig.ready : l.id === 'in' ? s.sig.in_ready : s.inp.out_ready
  return v && r ? 'move' : v ? 'wait' : 'idle'
}

// ---------------------------------------------------------------------------- lanes
// A link is drawn as a bundle of parallel lanes, one per kind of signal:
//   ctl   one thin line per 1-bit signal (enable, valid, ready, ...), lit when it is 1
//   num   one slim lane for the multi-bit control values (addresses, banks, masks, counters)
//   data  one pipe for the data words, thicker for more bits
// Signals going back (dir -1) get their own lanes, with the arrow pointing back.

export type LaneKind = 'ctl' | 'num' | 'data'
export interface Lane { kind: LaneKind; dir: 1 | -1; wires: Wire[]; bits: number }

const DATA = /data|dout|_bank[01]$|feeder_px|tok_w|top_res$|row_pixels/

/** Control signals that are vectors: one enable / valid bit per feeder or column. */
const CTL_VECTOR = /_en$|valid/

export function laneKind(w: Wire): LaneKind {
  if (w.width === 1 || CTL_VECTOR.test(w.name)) return 'ctl'
  return DATA.test(w.name) && w.width >= 8 ? 'data' : 'num'
}

/** The lanes of a link, in drawing order: control lines, numbers, data out, then everything back. */
export function lanesOf(l: Link): Lane[] {
  const lanes: Lane[] = []
  for (const dir of [1, -1] as const) {
    const ws = l.wires.filter((w) => (w.dir ?? 1) === dir)
    for (const w of ws.filter((x) => laneKind(x) === 'ctl')) lanes.push({ kind: 'ctl', dir, wires: [w], bits: w.width })
    const num = ws.filter((x) => laneKind(x) === 'num')
    if (num.length) lanes.push({ kind: 'num', dir, wires: num, bits: num.reduce((a, w) => a + w.width, 0) })
    const data = ws.filter((x) => laneKind(x) === 'data')
    if (data.length) lanes.push({ kind: 'data', dir, wires: data, bits: data.reduce((a, w) => a + w.width, 0) })
  }
  return lanes
}

// ---------------------------------------------------------------------------- one wire per signal
/** Drawn thickness of one signal: data pipes grow with their bits, numbers are slim, bits thin. */
export const pipeWidth = (bits: number) => 5.5 + Math.log2(Math.max(2, bits)) * 1.15
export const wireWidth = (w: Wire) => {
  const k = laneKind(w)
  return k === 'data' ? pipeWidth(w.width) : k === 'num' ? 3.4 : 1.6
}
export const WIRE_GAP = 5

export interface WireLane { wire: Wire; kind: LaneKind; k: number; n: number; offset: number; width: number }

/**
 * Every signal of a link as its own wire, side by side: forward control bits, numbers and data,
 * then the signals going back. `offset` is the wire's distance from the bundle's centre line.
 */
export function wireLanes(l: Link): WireLane[] {
  const order = lanesOf(l).flatMap((ln) => ln.wires)
  const widths = order.map(wireWidth)
  const total = widths.reduce((a, b) => a + b, 0) + WIRE_GAP * Math.max(0, order.length - 1)
  let at = -total / 2
  return order.map((wire, k) => {
    const width = widths[k]
    const offset = at + width / 2
    at += width + WIRE_GAP
    return { wire, kind: laneKind(wire), k, n: order.length, offset, width }
  })
}

export function bundleSpan(l: Link): number {
  const ls = wireLanes(l)
  return ls.length ? ls[ls.length - 1].offset - ls[0].offset + (ls[0].width + ls[ls.length - 1].width) / 2 : 0
}

// ---------------------------------------------------------------------------- cables
/** Cable thickness in the block diagram: 2 px for a few bits, up to 6 px for the widest buses. */
export const cableWidth = (l: Link) => {
  const bits = l.wires.reduce((a, w) => a + w.width, 0)
  return Math.min(6, 2 + Math.log2(Math.max(1, bits)) * 0.55)
}

/** The signals of a link in the order of its strip of dots: forward control, numbers, data; then those going back. */
export const stripOrder = (l: Link) => lanesOf(l).flatMap((ln) => ln.wires)
