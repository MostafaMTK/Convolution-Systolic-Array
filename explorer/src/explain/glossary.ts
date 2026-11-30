// Terms the explanations use. <Term id="..."> shows the definition on hover.

export const GLOSSARY: Record<string, { term: string; def: string }> = {
  pe: { term: 'PE', def: 'Processing element: one small multiply-add unit. This chip has 64, in an 8 × 8 grid. Each owns one output pixel of the current tile.' },
  mac: { term: 'MAC', def: 'Multiply-accumulate: sum ← sum + x × w. One output pixel needs K × K of them.' },
  systolic: { term: 'systolic array', def: 'A grid of identical units where data moves one neighbour per clock cycle, like a pulse. No unit needs a long wire or a shared memory.' },
  os: { term: 'output-stationary', def: 'Each PE keeps the same output pixel for a whole tile, and its sum stays inside the PE. Pixels and weights move; sums do not, until they are finished.' },
  token: { term: 'token', def: 'A weight plus four control bits (shift, mac, first, last). It enters the top row and moves down one row per cycle.' },
  skew: { term: 'skew', def: 'Row i does the same work as row 0, i cycles later, because the token needs i cycles to reach it. The pixel feeders are delayed the same way.' },
  tile: { term: 'tile', def: 'An 8 × 8 block of output pixels: the 64 sums the array computes together.' },
  band: { term: 'band', def: 'A strip of 8 output rows. Its tiles are computed left to right; then the next band starts.' },
  bank: { term: 'SRAM bank', def: 'One SRAM macro. Using two banks (even and odd rows or words) lets two accesses happen in the same cycle.' },
  port: { term: 'SRAM port', def: 'An independent way into a macro. These macros have two: port 0 reads or writes, port 1 only reads.' },
  handshake: { term: 'valid/ready handshake', def: 'The sender raises valid with the data; the receiver raises ready when it can take it. The data moves on a clock edge where both are 1. Either side can pause the stream.' },
  backpressure: { term: 'back-pressure', def: 'The receiver keeps ready at 0, so the sender must hold its data and wait.' },
  rescale: { term: 'rescale', def: 'Turning a 24-bit sum into an 8-bit pixel: round(sum × M / 2^s), clamped to 255.' },
  realigner: { term: 'row realigner', def: 'The image arrives packed (a word can hold the end of one row and the start of the next). The realigner rewrites it so every row starts on a fresh word.' },
  circular: { term: 'circular buffer', def: 'A buffer whose addresses wrap around: old words are overwritten once they were sent.' },
  edge: { term: 'clock edge', def: 'The instant the clock rises. Registers (always @(posedge clk)) change only then; combinational logic (assign) follows its inputs at any time.' },
  comb: { term: 'combinational', def: 'Logic with no memory: its output is a function of its inputs right now (assign, always @*).' },
  fsm: { term: 'state machine', def: 'A register holding the current phase, plus rules saying when to move to the next one.' },
  latency: { term: 'read latency', def: 'The SRAM answers one cycle after a read starts, so every feeder works one cycle ahead of the data it needs.' },
}
