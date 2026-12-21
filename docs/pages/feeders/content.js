// Text, test scenarios and corner cases. A jump is [scenario, event, occurrence]; jumps.js holds the cycles.
(function (root) {
const j = (N, K) => ({ N, K });
const SC = {
  p1: { n: 'Small job (p1)', d: 'N = 16, K = 3', jobs: [j(16, 3)] },
  odd: { n: 'Odd image size', d: 'N = 17, K = 4', jobs: [j(17, 4)] },
  k2: { n: 'Smallest kernel', d: 'N = 17, K = 2', jobs: [j(17, 2)] },
  one: { n: 'One output pixel', d: 'N = 16, K = 16', jobs: [j(16, 16)] },
  p3: { n: 'Big kernel (p3)', d: 'N = 32, K = 13', jobs: [j(32, 13)] },
  wide: { n: 'Widest image', d: 'N = 64, K = 3', jobs: [j(64, 3)] },
  big: { n: 'Largest job', d: 'N = 64, K = 16', jobs: [j(64, 16)] },
  slowin: { n: 'Slow input', d: 'N = 30, K = 5, a word every 4 cycles', jobs: [j(30, 5)], in: { every: 4, len: 3 } },
  slowout: { n: 'Slow output', d: 'N = 40, K = 3, host takes a word every 8 cycles', jobs: [j(40, 3)], out: { every: 8, len: 7 } },
  mid: { n: 'Very slow output, K = 9', d: 'N = 33, K = 9, host takes a word every 24 cycles', jobs: [j(33, 9)], out: { every: 24, len: 23 } },
  p4: { n: 'Three jobs (p4)', d: '16/2, 40/7, 16/3', jobs: [j(16, 2), j(40, 7), j(16, 3)] },
  bk: { n: 'Big kernel second', d: '16/2, 24/12, 16/3', jobs: [j(16, 2), j(24, 12), j(16, 3)] },
  bodd: { n: 'Odd sizes in a batch', d: '21/3, 19/4, 17/2', jobs: [j(21, 3), j(19, 4), j(17, 2)] },
  bslow: { n: 'Four small jobs, slow output', d: '16/2, 16/3, 16/2, 16/4', jobs: [j(16, 2), j(16, 3), j(16, 2), j(16, 4)], out: { every: 12, len: 11 } },
  two: { n: 'Two jobs in a row', d: '18/3 then 17/5', jobs: [j(18, 3), j(17, 5)] }
};
const EV = {
  accept: 'Job accepted', kWord: 'Kernel word written', iWord: 'Image word written', iRowEnds: 'Image row ends in this word', rowSplit: 'Word shared by two image rows', tailMade: 'Row leaves a tail', tailWrite: 'Tail written', tailAndNext: 'Tail and next row written together', kTail: 'Kernel row leaves a tail',
  fRead: 'Pixel feeder reads', twoReads: 'Two feeders read at once', wtRead: 'Weight read', bandStart: 'Band starts', tileStart: 'Tile starts', padding: 'Padding command', tileRow: 'Tile row arrives', threeWords: 'Tile row needs a third word', colMasked: 'Columns outside the output masked', rowDropped: 'Row outside the output dropped',
  colOutside: 'Feeder reads past the last column', rowOutside: 'Feeder reads past the last row', colOver64: 'Column number above 63', rowWrap: 'Row number above 63', osRead: 'Output side reads', sent: 'Host takes a word', osYields: 'Output side gives up the port', osWaitsBand: 'Output side waits for a band', outStall: 'Host not ready', inStall: 'Host has no word', outWrap: 'Writer wraps in the output ring', outWrapRead: 'Output side wraps in the ring', roomWait: 'Waiting for output room',
  overlap: 'Loading while computing', kSlot1: 'Kernel goes to slot 1', wtSlot1: 'Weight read from slot 1', kWaitsWriter: 'Kernel word waits for the writer', iWaitsRow: 'Image word waits for its row', iWaitsBank: 'Image word waits for the port', tailWaits: 'Tail waits for the port', queueFull: 'Output queue full', take: 'Job moves to COMPUTE', flush: 'Feeders flush', twoJobsOut: 'Two jobs in the output stage',
  rowsWait: 'Waiting for image rows', ringFull: 'Image ring full', ringReuse: 'Ring slot overwritten', ringRead: 'Feeder reads a reused slot', loadWhileCompute: 'Image word written during compute', shadowLoad: 'Shadow window loaded', btRead: 'Bottom feeder reads', btSecond: 'Bottom feeder, second read', btBoth: 'Bottom feeder uses both ports', btOutside: 'Bottom feeder reads past the image', wtBank0: 'Weight read on bank 0, port 1', wtBank1: 'Weight read on bank 1, port 1', wtPort0: 'Weight read falls back to port 0', wtRefused: 'Weight read refused', headFromSram: 'Queue refilled straight from the SRAM', mixedWord: 'Output word mixes two rows', flushWord: 'Final flush', skid: 'Skid register in use', osNoRoom: 'Output side has no room',
  wtFirst: 'Chunk 0 starts loading', wtZero: 'Kernel word outside the kernel', splitRepeat: 'Split mode: kernel read again', token: 'Weight token leaves', wlWait: 'Waiting for weights', decide: 'Segment decided', fdStart: 'Feeder start pulse', segStart: 'Segment starts', readA: 'Stream A read', readB: 'Stream B read', readHeadA: 'Chain head reads stream A', head4: 'Feeder 4 heads its own chain', reuse: 'Word taken from the feeder above', colPartial: 'Word partly outside the image', emptySlot: 'Empty psum slot', chunkLoad: 'Next chunk starts loading', psWrite: 'Psum parked', psRead: 'Psum read back', wtYields: 'Weight read waits', packWrite: 'Packed word written', partialWord: 'Partial word written', packWaits: 'Packed word waits', k2: 'One word ends two kernel rows', oldestFirst: 'Several words wait for one port', ageMatters: 'Oldest is not the lowest stream', iWaitsKernel: 'Image word waits for a kernel read', coastLost: 'Coasting feeder loses the port'
};
const D = {};
// ------------------------------------------------------------------ BASE
D.base = {
  hash: 'base', name: 'Base', branch: 'main', sc: ['p1', 'odd', 'k2', 'one', 'p3', 'wide', 'big', 'slowin', 'slowout'],
  lead: 'Load everything, then compute. The whole image sits in SRAM before the first feeder read, so the only thing the design has to get right is timing.',
  map: [
    { m: 'Image RAM, 2 macros of 2 KB', each: 'bank 0 even rows, bank 1 odd rows', size: 512, a: [[0, 511, '32 image rows, 16 words each', 'pix']], f: 'pixel (R, C) → bank R mod 2, address (R/2)·16 + C/4, byte C mod 4' },
    { m: 'Output RAM, 2 macros of 1 KB', each: 'both banks alike', size: 256, a: [[0, 127, 'output ring, 128 words', 'out'], [128, 159, 'kernel', 'ker'], [160, 255, 'unused', 'no']], f: 'output word w → bank w mod 2, address (w/2) mod 128. Kernel word k → bank k mod 2, address 128 + k/2' }],
  ports: [['Image RAM, port 0', 'image writes while loading; feeders 0 to 3 while computing', 'never overlap: different phases'], ['Image RAM, port 1', 'feeders 4 to 7', 'never waits'], ['Output RAM, port 0', 'kernel words, then result words on channels A and B', 'A and B always hit different banks'], ['Output RAM, port 1', 'weight feeder first, output side second', 'output side waits one cycle']],
  life: [
    ['The kernel is stored exactly as it arrives', 'Weights come packed, 4 per word. Word k goes to bank k mod 2 at address 128 + k/2. Nothing is re-aligned: the weight feeder will use them in the same order.', ['p1', 'kWord', 0]],
    ['The realigner starts every image row on a new word', 'The host sends one continuous byte stream, but each feeder wants its row to begin at lane 0. The input side keeps 0 to 3 leftover bytes in hold, joins them to the next word and writes row-aligned words. Each row owns a slot of 16 words, whatever N is.', ['p1', 'iWord', 0]],
    ['Feeder 0 reads the first word', 'The command carries shift, row and column. If the column is lane 0 of a word, feeder 0 starts a read in that same cycle (S0). The SRAM answers in the next cycle (S1) and the word is caught in word_q. The pixel reaches PE(0,7) in S2.', ['p1', 'fRead', 0]],
    ['The command walks down the feeder chain', 'Each feeder registers the command and hands it on, so feeder i acts i cycles later and adds i to the row. From the fifth cycle two feeders read together: feeder 0 on port 0 and feeder 4 on port 1.', ['p1', 'twoReads', 0]],
    ['After 7 fill shifts the weights join in', 'Columns c0 to c0+6 only fill the row. On the 8th shift the first MAC goes out. The weight feeder has the same S0, S1, S2 delay as a pixel feeder, so weight and pixel arrive together.', ['p1', 'wtRead', 0]],
    ['Finished tile rows are written to their final place', 'Eight pixels arrive every 2 cycles. They start at stream position q = r·Wout + c0, which can touch 3 words. Words 1 and 2 are written at once, one per bank. The third waits one cycle.', ['p1', 'tileRow', 0]],
    ['The output side reads a band once it is complete', 'words_ready jumps when the last tile row of a band is written. The output side then reads a word every 2 cycles and offers it to the host.', ['p1', 'osRead', 0]]],
  blocks: [
    ['Pixel feeders (8)', 'One per array row. Feeder i streams image row r0 + u + i from column c0 on, one pixel per shift, and reads the SRAM once per 4 pixels.', 'Storage: one 32-bit word (word_q) and a 2-bit lane.', 'Why no arbiter: every kernel row starts on a multiple of 4 commands and is padded to a multiple of 4. Feeder i therefore reads only on cycles that are i mod 4, so only i and i+4 ever read together, and they use different ports.'],
    ['Weight feeder (1)', 'Turns each command into a token: weight plus shift, mac, first and last. It reads one kernel word per 4 MACs.', 'Storage: one 32-bit word.', 'Weights run 0, 1, 2 … K²−1 and then start again for the next tile, so the kernel is re-read once per tile.'],
    ['Output writer and output side', 'The writer places tile rows with byte masks, so two tiles can share a word. The output side reads words 0, 1, 2 … and clears unused bytes of the last one.', 'One read in flight: a word every 2 cycles at best.', 'A band may start only if its last pixel fits: end of band ≤ pixels sent + 1024.']],
  tests: [
    ['p1', 'Start here. 16 is a multiple of 4, so the realigner never holds anything. Four tiles of 36 cycles.', [['p1', 'twoReads', 0, 'feeders 0 and 4 share a cycle'], ['p1', 'osYields', 0, 'the only port conflict of the job']]],
    ['odd', 'N = 17 forces the realigner to work: every word after row 0 is shifted, and rows end in the middle of words.', [['odd', 'rowSplit', 0, 'word 4 holds the end of row 0 and the start of row 1'], ['odd', 'tailAndNext', 0, 'two writes in one cycle, one per bank']]],
    ['p3', 'K = 13 needs 20 commands per kernel row, so there is no padding, and 43 kernel reads per tile.', [['p3', 'wtRead', 0, 'first of 43 reads'], ['p3', 'tileRow', 0, 'first result, 266 cycles after the tile’s first command']]],
    ['wide', 'N = 64 fills the image RAM completely, and the output ring wraps 3 times.', [['wide', 'colOver64', 0, 'a feeder asks for column 64'], ['wide', 'outWrap', 0, 'word 256 lands on address 0 again']]],
    ['slowout', 'The host takes one word every 8 cycles. Watch the array stop at a band start, never inside a band.', [['slowout', 'roomWait', 0, 'the band does not fit yet'], ['slowout', 'bandStart', 4, 'the last band finally starts']]],
    ['slowin', 'One input word every 4 cycles. Loading takes 4 times as long; the feeders never notice because they start afterwards.', [['slowin', 'inStall', 0, 'in_ready is high, no word comes'], ['slowin', 'bandStart', 0, 'compute begins only now']]]],
  corners: [
    ['A row ends in the middle of a word', 'When N is not a multiple of 4, one input word can hold the last pixels of row R and the first pixels of row R+1. The first part is written with a byte mask; the rest waits in hold.', ['odd', 'rowSplit', 0]],
    ['One input word creates two writes for the same row', 'hold plus the new bytes can be 5 to 7 bytes: a full word and a short tail, both for the same bank. The tail is written one cycle later. By then the realigner is writing the next row, which is in the other bank, so nothing stalls.', ['odd', 'tailAndNext', 0]],
    ['Feeders read past the last column', 'A tile always runs 8 columns wide, even if Wout is not a multiple of 8. The feeder reads words that were never written (X in simulation). They only reach PEs whose result is masked away by the writer.', ['p1', 'colOutside', 0]],
    ['Feeders read past the last row', 'The same in the other direction: the last band can ask for rows N and above. The writer drops those tile rows completely.', ['p1', 'rowOutside', 0]],
    ['Column 64 spills into the next row slot', 'With N = 64, col/4 can reach 16, which carries into the row part of the address. The feeder reads word 0 of another row. Harmless for the same reason: those columns are beyond Wout.', ['wide', 'colOver64', 0]],
    ['Row 64 wraps to row 0', 'With N = 64 the last band asks for rows 64 and up. The address has only 5 row bits per bank, so the read lands on the first rows again.', ['big', 'rowWrap', 0]],
    ['Weight feeder and output side want the same bank', 'A MAC cannot be delayed, because 64 PEs depend on it. So the weight read wins and the output side tries again in the next cycle.', ['p1', 'osYields', 0]],
    ['A tile row needs three words', 'It happens when q mod 4 is not 0. The third word uses channel A in the free cycle between two tile rows. With Wout a multiple of 4 it never happens.', ['p1', 'threeWords', 0]],
    ['Padding commands', 'K + 7 is rounded up to a multiple of 4. The padding does nothing, but without it the read rhythm would break and feeders would collide. For K = 5, 9 and 13 there is none.', ['p1', 'padding', 0]],
    ['A weight word waits across kernel rows', 'With K = 3, word 0 holds W[0][0..2] and W[1][0]. The last one is used only after 9 commands without a MAC. The word simply stays in word_q.', ['p1', 'wtRead', 1]],
    ['No room in the output ring', 'The ring holds 1024 pixels. If the host is slow, the next band waits at its first command. Inside a band nothing can stall.', ['slowout', 'roomWait', 0]],
    ['Exactly one output pixel', 'N = K = 16 gives Wout = 1. The feeders still run a full 8 × 8 tile of 384 cycles; the writer keeps 1 byte, and the output side sends it with three zero bytes.', ['one', 'tileRow', 0]]],
  ex: { link: '', rows: [['p1', 'Memory → Input side', 5, 'kernel word 0 goes to address 128 of bank 0'], ['p1', 'Memory → Input side', 12, 'the 4th word ends row 0'], ['p1', 'Memory → Pixel feeders', 80, 'feeders 0 and 4 read together, on ports 0 and 1'], ['p1', 'Memory → Output writer', 115, 'first tile row: words 0 and 1 together'], ['p1', 'Memory → Output writer', 117, 'row 1 needs a third word, written at 118'], ['p1', 'Memory → Weight feeder', 191, 'port 1 is taken: the output side waits'], ['N = 17, K = 4', 'Memory → Input side', 18, 'a tail is made; step once to see it written']] }
};
// ------------------------------------------------------------------ PIPELINE
D.pipe = {
  hash: 'pipeline', name: 'Pipeline', branch: 'pipeline', sc: ['p4', 'bk', 'bodd', 'bslow', 'p1'],
  lead: 'Same feeders, same array. What changes is that the next job loads while this one computes, so two jobs share the memories and the input side must learn to wait.',
  map: [
    { m: 'Image RAM, 2 macros of 2 KB', each: 'row R always at the same address, for every job', size: 512, a: [[0, 511, '32 image rows, shared by the computing and the loading job', 'pix']], f: 'row R of job n+1 replaces row R of job n, once job n no longer reads it' },
    { m: 'Output RAM, 2 macros of 1 KB', each: 'both banks alike', size: 256, a: [[0, 127, 'one ring for all jobs', 'out'], [128, 159, 'kernel 0', 'ker'], [160, 191, 'kernel 1', 'ker'], [192, 255, 'unused', 'no']], f: 'absolute word w → bank w mod 2, address (w/2) mod 128. Kernel word k → address 128 + 32·slot + k/2' }],
  ports: [['Image RAM, port 0', 'feeders 0 to 3 first; image writes when that bank is free', 'input side waits (in_ready = 0)'], ['Image RAM, port 1', 'feeders 4 to 7', 'never waits'], ['Output RAM, port 0', 'result words first; kernel words of the next job second', 'kernel word waits'], ['Output RAM, port 1', 'weight feeder first, output side second', 'output side waits']],
  life: [
    ['Job 1 loads into an idle chip', 'Nothing differs from the base: kernel to slot 0, image to the image RAM.', ['p4', 'kWord', 0]],
    ['take: job 1 moves to COMPUTE', 'Its configuration is copied (c_*), its output words get a start number, and LOAD is free for the next job.', ['p4', 'take', 0]],
    ['Job 2 loads its kernel into slot 1', 'The weight feeder keeps reading slot 0 for job 1. The slot bit flips at every accept, so loader and reader never meet.', ['p4', 'kSlot1', 0]],
    ['The first image word of job 2 must wait', 'Row 0 of job 2 goes exactly where row 0 of job 1 is, and the feeders still read that. in_ready stays low.', ['p4', 'iWaitsRow', 0]],
    ['Rows are released band by band', 'When job 1 starts its band at r0 = 8, rows 0 to 7 are no longer needed. The release comes 16 cycles later, at 140, when the last old commands have left the feeder chain. One cycle after that a feeder holds the bank, so the word waits once more.', ['p4', 'iWaitsBank', 0]],
    ['All rows become free after the flush', 'After the last command COMPUTE waits 16 more cycles (FLUSH), then every row is free.', ['p4', 'flush', 0]],
    ['Job 2 computes from slot 1', 'c_slot now points to slot 1; one address bit of the weight feeder is the only change.', ['p4', 'wtSlot1', 0]],
    ['Results of both jobs follow each other in the ring', 'Job 2 starts at absolute word 57, right behind job 1. The writer adds the job’s base to every word number.', ['p4', 'twoJobsOut', 0]]],
  blocks: [
    ['Pixel feeders (8)', 'Unchanged, byte for byte. They never wait, so everyone else has to work around them.', 'New: image_ram reports p0_read_busy, which bank feeders 0 to 3 are reading.', 'The input side uses that bit to lower in_ready in exactly those cycles.'],
    ['Weight feeder (1)', 'One changed line: the address gets 32·slot added.', 'It reads the slot of the computing job (c_slot).', 'The input side writes the slot of the loading job (l_slot).'],
    ['Input side', 'An image word is taken only if its row is released, the bank’s port 0 is free, and no old tail is blocked.', 'A row tail may now wait more than one cycle.', 'A kernel word waits while the output writer uses its bank.'],
    ['Output side', 'Reads absolute word numbers and keeps a queue of 2 jobs (end word, last-byte count).', 'done comes from here: one pulse after each job’s last word.', 'Counters are 16 bits and may wrap; only differences are compared.']],
  tests: [
    ['p4', 'The document’s example. Job 2 (40 × 40, K = 7) dominates. Its load hides partly behind job 1; job 3’s load hides completely behind job 2.', [['p4', 'iWaitsRow', 0, 'job 2 waits for row 0'], ['p4', 'take', 1, 'job 2 enters COMPUTE'], ['p4', 'outWrapRead', 0, 'the shared ring wraps while being read']]],
    ['bk', 'A 12 × 12 kernel (36 words) arrives while job 1 writes its results. Both want port 0 of the output RAM.', [['bk', 'kWaitsWriter', 0, 'the kernel word waits, the result goes first']]],
    ['bodd', 'Odd sizes: tails appear while feeders are reading, so a tail can be blocked too.', [['bodd', 'tailWaits', 0, 'the tail has to wait for its bank']]],
    ['bslow', 'A slow host and four tiny jobs. The output queue fills up and stops COMPUTE from taking the next job.', [['bslow', 'queueFull', 0, 'two jobs are still being sent'], ['bslow', 'take', 2, 'one left, the next is taken']]],
    ['p1', 'One job alone: no overlap, no gain over the base.', [['p1', 'sent', 0, 'the first word leaves in cycle 169, as in the base']]]],
  corners: [
    ['Image word waits for its row', 'Row R of the new job is allowed only when R is below the released row, or COMPUTE is idle. Otherwise the new job would overwrite pixels still in use.', ['p4', 'iWaitsRow', 0]],
    ['The row is free but the port is not', 'Feeders 0 to 3 read port 0 on a fixed rhythm. The realigner has no buffer, so it refuses the word for that cycle.', ['p4', 'iWaitsBank', 0]],
    ['A tail is blocked', 'In the base a tail always goes out in the next cycle. Here a feeder may be reading its bank. The tail waits, and no new word is taken meanwhile.', ['bodd', 'tailWaits', 0]],
    ['Kernel word against result word', 'Both use port 0 of the output RAM. Results cannot wait because the rescalers do not stop, so the kernel word does.', ['bk', 'kWaitsWriter', 0]],
    ['Rows released 16 cycles late', 'At a band start, older commands are still in the 8-stage feeder chain. Releasing at once would let a new pixel slip under an old read.', ['p4', 'bandStart', 1]],
    ['The last band keeps its rows until the end', 'Rows from the last r0 upwards are never released by a band start. They become free only when COMPUTE is idle again, after FLUSH.', ['p4', 'flush', 0]],
    ['A third job cannot overwrite the first kernel', 'Job 3 uses slot 0 again. It is accepted only after job 2 was taken, which needs COMPUTE idle, so nobody reads slot 0 any more.', ['p4', 'take', 1]],
    ['Two jobs in the output stage', 'Job 3 can start computing while job 2 is still being sent. A queue of two end marks tells the output side whose last word it is.', ['p4', 'twoJobsOut', 0]],
    ['The output queue is full', 'With two jobs still being sent, take is held back even though the next job is loaded and the array is idle.', ['bslow', 'queueFull', 0]],
    ['The ring wraps across jobs', 'Absolute word 256 goes back to address 0. The room check counts words of all jobs together: last word of the band − words sent ≤ 256.', ['p4', 'outWrap', 0]],
    ['The weight read may belong to another job', 'Job n+1 computes while job n is sent. The port 1 rule is unchanged: the weight read wins.', ['bslow', 'osYields', 0]]],
  ex: { link: '#pipeline', rows: [['p4', 'Memory → Input side', 74, 'job 2’s kernel goes to slot 1 while job 1 computes'], ['p4', 'Memory → Input side', 88, 'the first image word waits for row 0'], ['p4', 'Memory → Input side', 140, 'rows 0 to 7 are released'], ['p4', 'Memory → Input side', 141, 'the row is free, but a feeder holds the bank'], ['p4', 'Memory → Weight feeder', 567, 'first weight read from slot 1'], ['p4', 'Memory → Output side', 1161, 'port 1 is busy: the output side waits'], ['p4', 'Memory → Output side', 2391, 'the output side wraps in the ring']] }
};
// ------------------------------------------------------------------ BASE-OPTIMIZED
D.bopt = {
  hash: 'base-optimized', name: 'Base-optimized', branch: 'base-optimized', sc: ['p1', 'odd', 'k2', 'one', 'p3', 'wide', 'big', 'slowin', 'slowout', 'mid'],
  lead: 'Half the memory. Only 24 image rows are kept, in a ring, and they load while the array computes. A ninth feeder and a shadow register remove the 7-pixel refill.',
  map: [
    { m: 'Image RAM, 2 macros of 1 KB', each: 'bank 0 even rows, bank 1 odd rows; the kernel is in both', size: 256, a: [[0, 191, 'ring of 12 image rows', 'pix'], [192, 255, 'kernel (copy)', 'ker']], f: 'pixel (R, C) → slot S = R mod 24, bank S mod 2, address (S/2)·16 + C/4. Kernel word k → address 192 + k in both banks' },
    { m: 'Output RAM, 1 macro of 1 KB', each: 'row-aligned', size: 256, a: [[0, 127, 'rows 0 to 7 mod 16', 'out'], [128, 255, 'rows 8 to 15 mod 16', 'out']], f: 'output (r, c) → address (r mod 16)·16 + c/4, byte c mod 4' }],
  ports: [['Image RAM, port 0', '1. feeders 0 to 3 and bottom feeder  2. weight read  3. image or kernel write', 'writes wait; weight read moves elsewhere'], ['Image RAM, port 1', '1. feeders 4 to 7 and bottom feeder  2. weight read', 'weight read takes any free port'], ['Output RAM, port 0', 'result words only', 'one write per cycle is enough'], ['Output RAM, port 1', 'output side only', 'never waits']],
  life: [
    ['The kernel is written to both banks', 'The same word goes to address 192 + k in bank 0 and bank 1. Later a weight read can use whichever bank has a free port.', ['p1', 'kWord', 0]],
    ['The image starts streaming into the ring', 'The controller is already in COMPUTE, but a kernel row starts only when all the rows it reads are in: 9 rows for the first one.', ['p1', 'rowsWait', 0]],
    ['The first kernel row starts', 'It begins with 9 idle commands (5 for some K), then 7 fill shifts, then MACs. The idle commands give the previous tile’s sums time to leave.', ['p1', 'bandStart', 0]],
    ['Weights are fetched ahead of time', 'The order is always the same, so the weight feeder keeps 2 words ready in a small queue and refills it whenever a port is free.', ['p1', 'wtRead', 0]],
    ['Image writes squeeze in between reads', 'Feeders read port 0 in fixed cycles. The input side checks p0_busy and lowers in_ready when its bank is taken.', ['p1', 'iWaitsBank', 0]],
    ['The bottom feeder plays “row 8”', 'For the next kernel row every PE copies the pixel of the PE below. Row 7 has nothing below it, so a ninth feeder fetches 8 pixels of image row r0 + u + 8.', ['p1', 'btRead', 0]],
    ['Kernel rows 1 and up need no refill', 'One load command turns the shadow window into the working window. A kernel row costs K commands, rounded up to 4, instead of K + 7.', ['p1', 'shadowLoad', 0]],
    ['Tile rows are written as two aligned words', 'Word A when the row arrives, word B in the next cycle. One port is enough.', ['p1', 'tileRow', 0]],
    ['The output side packs rows back into a stream', 'It reads a word every cycle, joins the end of one row with the start of the next, and has a second register for the case that the host stops.', ['p1', 'mixedWord', 0]]],
  blocks: [
    ['Pixel feeders (8)', 'Same three stages as the base, but the address is a ring slot: (slot of r0 + u) + i, wrapped once at 24.', 'Feeder i reads on cycles i + 1 mod 4, because each kernel row’s first lane-0 pixel is in its second command.', 'They also pass two bits (bot, cap) down the chain for the bottom feeder.'],
    ['Bottom feeder (the 9th)', 'Reads the two words that hold columns c0 to c0+7 of row r0 + u + 8, and shows them to array row 7.', 'K ≥ 5: both words in one cycle, port 0 and port 1. K ≤ 4: one after the other on port 1.', 'It never collides: the feeders that read in the same cycle (3 and 7) are on the other bank.'],
    ['Weight feeder with prefetch', 'A 2-word queue (head and next). Fetches words 0, 1 … last, 0, 1 … in a circle.', 'Port choice: bank 0 port 1, bank 1 port 1, bank 0 port 0, bank 1 port 0.', 'A word lasts 4 MACs, so a refused read never starves the array.'],
    ['Output side with packer', 'hold keeps 0 to 3 bytes between rows. One read gives at most one output word.', 'A skid register catches the word already on its way when the host stops.', 'After the last row, a final flush sends what is left, padded with zeros.']],
  tests: [
    ['p1', 'A 16-row image never fills the ring. Good for seeing the start, the bottom feeder and the packer.', [['p1', 'rowsWait', 0, 'COMPUTE, but only 0 of 9 rows are in'], ['p1', 'wtPort0', 0, 'both port 1s are busy'], ['p1', 'mixedWord', 0, 'bytes of two rows in one word']]],
    ['big', 'K = 16 needs 23 rows per band: the ring of 24 is just large enough.', [['big', 'ringFull', 0, 'row 24 waits for slot 0'], ['big', 'ringReuse', 0, 'row 24 overwrites row 0'], ['big', 'btBoth', 0, 'bottom feeder on both ports']]],
    ['slowin', 'Now the image is the bottleneck. Kernel rows wait at their first command until the rows are in.', [['slowin', 'bandStart', 0, 'starts with 9 rows in, 21 still to come'], ['slowin', 'bandStart', 1, 'the second band had to wait for rows']]],
    ['slowout', 'The output buffer holds 16 rows. The third band waits until the first one has been read out.', [['slowout', 'skid', 0, 'the host stopped: the second register fills'], ['slowout', 'roomWait', 0, 'no free row slots for the next band']]],
    ['mid', 'K = 9 with a very slow host. The weight read is refused on some cycles: all four ports are taken.', [['mid', 'wtRefused', 0, 'no port left, try again next cycle']]],
    ['odd', 'Tails while computing: a tail can be blocked by a feeder read.', [['odd', 'tailWaits', 0, 'the tail waits for port 0']]]],
  corners: [
    ['The ring is full', 'Row R may be written only if row R − 24 is no longer read (R − free_row < 24). The host waits; the array does not.', ['big', 'ringFull', 0]],
    ['Why 24 slots', 'The worst kernel row, K = 16, uses 23 rows: r0 to r0 + 22. An even number keeps R mod 24 and R in the same bank, so even rows stay in bank 0.', ['big', 'ringReuse', 0]],
    ['Rows are not there yet', 'A kernel row checks rows_done at its first command. It needs rows up to r0 + u + 8, or r0 + u + 7 for the last kernel row, which has no shadow to prepare.', ['slowin', 'rowsWait', 0]],
    ['Both port 1s are busy', 'Feeders 4 to 7 and the bottom feeder can occupy port 1 of both banks. The weight read then takes port 0.', ['p1', 'wtPort0', 0]],
    ['No port at all', 'With K ≥ 5 the bottom feeder uses both ports of one bank while two pixel feeders use the other. The weight read is refused and simply repeats.', ['mid', 'wtRefused', 0]],
    ['K = 4 and below: the second bottom read moves', 'Kernel rows are then only 4 commands long, so feeder 3 is already one row ahead and wants the same bank on port 0. The second word is read one cycle later on port 1.', ['p1', 'btSecond', 0]],
    ['The last weight word is only partly used', 'K = 3 has 9 weights in 3 words. The queue drops word 2 after its first weight (pop on the tile’s last MAC), so the next tile starts with word 0.', ['p1', 'headFromSram', 0]],
    ['A one-word kernel', 'K = 2 fits in a single word. The fetch pointer stays at 0 and reads the same word again for every tile.', ['k2', 'wtRead', 1]],
    ['Columns above 63 stay inside the slot', 'The address uses only 4 column bits, so column 64 wraps to word 0 of the same row. In the base it spilled into the next row. Both are masked later.', ['wide', 'colOver64', 0]],
    ['The bottom feeder reads past the image', 'In the last band row r0 + u + 8 may not exist. It reads old ring contents, which only feed PEs outside the output.', ['p1', 'btOutside', 0]],
    ['An output word made of two rows', 'Rows are stored aligned but must be sent packed. With Wout a multiple of 4 this never happens.', ['p1', 'mixedWord', 0]],
    ['The host stops at full speed', 'A read is already in flight when out_ready drops. Its word goes to the skid register. Reads start only if fewer than 2 words are held or on their way.', ['slowout', 'skid', 0]],
    ['The final flush', 'If bytes are left in hold after the last row, one more word is sent without reading anything.', ['one', 'flushWord', 0]],
    ['A band waits for output row slots', 'Band r0 may start only if r0 ≤ rows_read + 8. The buffer holds exactly two bands.', ['slowout', 'roomWait', 0]]],
  ex: { link: '#base-optimized', rows: [['p1', 'Memory → Input side', 5, 'one kernel word goes to both banks'], ['p1', 'Memory → Input side', 57, 'port 0 is busy: the image word waits'], ['p1', 'Memory → Pixel feeders', 72, 'the bottom feeder reads row 8, word 0; word 1 follows at 73'], ['p1', 'Memory → Weight feeder', 76, 'both port 1s busy: the read takes port 0'], ['p1', 'Memory → Output writer', 80, 'word A; word B at 81'], ['p1', 'Memory → Output side', 124, 'first band complete, first read'], ['p1', 'Memory → Output side', 129, 'a word made of two rows'], ['p3', 'Memory → Pixel feeders', null, 'press Show me on “The bottom feeder uses both ports”'], ['p6', 'Memory → Input side', null, 'press Show me on “The ring is full” (it happens in the K = 16 job)']] }
};
// ------------------------------------------------------------------ WEIGHT-STATIONARY
D.ws = {
  hash: 'weight-stationary', name: 'Weight-stationary', branch: 'weight-stationary', sc: ['p1', 'odd', 'k2', 'one', 'p3', 'wide', 'big', 'slowout', 'mid', 'two'],
  lead: 'Weights stay in the PEs; pixels and partial sums move. Each feeder now serves two image rows at once, the weight feeder works only between chunks, and a new feeder brings partial sums back from SRAM.',
  map: [
    { m: 'Image RAM, 2 macros of 2 KB', each: 'as in the base, outputs registered', size: 512, a: [[0, 511, '32 image rows, 16 words each', 'pix']], f: 'pixel (R, C) → bank R mod 2, address (R/2)·16 + C/4' },
    { m: 'Output RAM, 2 macros of 1 KB', each: 'psums: stream A in bank 0, stream B in bank 1', size: 256, a: [[0, 127, 'output ring', 'out'], [128, 159, 'kernel', 'ker'], [160, 215, 'psums', 'ps'], [216, 255, 'unused', 'no']], f: 'weight (u, v) → bank u mod 2, address 128 + (u/2)·4 + v/4. Psum of column m → address 160 + m' }],
  ports: [['Image RAM, port 0', 'image writes while loading; feeders 0 to 3 while computing', 'each feeder owns 2 of 8 phases'], ['Image RAM, port 1', 'feeders 4 to 7', 'each feeder owns 2 of 8 phases'], ['Output RAM, port 0', 'kernel rows, then psums first and packed words second', 'packed word waits in its register'], ['Output RAM, port 1', '1. psum feeder  2. weight feeder  3. output side', 'the snake cannot stop, the others can']],
  life: [
    ['The kernel is realigned too', 'Each kernel row now starts on its own word, like an image row. The 8 weights of one chunk row are then exactly 2 words.', ['p3', 'kTail', 0]],
    ['Weights load while the image is still coming in', '16 words become 64 tokens, one per cycle. Each token carries a tag that says which PE of the snake should keep it.', ['p1', 'wtFirst', 0]],
    ['A segment is decided', 'A segment computes 2 output rows (4 in split mode) with one kernel chunk. The decision falls on a multiple of 8 cycles and needs the weights in place.', ['p1', 'decide', 0]],
    ['Feeder 0 starts its local clock', 'The start pulse resets tc to 0. Everything the feeder does is a function of tc. The pulse reaches the next feeder 8 cycles later, the time a psum needs to cross one row.', ['p1', 'fdStart', 0]],
    ['Two streams per feeder', 'Stream A is image row r + u0 + i, stream B the row below it. Each stream reads a word every 8 cycles at the feeder’s own phase. The word waits in nxt until lane 0 is due, then moves to cur.', ['p1', 'readA', 0]],
    ['Psums enter the snake', 'For chunk 0 they start at 0. One psum enters per cycle, alternating between the two output rows.', ['p1', 'segStart', 0]],
    ['With K > 8, psums are parked', 'After chunks 0 to 2 the sums are not finished. The writer stores them, one 24-bit psum per word.', ['p3', 'psWrite', 0]],
    ['The psum feeder brings them back', 'The next chunk starts from the stored value. Command, SRAM, snake input: again three stages.', ['p3', 'psRead', 0]],
    ['Final sums are rescaled and packed', 'Each stream has its own packer. A word leaves when byte 3 is filled or the row ends.', ['p1', 'packWrite', 0]]],
  blocks: [
    ['Pixel feeders (8), two streams each', 'Output order: A lane 0, B lane 0, A lane 1, B lane 1 … one pixel per cycle.', 'Storage: cur and nxt for both streams, 4 words per feeder.', 'Read phases: in each group of four, feeder i reads A at 2(i mod 4) + 2 and B one cycle later, mod 8. 16 reads per 8 cycles in total.'],
    ['Weight feeder', 'Loads one 8 × 8 chunk: 16 reads, 64 tokens, 2-word buffer. Weights outside the kernel are sent as 0.', 'The tokens fill shadow registers. A swap bit, one slot ahead of the new psums, makes them active.', 'K > 8: the next chunk loads while the current one computes.'],
    ['Psum feeder', 'Sends 0 for chunk 0, else the parked psum of the same row and column.', 'Highest priority on port 1 of the output RAM.', 'Stream A uses bank 0 and stream B bank 1, so reads alternate between banks.'],
    ['Output writer', 'Four packers, one per stream and exit. Psums go first; packed words take the free cycles.', 'One write channel per bank.', 'words_ready moves 8 cycles after a row pair ends, when everything is surely written.']],
  tests: [
    ['p1', 'K ≤ 4 turns on split mode: the snake is cut in two, and feeders 4 to 7 work on rows r + 2 and up at the same time as feeders 0 to 3.', [['p1', 'splitRepeat', 0, 'the 3 × 3 kernel is loaded a second time for the lower half'], ['p1', 'readA', 0, 'feeders 0 and 4 read in the same cycle'], ['p1', 'decide', 1, 'the next segment is decided before this one ends']]],
    ['p3', 'K = 13 needs four chunks per row pair. Follow a psum: parked by chunk 0, read by chunk 1.', [['p3', 'chunkLoad', 0, 'chunk 1 loads during chunk 0'], ['p3', 'psWrite', 0, 'first parked psum'], ['p3', 'psRead', 0, 'the same psum comes back'], ['p3', 'packWrite', 0, 'only chunk 3 gives output pixels']]],
    ['big', 'K = 16, N = 64: every PE holds a real weight and psum traffic is heaviest.', [['big', 'wtYields', 0, 'the weight read gives way to a psum read'], ['big', 'outWrap', 0, 'the output ring wraps']]],
    ['k2', 'K = 2 is the only kernel where one word ends two rows.', [['k2', 'k2', 0, 'both kernel rows are written in one cycle']]],
    ['mid', 'K = 9 and a very slow host: all three readers of port 1 want it.', [['mid', 'osYields', 0, 'the output side is last in line']]],
    ['two', 'Two jobs in a row show what feeders do after the last segment.', [['two', 'coastLost', 0, 'an old feeder read meets the new image']]]],
  corners: [
    ['Split mode waits 40 quiet cycles', 'In split mode the swap bit enters the lower half directly at position 32, while tokens walk there from position 0. The decision waits until the last token is sure to arrive first.', ['p1', 'wlWait', 0]],
    ['Weights outside the kernel', 'The array always holds 8 × 8 weights. The feeder reads the word anyway and sends 0 for every weight with u ≥ K or v ≥ K.', ['p1', 'wtZero', 0]],
    ['Pixels outside the image become 0', 'A row needs Wout + 7 pixels, and the last columns may not exist. The base could let an unknown value through, because it was masked at the output. Here psums travel through every PE, so an X times 0 would still be X. The feeder forces 0.', ['odd', 'colPartial', 0]],
    ['An odd number of output rows', 'With Wout odd, the last segment has no row for stream B. Its slots stay empty, but the pixels still run.', ['odd', 'rowOutside', 0]],
    ['Empty slots at the end of a segment', 'The last psums still have to meet their last pixels, so at least 14 slots per segment carry no psum.', ['p1', 'emptySlot', 0]],
    ['K > 8 segments last at least 88 cycles', 'Loading the next chunk takes about 66 cycles, and a psum must be back in SRAM before it is read again. Small images pay for this: with N = K = 16 only 1 of 88 slots is used.', ['one', 'segStart', 0]],
    ['Psum read against weight read', 'Both use port 1. The psum read wins; the weight feeder has 2 buffered words and waits for a free cycle of its bank.', ['p3', 'wtYields', 0]],
    ['Two rows share one output word', 'A row can start or end inside a word. Each packer writes only its own bytes, with a byte mask, so the word is completed by two separate writes.', ['p1', 'partialWord', 0]],
    ['A packed word has to wait', 'Two packers can want the same bank in one cycle. The lower stream goes first; the other keeps its word in the pending register.', ['k2', 'packWaits', 0]],
    ['One word ends two kernel rows', 'K = 2: the whole kernel is one word. It skips the realigner: row 0 goes to bank 0 and row 1 to bank 1 in the same cycle.', ['k2', 'k2', 0]],
    ['Feeders coast after the last segment', 'Nothing stops a feeder: tc counts on to 248 and it keeps reading. If the next job is already loading, both want port 0. The write wins and the read is lost, which is safe, because nobody uses that pixel.', ['two', 'coastLost', 0]],
    ['No room for a row pair', 'Only final segments check for room. The check counts pixels: end of the rows ≤ pixels sent + 1024.', ['slowout', 'roomWait', 0]]],
  ex: { link: '#weight-stationary', rows: [['p1', 'Memory → weight feeder unit', 10, 'first kernel read; 64 tokens follow'], ['p1', 'Block diagram', 123, 'first segment decided'], ['p1', 'Memory → Pixel feeders', 127, 'feeders 0 and 4 read stream A'], ['p1', 'Snake array', 150, '14 psums on the two half snakes'], ['p1', 'Memory → Output writer', 181, 'first packed word'], ['p3', 'Memory → Output writer', 391, 'first psum parked at address 160'], ['p3', 'Memory → psum feeder unit', 413, 'the same psum is read back'], ['p3', 'Memory → weight feeder unit', 415, 'the weight read waits for the psum read']] }
};
// ------------------------------------------------------------------ WS-OPTIMIZED
D.wsopt = {
  hash: 'ws-optimized', name: 'Weight-stationary optimized', branch: 'ws-optimized', sc: ['p1', 'odd', 'k2', 'one', 'p3', 'wide', 'big', 'slowin', 'slowout', 'mid'],
  lead: 'Within a segment, each image row is read once and handed down from feeder to feeder. That frees a whole port, which lets the image load during compute into a 28-row ring.',
  map: [
    { m: 'Image RAM, 2 macros of 1 KB', each: 'bank 0 even rows, bank 1 odd rows', size: 256, a: [[0, 223, 'ring of 14 image rows', 'pix'], [224, 255, 'kernel', 'ker']], f: 'pixel (R, C) → slot S = R mod 28, bank S mod 2, address (S/2)·16 + C/4. Weight (u, v) → bank u mod 2, address 224 + (u/2)·4 + v/4' },
    { m: 'Output RAM, K ≤ 8 (1 macro)', each: 'the ring takes everything', size: 256, a: [[0, 255, 'output ring, 256 words', 'out']], f: 'output word w → address w mod 256' },
    { m: 'Output RAM, K > 8 (the same macro)', each: 'half ring, half psums', size: 256, a: [[0, 127, 'output ring', 'out'], [128, 191, 'psums A', 'ps'], [192, 255, 'psums B', 'ps']], f: 'output word w → address w mod 128. Psum → address 128 + 64·stream + m' }],
  ports: [['Image RAM, port 0', '1. row tail  2. weight read  3. new image word', 'each side sees the other and steps back'], ['Image RAM, port 1', 'every pixel feeder', 'a fixed timetable, nobody waits'], ['Output RAM, port 0', 'psums first, then the oldest packed word', 'packed word waits in its register'], ['Output RAM, port 1', 'psum feeder first, output side second', 'output side waits']],
  life: [
    ['Kernel and image share the image RAM', 'The kernel is row-aligned at address 224. The image starts streaming right after it, while the weight feeder reads the kernel through the same port.', ['p1', 'iWaitsKernel', 0]],
    ['A segment needs its image rows', 'Nine rows for a normal segment, seven in split mode. Here they arrive long before the weights are ready; for a large image it is the other way round.', ['p3', 'rowsWait', 0]],
    ['Feeder 0 reads two rows at once', 'It is the head of the chain, so it reads stream A and stream B in the same cycle. The rows are neighbours, so they are in different banks.', ['p1', 'readHeadA', 0]],
    ['Feeder 1 takes its stream A from feeder 0', 'Stream B of row i is stream A of row i + 1, exactly 8 cycles earlier. The word is copied from register to register, with no SRAM read.', ['p1', 'reuse', 0]],
    ['In split mode feeder 4 starts a second chain', 'It serves the lower half of the snake and cannot use feeder 3’s words, so it reads stream A itself.', ['p1', 'head4', 0]],
    ['The ring fills up', 'Row 28 needs the slot of row 0. It waits until the controller says that no running segment can still read row 0.', ['p3', 'ringFull', 0]],
    ['Psums use the upper half of the output RAM', 'Parked after chunks 0 to 2, read back by the next chunk.', ['p3', 'psWrite', 0]],
    ['One write port, up to four packers', 'The word that has waited longest goes first.', ['p1', 'oldestFirst', 1]],
    ['A word per cycle to the host', 'The skid register from base-optimized is used here too.', ['p1', 'osRead', 0]]],
  blocks: [
    ['Pixel feeders (8), chained', 'Feeder i reads only stream B, when tc mod 8 = i. Stream A comes from the feeder above.', '9 reads per 8 cycles (10 in split mode) instead of 16, all on port 1.', 'tc still starts 8 cycles later in each feeder, so a word is ready exactly when the next feeder needs it.'],
    ['Weight feeder', 'Reads port 0 of the image RAM, so a word takes 2 cycles to arrive. Tokens carry no tag.', 'They leave in snake order, and each PE keeps the first one it sees while its full bit is 0.', 'It skips a cycle when a row tail goes into its bank.'],
    ['Psum feeder', 'Same job, one macro: address 128 + 64·stream + m.', 'Valid and final bits are gone; the writer counts slots from the swap bit instead.', 'While psums are read, the output side has no port at all.'],
    ['Input side', 'Takes a word only if the ring has room and the weight feeder is not reading the same bank.', 'A row tail cannot wait, so the weight feeder steps aside for it.', 'rows_done tells the controller what is safely stored; free_row comes back.']],
  tests: [
    ['p1', 'Split mode. Watch feeder 4 read stream A and feeders 1 to 3 and 5 to 7 live from the chain.', [['p1', 'iWaitsKernel', 0, 'kernel read against image word'], ['p1', 'reuse', 0, 'feeder 1 takes the word of feeder 0'], ['p1', 'ageMatters', 0, 'the oldest word wins, not the lowest stream']]],
    ['p3', 'K = 13: four chunks, ring pressure and psum traffic in one job.', [['p3', 'decide', 0, 'decided with 9 of 32 rows in'], ['p3', 'ringFull', 0, 'row 28 waits for slot 0'], ['p3', 'ringReuse', 0, 'row 28 overwrites row 0'], ['p3', 'psRead', 0, 'a parked psum comes back']]],
    ['wide', 'N = 64, K = 3. The first output leaves while two thirds of the image have not arrived.', [['wide', 'sent', 0, 'first word out'], ['wide', 'ringFull', 0, 'from here the input waits for the array']]],
    ['slowin', 'A slow host sends one word every 4 cycles. Segments wait for rows.', [['slowin', 'decide', 0, 'the first 9 rows are in'], ['slowin', 'decide', 1, 'the next segment needs 2 more rows']]],
    ['mid', 'K = 9 and a very slow host: the 128-word ring and the psums share one macro.', [['mid', 'osYields', 0, 'psum read first'], ['mid', 'skid', 0, 'a word waits in the skid register']]],
    ['odd', 'Row tails during the weight load.', [['odd', 'wtYields', 0, 'the kernel read waits for the tail']]]],
  corners: [
    ['Image word against kernel read', 'Both want port 0 of the same bank. The kernel read goes first and in_ready drops for one cycle.', ['p1', 'iWaitsKernel', 0]],
    ['Row tail against kernel read', 'The tail is already inside the chip and has no place to wait, so this time the weight feeder steps back.', ['odd', 'wtYields', 0]],
    ['The ring is full', 'Row R is taken only if R − free_row < 28. free_row is the first output row of an older segment: 1, 2 or 3 decisions back, depending on the segment length L, because a segment’s feeders read until about L + 57 cycles after its decision.', ['p3', 'ringFull', 0]],
    ['The oldest word goes first', 'At a row end a stream can finish a full word and, 2 cycles later, a short one. With a fixed order the last stream’s first word could be overwritten before it is written.', ['p1', 'ageMatters', 0]],
    ['Feeder 4 changes its role', 'Head of a second chain for K ≤ 4, normal link for K ≥ 5. The same hardware, switched by split.', ['p1', 'head4', 0]],
    ['K = 8 or K = 9', 'One chunk or four. K = 9 pays four segments of at least 88 cycles for one extra weight row and column; most weights of chunks 1 to 3 are 0.', ['mid', 'wtZero', 0]],
    ['No spare chunk after the last segment', 'Weight-stationary loads a next chunk even when none follows. Here that would leave every full bit at 1, and the next job’s tokens would find no free PE. So the last load is skipped.', ['p3', 'chunkLoad', 38]],
    ['The output side loses the port to psums', 'With K > 8 psum reads take port 1 for long stretches. The output side waits; a half ring of 512 pixels is more than enough.', ['mid', 'osYields', 0]],
    ['Waiting for rows', 'rows_done counts only complete rows, so a row whose tail is still pending does not count yet.', ['slowin', 'rowsWait', 0]],
    ['Half a ring still has a limit', 'The room check uses 512 pixels for K > 8 and 1024 otherwise.', ['slowout', 'roomWait', 0]],
    ['Words partly outside the image', 'Masked to 0 as in weight-stationary. The masked word is also the one that is handed down.', ['odd', 'colPartial', 0]],
    ['The host stops', 'The word in flight goes to the skid register and nothing is lost.', ['slowout', 'skid', 0]]],
  ex: { link: '#ws-optimized', rows: [['p1', 'Memory → Input side', 10, 'the weight feeder reads the bank: the image word waits'], ['p1', 'Memory → Pixel feeders', 125, 'feeder 0 reads stream B and, as chain head, stream A'], ['p1', 'Memory → Pixel feeders', 142, 'feeder 1 takes row 1, word 0 from feeder 0'], ['p1', 'Memory → Output writer', 204, 'step to 207: words 3, 10, 6, 13 go out, oldest first'], ['p1', 'Memory → Output side', 215, 'a word leaves every cycle'], ['p3', 'Memory → Output writer', 215, 'first psum parked at address 128'], ['p3', 'Memory → Weight + psum feeders', 237, 'it is read back'], ['p3', 'Memory → Input side', 290, 'the ring is full'], ['p6', 'Memory → Input side', 530, 'the ring is full for the first time']] }
};
root.FEED = { SC, EV, D, order: ['base', 'pipe', 'bopt', 'ws', 'wsopt'] };
if (typeof module !== 'undefined') module.exports = root.FEED;
})(typeof window !== 'undefined' ? window : globalThis);
