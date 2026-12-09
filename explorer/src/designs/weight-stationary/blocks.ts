// =============================================================================
// blocks.ts - the blocks of designs/weight-stationary/rtl/conv_accel.v and the wires between them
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
    about: 'The conductor. The job goes IDLE → LOAD_KERNEL → LOAD_IMAGE → COMPUTE → FINISH → DONE. In COMPUTE it runs segments back to back: one segment is a pair of output rows (four for K ≤ 4) and one 8 × 8 kernel chunk. It decides each segment 16 cycles ahead and starts the pixel feeders then; afterwards it sends one psum command per cycle, alternating streams A and B.',
    badge: (s) => {
      const c = s.st.ctrl
      const name = STATE_NAMES[c.state]
      return c.state === S_COMPUTE ? `${name}: rows ${c.cur_r}${s.sig.split ? '..' + (c.cur_r + 3) : ', ' + (c.cur_r + 1)}${s.sig.big ? `, chunk ${c.cur_ci}` : ''}, step ${c.j}/${s.sig.seg_len}` : name
    },
    busy: (s) => s.st.ctrl.state !== 0,
  },
  {
    id: 'input_side', title: 'Input side', module: 'input_side', instance: 'u_in', file: 'input_side.v',
    role: 'ctl', x: 0, y: 270, w: 220, h: 120,
    about: 'Takes the input stream. The kernel goes into the output RAM (addresses 128..159, each kernel row aligned to 2 words); the image goes into the image RAM, realigned so every image row starts on a word.',
    badge: (s) => (s.sig.load_kernel ? `kernel word ${s.st.inp.k_count}/${s.sig.kernel_words}` : s.sig.load_image ? `image word ${s.st.inp.i_count}/${s.sig.image_words}` : 'idle'),
    busy: (s) => !!(s.sig.take_r || s.sig.ib_en),
  },
  {
    id: 'image_ram', title: 'Image RAM', module: 'image_ram', instance: 'u_img (2 × 2 KB SRAM)', file: 'image_ram.v',
    role: 'mem', x: 880, y: 700, w: 270, h: 110,
    about: 'Two sky130 SRAM macros of 2 KB: even image rows in bank 0, odd rows in bank 1, 16 words per row. Feeders 0..3 read through port 0, feeders 4..7 through port 1, each at its own fixed phase, so the reads never collide. The outputs are registered next to the macros.',
    badge: (s) => { const r = count(s.sig.px_rd_en); return s.sig.ia_en && s.sig.load_image ? 'image write' : r ? `${r} read${r > 1 ? 's' : ''}` : 'idle' },
    busy: (s) => !!((s.sig.ia_en && s.sig.load_image) || any(s.sig.px_rd_en)),
  },
  {
    id: 'pixel_feeder', title: 'Pixel feeders', module: 'pixel_feeder', instance: 'feeder[0..7].u_feeder (× 8)', file: 'pixel_feeder.v',
    role: 'dp', x: 900, y: 480, w: 210, h: 120,
    about: 'One feeder per array row. Row i needs image row r + u0 + i (stream A) and the row below it (stream B), interleaved pixel by pixel. Each feeder starts 8 cycles after the one above it, the time a psum needs to cross a row.',
    badge: (s) => { const a = count(s.sig.fd_active); return a ? `${a} feeding` : 'idle' },
    busy: (s) => any(s.sig.fd_active),
  },
  {
    id: 'psum_feeder', title: 'Psum feeder', module: 'psum_feeder', instance: 'u_pfeed', file: 'psum_feeder.v',
    role: 'dp', x: 560, y: 40, w: 240, h: 82,
    about: 'Puts one partial sum per cycle into the start of the snake: 0 for the first kernel chunk, or (K > 8) the psum the previous chunk left in the output RAM. It also carries the valid, final and swap bits.',
    badge: (s) => (s.sig.in_pv ? (s.st.pf.p ? `stored psum ${s.sig.in_p}` : 'a new output pixel (0)') : 'idle'),
    busy: (s) => !!s.sig.in_pv,
  },
  {
    id: 'weight_feeder', title: 'Weight feeder', module: 'weight_feeder', instance: 'u_wfeed', file: 'weight_feeder.v',
    role: 'dp', x: 560, y: 160, w: 240, h: 82,
    about: 'Reads one 8 × 8 kernel chunk from the output RAM and sends 64 weight tokens down the snake, each tagged with the number of hops to its PE. They load the shadow weights while the current chunk still computes.',
    badge: (s) => (s.sig.tok_v ? `token: w = ${s.sig.tok_w} for PE ${s.sig.tok_tag}` : s.sig.wl_busy ? 'reading the kernel' : 'idle'),
    busy: (s) => !!(s.sig.tok_v || s.sig.wt_rd_en),
  },
  {
    id: 'pe_array', title: 'Systolic array, 64 PEs on a snake', module: 'pe_array', instance: 'u_array (64 × pe)', file: 'pe_array.v',
    role: 'dp', x: 520, y: 290, w: 320, h: 310, drill: 'array',
    about: 'Weight-stationary: each PE keeps one weight. Partial sums walk the snake through all 64 PEs, one PE per cycle; pixels walk along each row the other way, so a psum meets a new pixel at every hop. After 64 hops a psum holds a whole output pixel (or a whole chunk of it).',
    badge: (s) => { const n = count(s.st.pe.pv_q); return n ? `${n} psums on the snake` : 'empty' },
    busy: (s) => any(s.st.pe.pv_q),
  },
  {
    id: 'output_writer', title: 'Output writer', module: 'output_writer', instance: 'u_writer', file: 'output_writer.v',
    role: 'out', x: 1150, y: 300, w: 230, h: 120,
    about: 'Takes the psums leaving the snake. Partial ones (K > 8, chunks 0..2) go to the psum area of the output RAM; final ones are rescaled (two rescalers inside), packed into words per output row and written into the circular output buffer.',
    badge: (s) => `${s.sig.words_ready} words ready`,
    busy: (s) => !!(s.sig.out_pv || s.sig.c0_en || s.sig.c1_en),
  },
  {
    id: 'out_ram', title: 'Output RAM', module: 'out_ram', instance: 'u_out_ram (2 × 1 KB SRAM)', file: 'out_ram.v',
    role: 'mem', x: 1150, y: 40, w: 250, h: 110,
    about: 'Two 1 KB macros: 0..127 the circular output buffer, 128..159 the kernel, 160..215 the parked psums (stream A in bank 0, B in bank 1). Port 1 serves the psum feeder first, then the weight feeder, then the output side.',
    badge: (s) => [s.sig.c0_en || s.sig.c1_en ? 'write' : '', s.sig.ps_rd_en ? 'psum read' : '', s.sig.wt_rd_en ? 'kernel read' : '', s.sig.os_rd_en ? 'output read' : ''].filter(Boolean).join(', ') || 'idle',
    busy: (s) => !!(s.sig.c0_en || s.sig.c1_en || s.sig.ps_rd_en || s.sig.wt_rd_en || s.sig.os_rd_en),
  },
  {
    id: 'output_side', title: 'Output side', module: 'output_side', instance: 'u_out', file: 'output_side.v',
    role: 'out', x: 1500, y: 40, w: 220, h: 110,
    about: 'Reads the finished words in order and sends them, one word every 2 cycles.',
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
  { id: 'job', kind: 'handshake', from: ['host_in', 'right', 0.2], to: ['controller', 'left', 0.5], label: 'job',
    wires: [w('cfg_image_size', 7, (s) => s.inp.cfg_image_size), w('cfg_kernel_size', 5, (s) => s.inp.cfg_kernel_size),
      w('cfg_scale', 8, (s) => s.inp.cfg_scale), w('cfg_shift', 5, (s) => s.inp.cfg_shift),
      w('start', 1, (s) => s.inp.start), w('ready', 1, (s) => s.sig.ready, -1), w('done', 1, (s) => s.sig.done, -1)],
    live: (s) => !!(s.inp.start || s.sig.done) },
  { id: 'in', kind: 'handshake', from: ['host_in', 'right', 0.75], to: ['input_side', 'left', 0.5], label: 'in_data',
    wires: [w('in_data', 32, (s) => s.inp.in_data), w('in_valid', 1, (s) => s.inp.in_valid), w('in_ready', 1, (s) => s.sig.in_ready, -1)],
    live: (s) => !!(s.inp.in_valid && s.sig.in_ready) },
  { id: 'ctl_in', kind: 'control', from: ['controller', 'bottom', 0.075], to: ['input_side', 'top', 0.5], label: 'phase',
    wires: [w('load_kernel', 1, (s) => s.sig.load_kernel), w('load_image', 1, (s) => s.sig.load_image),
      w('job_accept', 1, (s) => s.sig.job_accept), w('n', 7, (s) => s.sig.n), w('kernel_words', 7, (s) => s.sig.kernel_words),
      w('image_words', 11, (s) => s.sig.image_words),
      w('kernel_done', 1, (s) => s.sig.kernel_done, -1), w('image_done', 1, (s) => s.sig.image_done, -1)],
    live: (s) => !!(s.sig.load_kernel || s.sig.load_image) },
  { id: 'img_wr', kind: 'memory', from: ['input_side', 'bottom', 0.5], to: ['image_ram', 'left', 0.5], label: 'image writes',
    wires: [w('ia_en', 1, (s) => s.sig.ia_en), w('ia_bank', 1, (s) => s.sig.ia_bank), w('ia_addr', 9, (s) => s.sig.ia_addr),
      w('ia_data', 32, (s) => s.sig.ia_data), w('ia_mask', 4, (s) => s.sig.ia_mask),
      w('ib_en', 1, (s) => s.sig.ib_en), w('ib_bank', 1, (s) => s.sig.ib_bank), w('ib_addr', 9, (s) => s.sig.ib_addr),
      w('ib_data', 32, (s) => s.sig.ib_data), w('ib_mask', 4, (s) => s.sig.ib_mask)],
    live: (s) => !!(s.sig.load_image && (s.sig.ia_en || s.sig.ib_en)) },
  { id: 'kernel', kind: 'memory', from: ['input_side', 'right', 0.3], to: ['out_ram', 'left', 0.5], label: 'kernel',
    wires: [w('ia_en', 1, (s) => s.sig.ia_en), w('ia_addr', 9, (s) => s.sig.ia_addr), w('ia_data', 32, (s) => s.sig.ia_data)],
    live: (s) => !!(s.sig.load_kernel && s.sig.ia_en) },
  { id: 'fd', kind: 'control', from: ['controller', 'bottom', 0.775], to: ['pixel_feeder', 'right', 0.3], label: 'segment start',
    wires: [w('fd_start', 1, (s) => s.sig.fd_start), w('fd_ra', 7, (s) => s.sig.fd_ra), w('fd_v0w', 2, (s) => s.sig.fd_v0w),
      w('st_in', 8, (s) => s.sig.fd_st_in), w('ra_in', 56, (s) => s.sig.fd_ra_in), w('v0w_in', 16, (s) => s.sig.fd_v0w_in)],
    live: (s) => !!s.sig.fd_start },
  { id: 'px_rd', kind: 'memory', from: ['pixel_feeder', 'bottom', 0.5], to: ['image_ram', 'top', 0.45], label: 'reads',
    wires: [w('px_rd_en', 8, (s) => s.sig.px_rd_en), w('px_rd_bank', 8, (s) => s.sig.px_rd_bank), w('px_rd_addr', 72, (s) => s.sig.px_rd_addr),
      w('img_p0_bank0', 32, (s) => s.st.imgq.p0_dout[0], -1), w('img_p0_bank1', 32, (s) => s.st.imgq.p0_dout[1], -1),
      w('img_p1_bank0', 32, (s) => s.st.imgq.p1_dout[0], -1), w('img_p1_bank1', 32, (s) => s.st.imgq.p1_dout[1], -1)],
    live: (s) => any(s.sig.px_rd_en) },
  { id: 'px', kind: 'bus', from: ['pixel_feeder', 'left', 0.5], to: ['pe_array', 'right', 0.77], label: 'pixels',
    wires: [w('feeder_px', 64, (s) => s.sig.feeder_px)], live: (s) => any(s.sig.fd_active) },
  { id: 'cmd_ps', kind: 'control', from: ['controller', 'bottom', 0.4], to: ['psum_feeder', 'top', 0.5], label: 'psum commands',
    wires: [w('cmd_v', 1, (s) => s.sig.cmd_v), w('cmd_v2', 1, (s) => s.sig.cmd_v2), w('cmd_b', 1, (s) => s.sig.cmd_b),
      w('cmd_m', 6, (s) => s.sig.cmd_m), w('cmd_rd', 1, (s) => s.sig.cmd_rd), w('cmd_f', 1, (s) => s.sig.cmd_f), w('cmd_sw', 1, (s) => s.sig.cmd_sw)],
    live: (s) => !!s.sig.cmd_v },
  { id: 'ps_rd', kind: 'memory', from: ['psum_feeder', 'right', 0.5], to: ['out_ram', 'left', 0.2], label: 'parked psums',
    wires: [w('ps_rd_en', 1, (s) => s.sig.ps_rd_en), w('ps_rd_bank', 1, (s) => s.sig.ps_rd_bank), w('ps_rd_addr', 8, (s) => s.sig.ps_rd_addr),
      w('out_p1_bank0', 32, (s) => s.st.out[0].dout1, -1), w('out_p1_bank1', 32, (s) => s.st.out[1].dout1, -1)],
    live: (s) => !!s.sig.ps_rd_en },
  { id: 'psum', kind: 'bus', from: ['psum_feeder', 'bottom', 0.3], to: ['pe_array', 'top', 0.3], label: 'snake start',
    wires: [w('in_p', 24, (s) => s.sig.in_p), w('in_pv', 1, (s) => s.sig.in_pv), w('in_pf', 1, (s) => s.sig.in_pf),
      w('in_sw', 1, (s) => s.sig.in_sw), w('in2_pv', 1, (s) => s.sig.in2_pv)],
    live: (s) => !!s.sig.in_pv },
  { id: 'wl', kind: 'control', from: ['controller', 'bottom', 0.55], to: ['weight_feeder', 'top', 0.7], label: 'load a chunk',
    wires: [w('wl_start', 1, (s) => s.sig.wl_start), w('wl_ci', 2, (s) => s.sig.wl_ci), w('split', 1, (s) => s.sig.split), w('wl_busy', 1, (s) => s.sig.wl_busy, -1)],
    live: (s) => !!s.sig.wl_start },
  { id: 'wt_rd', kind: 'memory', from: ['weight_feeder', 'right', 0.5], to: ['out_ram', 'left', 0.8], label: 'kernel reads',
    wires: [w('wt_rd_en', 1, (s) => s.sig.wt_rd_en), w('wt_rd_bank', 1, (s) => s.sig.wt_rd_bank), w('wt_rd_addr', 8, (s) => s.sig.wt_rd_addr)],
    live: (s) => !!s.sig.wt_rd_en },
  { id: 'tok', kind: 'bus', from: ['weight_feeder', 'bottom', 0.5], to: ['pe_array', 'top', 0.6], label: 'weight tokens',
    wires: [w('tok_w', 8, (s) => s.sig.tok_w), w('tok_tag', 6, (s) => s.sig.tok_tag), w('tok_v', 1, (s) => s.sig.tok_v)],
    live: (s) => !!s.sig.tok_v },
  { id: 'res', kind: 'bus', from: ['pe_array', 'right', 0.17], to: ['output_writer', 'left', 0.5], label: 'snake ends',
    wires: [w('mid_p', 24, (s) => s.sig.mid_p), w('mid_pv', 1, (s) => s.sig.mid_pv), w('mid_pf', 1, (s) => s.sig.mid_pf),
      w('out_p', 24, (s) => s.sig.out_p), w('out_pv', 1, (s) => s.sig.out_pv), w('out_pf', 1, (s) => s.sig.out_pf)],
    live: (s) => !!(s.sig.out_pv || (s.sig.split && s.sig.mid_pv)) },
  { id: 'wcfg', kind: 'control', from: ['controller', 'bottom', 0.97], to: ['output_writer', 'right', 0.3], label: 'Wout, M, s, stream',
    wires: [w('wout', 7, (s) => s.sig.wout), w('scale', 8, (s) => s.sig.scale), w('shift', 5, (s) => s.sig.shift),
      w('total_words', 10, (s) => s.sig.total_words), w('parity', 1, (s) => s.sig.parity)],
    live: () => false },
  { id: 'wr', kind: 'memory', from: ['output_writer', 'top', 0.5], to: ['out_ram', 'bottom', 0.5], label: 'writes',
    wires: [w('c0_en', 1, (s) => s.sig.c0_en), w('c0_addr', 8, (s) => s.sig.c0_addr), w('c0_data', 32, (s) => s.sig.c0_data), w('c0_mask', 4, (s) => s.sig.c0_mask),
      w('c1_en', 1, (s) => s.sig.c1_en), w('c1_addr', 8, (s) => s.sig.c1_addr), w('c1_data', 32, (s) => s.sig.c1_data), w('c1_mask', 4, (s) => s.sig.c1_mask)],
    live: (s) => !!(s.sig.c0_en || s.sig.c1_en) },
  { id: 'words_ready', kind: 'control', from: ['output_writer', 'right', 0.7], to: ['output_side', 'bottom', 0.5], label: 'words ready',
    wires: [w('words_ready', 10, (s) => s.sig.words_ready)], live: (s) => s.sig.words_ready > s.st.os.next_word },
  { id: 'os_rd', kind: 'memory', from: ['output_side', 'left', 0.5], to: ['out_ram', 'right', 0.5], label: 'reads',
    wires: [w('os_rd_en', 1, (s) => s.sig.os_rd_en), w('os_rd_bank', 1, (s) => s.sig.os_rd_bank), w('os_rd_addr', 8, (s) => s.sig.os_rd_addr),
      w('port_busy', 2, (s) => s.sig.port_busy, -1)],
    live: (s) => !!s.sig.os_rd_en },
  { id: 'out', kind: 'handshake', from: ['output_side', 'right', 0.5], to: ['host_out', 'left', 0.5], label: 'out_data',
    wires: [w('out_data', 32, (s) => s.sig.out_data), w('out_valid', 1, (s) => s.sig.out_valid), w('out_ready', 1, (s) => s.inp.out_ready, -1)],
    live: (s) => !!(s.sig.out_valid && s.inp.out_ready) },
  { id: 'os_ctl', kind: 'control', from: ['output_side', 'top', 0.5], to: ['controller', 'right', 0.5], label: 'progress',
    wires: [w('words_sent', 10, (s) => s.sig.words_sent), w('all_sent', 1, (s) => s.sig.all_sent),
      w('out_active', 1, (s) => s.sig.out_active, -1), w('total_words', 10, (s) => s.sig.total_words, -1)],
    live: (s) => !!s.sig.os_transfer },
]
export const LINKS = LK as unknown as Link[]
