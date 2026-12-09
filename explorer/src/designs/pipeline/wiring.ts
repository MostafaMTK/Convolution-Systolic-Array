// The pipeline design's detailed-wiring layout (the base one plus the bank-busy links) (graph/wiring.ts draws it).
import type { DLink, Rect, WiringLayout } from '../../graph/wiring'

/** Where each block sits, and where its title goes (relative to the block). */
const DBLOCKS: Record<string, Rect & { title: [number, number] }> = {
  controller:    { x: 0,    y: 0,    w: 2400, h: 200, title: [130, 14] },
  host_in:       { x: -700, y: 300,  w: 380,  h: 260, title: [16, 12] },
  input_side:    { x: 0,    y: 330,  w: 360,  h: 300, title: [16, 115] },
  weight_feeder: { x: 420,  y: 300,  w: 460,  h: 150, title: [16, 12] },
  pe_array:      { x: 480,  y: 620,  w: 440,  h: 440, title: [16, 72] },
  out_ram:       { x: 1060, y: 280,  w: 720,  h: 250, title: [200, 12] },
  rescale:       { x: 1060, y: 610,  w: 300,  h: 200, title: [16, 140] },
  pixel_feeder:  { x: 1060, y: 880,  w: 300,  h: 300, title: [16, 82] },
  output_writer: { x: 1500, y: 650,  w: 380,  h: 230, title: [16, 110] },
  output_side:   { x: 2000, y: 280,  w: 320,  h: 300, title: [16, 150] },
  host_out:      { x: 2500, y: 300,  w: 360,  h: 200, title: [110, 12] },
  image_ram:     { x: 0,    y: 1260, w: 1400, h: 170, title: [300, 120] },
}

const DLINKS: Record<string, DLink> = {
  job:         { from: ['host_in', 'right', 350],        to: ['controller', 'left', 70], via: -160 },
  in:          { from: ['host_in', 'right', 530],        to: ['input_side', 'left', 530] },
  ctl_in:      { from: ['controller', 'bottom', 150],    to: ['input_side', 'top', 150] },
  kernel:      { from: ['input_side', 'right', 490],     to: ['out_ram', 'left', 490] },
  img_wr:      { from: ['input_side', 'bottom', 150],    to: ['image_ram', 'top', 150] },
  cmd_px:      { from: ['controller', 'bottom', 950],    to: ['pixel_feeder', 'top', 1150], via: 845 },
  px_rd:       { from: ['pixel_feeder', 'bottom', 1210], to: ['image_ram', 'top', 1210] },
  px:          { from: ['pixel_feeder', 'left', 1040],   to: ['pe_array', 'right', 1040] },
  cmd_w:       { from: ['controller', 'bottom', 720],    to: ['weight_feeder', 'top', 720] },
  wt_rd:       { from: ['weight_feeder', 'right', 380],  to: ['out_ram', 'left', 380] },
  img_busy:    { from: ['image_ram', 'top', 300],        to: ['input_side', 'bottom', 300] },
  k_busy:      { from: ['output_writer', 'top', 1800],   to: ['input_side', 'right', 580] },
  tok:         { from: ['weight_feeder', 'bottom', 720], to: ['pe_array', 'top', 720] },
  wt_busy:     { from: ['weight_feeder', 'top', 800],    to: ['output_side', 'top', 2050], via: 240 },
  res:         { from: ['pe_array', 'right', 715],       to: ['rescale', 'left', 715] },
  rows:        { from: ['rescale', 'right', 700],        to: ['output_writer', 'left', 700] },
  tile:        { from: ['controller', 'bottom', 1940],   to: ['output_writer', 'right', 760] },
  rescale_cfg: { from: ['controller', 'bottom', 1005],   to: ['rescale', 'left', 655] },
  wr:          { from: ['output_writer', 'top', 1700],   to: ['out_ram', 'bottom', 1700] },
  words_ready: { from: ['output_writer', 'right', 830],  to: ['output_side', 'bottom', 2280] },
  os_rd:       { from: ['output_side', 'left', 390],     to: ['out_ram', 'right', 390] },
  out:         { from: ['output_side', 'right', 400],    to: ['host_out', 'left', 400] },
  os_ctl:      { from: ['output_side', 'top', 2150],     to: ['controller', 'bottom', 2150] },
}


export const WIRING: WiringLayout = { DBLOCKS, DLINKS, maxCrossings: 210 }
