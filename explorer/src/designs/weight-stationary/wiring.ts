// The weight-stationary design's detailed-wiring layout (graph/wiring.ts draws it): the weight
// and psum feeders above the array, the snake's two ends into the writer (which rescales),
// and the kernel and weight reads to the output RAM through the band under the feeders.
import type { DLink, Rect, WiringLayout } from '../../graph/wiring'

/** Where each block sits, and where its title goes (relative to the block). */
const DBLOCKS: Record<string, Rect & { title: [number, number] }> = {
  controller:    { x: 0,    y: 0,    w: 2700, h: 200, title: [130, 14] },
  host_in:       { x: -700, y: 300,  w: 380,  h: 260, title: [16, 12] },
  input_side:    { x: 0,    y: 330,  w: 360,  h: 500, title: [16, 115] },
  weight_feeder: { x: 420,  y: 300,  w: 420,  h: 300, title: [16, 12] },
  psum_feeder:   { x: 960,  y: 300,  w: 260,  h: 300, title: [16, 160] },
  pe_array:      { x: 480,  y: 860,  w: 660,  h: 440, title: [16, 180] },
  out_ram:       { x: 1320, y: 340,  w: 720,  h: 250, title: [200, 12] },
  output_writer: { x: 1320, y: 840,  w: 540,  h: 200, title: [90, 140] },
  pixel_feeder:  { x: 1320, y: 1160, w: 300,  h: 360, title: [16, 160] },
  output_side:   { x: 2200, y: 280,  w: 320,  h: 300, title: [16, 200] },
  host_out:      { x: 2700, y: 300,  w: 360,  h: 200, title: [110, 12] },
  image_ram:     { x: 0,    y: 1600, w: 1700, h: 170, title: [300, 120] },
}

const DLINKS: Record<string, DLink> = {
  job:         { from: ['host_in', 'right', 350],        to: ['controller', 'left', 70], via: -160 },
  in:          { from: ['host_in', 'right', 530],        to: ['input_side', 'left', 530] },
  ctl_in:      { from: ['controller', 'bottom', 150],    to: ['input_side', 'top', 150] },
  img_wr:      { from: ['input_side', 'bottom', 150],    to: ['image_ram', 'top', 150] },
  img_gate:    { from: ['controller', 'bottom', 380],    to: ['image_ram', 'top', 380] },
  split:       { from: ['controller', 'bottom', 395],    to: ['pe_array', 'left', 1000] },
  kernel:      { from: ['input_side', 'right', 750],     to: ['out_ram', 'bottom', 1400] },
  k_sel:       { from: ['controller', 'bottom', 1500],   to: ['out_ram', 'top', 1500] },
  wl:          { from: ['controller', 'bottom', 760],    to: ['weight_feeder', 'top', 760] },
  ps_busy:     { from: ['psum_feeder', 'left', 440],     to: ['weight_feeder', 'right', 440] },
  wt_rd:       { from: ['weight_feeder', 'bottom', 780], to: ['out_ram', 'bottom', 1560], via: 640 },
  tok:         { from: ['weight_feeder', 'bottom', 600], to: ['pe_array', 'top', 600] },
  cmd_ps:      { from: ['controller', 'bottom', 1040],   to: ['psum_feeder', 'top', 1040] },
  ps_rd:       { from: ['psum_feeder', 'right', 400],    to: ['out_ram', 'left', 400] },
  psum:        { from: ['psum_feeder', 'bottom', 1020],  to: ['pe_array', 'top', 1020] },
  fd:          { from: ['controller', 'bottom', 1270],   to: ['pixel_feeder', 'top', 1450], via: 1100 },
  px_rd:       { from: ['pixel_feeder', 'bottom', 1470], to: ['image_ram', 'top', 1470] },
  px:          { from: ['pixel_feeder', 'left', 1270],   to: ['pe_array', 'right', 1270] },
  res:         { from: ['pe_array', 'right', 920],       to: ['output_writer', 'left', 920] },
  wcfg:        { from: ['controller', 'bottom', 2140],   to: ['output_writer', 'right', 940] },
  wr:          { from: ['output_writer', 'top', 1660],   to: ['out_ram', 'bottom', 1660] },
  words_ready: { from: ['output_writer', 'right', 1010],  to: ['output_side', 'bottom', 2490] },
  os_rd:       { from: ['output_side', 'left', 420],     to: ['out_ram', 'right', 420] },
  out:         { from: ['output_side', 'right', 440],    to: ['host_out', 'left', 440] },
  os_ctl:      { from: ['output_side', 'top', 2420],     to: ['controller', 'bottom', 2420] },
}

export const WIRING: WiringLayout = { DBLOCKS, DLINKS, maxCrossings: 405, grid: { x: 340, y: 150, step: 34 } }
