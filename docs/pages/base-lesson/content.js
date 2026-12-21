// Lesson text for the three output-stationary designs. HTML strings; numbers were
// checked against the cycle model (models.js) and the Verilog of each branch.
window.CONTENT = (() => {
const DES = {
base: { name: 'Base', branch: 'main', tip: 'fe72c4c', sub: 'Load everything, then compute, then send.',
  diff: null },
pipe: { name: 'Pipeline', branch: 'pipeline', tip: '4620aa6', sub: 'The same blocks, but up to three jobs are in flight at once.',
  diff: [
   ['Three stages instead of one job at a time', 'LOAD takes job n + 1 while COMPUTE works on job n and OUTPUT still sends job n − 1. In the base, a new job is accepted only after the previous one is completely sent.'],
   ['Two kernel slots', 'The kernel area has slot 0 at addresses 128 to 159 and slot 1 at 160 to 191. Jobs alternate slots, so the next kernel can be written while the current one is still being read.'],
   ['The image RAM is reused row by row', 'The next image overwrites rows that the current job no longer needs. A row may be written only below the released row, which follows the current band 16 cycles late.'],
   ['Writes must step aside for reads', 'In the base, writes and reads never happen at the same time. Here the input side checks every cycle whether feeders 0 to 3 are reading the bank, and if so it waits.'],
   ['One output ring for all jobs', 'Output words get absolute numbers that continue from job to job. A word sits at ring place (number mod 256), so job n + 1 can write while job n is still being sent.'],
   ['FLUSH and a job queue', 'After its last command, COMPUTE waits 16 cycles before it is idle. The output side keeps a queue of up to two jobs, and each job gets its own done pulse.'],
   ['Unchanged', 'Pixel feeders, image RAM layout, weight feeder (apart from the slot), the PE array and the rescalers are the same as in the base.']] },
bopt: { name: 'Base-optimized', branch: 'base-optimized', tip: '44724f4', sub: 'Half the memory and fewer cycles: the image streams in while the array computes.',
  diff: [
   ['The image streams in during compute', 'No LOAD_IMAGE phase: COMPUTE starts right after the kernel. A kernel row starts as soon as the image rows it reads have arrived.'],
   ['A ring of 24 image rows instead of 64', 'Row R goes to slot R mod 24. Two 1 KB macros instead of two 2 KB ones. Row R may be written only when row R − 24 is no longer read.'],
   ['The kernel lives in the image RAM, twice', 'Kernel word k is at address 192 + k in both banks, so a weight read can take any free port of either bank.'],
   ['A weight queue that reads ahead', 'The weight feeder keeps 2 kernel words ready and refills whenever a port is free. In the base it reads exactly when the weight is needed and always uses port 1 of the output RAM.'],
   ['Shadow registers and a bottom feeder', 'For kernel rows 1 and up, each PE copies its next pixel from the PE below ahead of time. So no 7-command refill is needed. Row 7 has nobody below it, so a 9th feeder supplies 8 pixels for it.'],
   ['Sums leave through the acc registers', 'There is no separate result chain. After the last MAC, drain tokens shift the sums up and emit marks when the top row holds a finished row.'],
   ['Output RAM: one 1 KB macro, row-aligned', 'Output row r goes to slot r mod 16. A tile row is then always 2 aligned words, so one write port is enough. The output side packs the rows back into a continuous stream, one word per cycle, with a skid register.']] }
};

// ---------------------------------------------------------------- words
const TERMS = [
['The job', [
 ['N', 'Image width and height in pixels, 16 to 64.'],
 ['K', 'Kernel width and height, 2 to 16.'],
 ['M, s', 'The output rule: out = round(sum × M / 2^s), clipped to 255. M is 1 to 255 and s is 0 to 31.'],
 ['Pixel', 'One number from 0 to 255: 1 byte.'],
 ['Kernel, weight', 'The kernel is a small K × K table of numbers. Each number is a weight, 1 byte. W[u][v] is the weight in kernel row u, column v.'],
 ['wi (weight index)', 'The weights counted in one line: wi = u × K + v. With K = 3, W[1][0] is weight 3.'],
 ['Wout', 'Output width: N − K + 1.'],
 ['R, C and r, c', 'Row and column of an image pixel (capital letters) and of an output pixel (small letters).'],
 ['q (linear index)', 'Output pixels counted in one line: q = r × Wout + c. This is the order in which they are sent.']]],
['Inside a memory', [
 ['Bit, byte', '8 bits make 1 byte. One pixel or one weight fills exactly 1 byte.'],
 ['Word', '4 bytes = 32 bits. A memory always reads a whole word, never a single byte.'],
 ['Lane', 'The place of a byte inside its word: lane 0, 1, 2 or 3.'],
 ['Address', 'The number of a word inside one macro.'],
 ['SRAM, RAM', 'A block of on-chip memory. Same thing in this project.'],
 ['Macro', 'A ready-made SRAM block from the chip library. You cannot change its size; you pick one and place it. Here: 1 KB (256 words) and 2 KB (512 words).'],
 ['Bank', 'One of the macros that together form one RAM.'],
 ['Row slot', '16 words reserved for one image row (or, in base-optimized, one output row), even if the row is shorter.'],
 ['Row-aligned', 'Every row starts at lane 0 of a new word. The opposite is packed: rows follow each other with no gaps.'],
 ['Ring (circular buffer)', 'An area with a fixed number of places that is used again from the beginning when its end is reached. Item n goes to place n mod (number of places). It works because an item is only overwritten after it is no longer needed.']]],
['Getting data in and out', [
 ['Port', 'A door of a macro. Each port serves one word per cycle. Every macro here has two: port 0 reads or writes, port 1 only reads. Both can work in the same cycle.'],
 ['Request', 'One block asking one port for one word in one cycle: enable, bank, address, and for a write also data and mask.'],
 ['Channel', 'In this project: a named bundle of wires that carries a write request, like channel A and channel B of the output writer. Read requests are bundles too (rd_en, rd_bank, rd_addr), but the code does not call them channels.'],
 ['Mask (wmask)', '4 bits, one per lane: which bytes of the word to really write. 1100 writes lanes 2 and 3 and leaves lanes 0 and 1 alone. Written with lane 3 first, as in Verilog.'],
 ['csb, web', 'Control pins of a macro. They are active low: csb = 0 means “use this port now”, web = 0 means “write”.'],
 ['din, dout', 'The 32 data wires into and out of a macro.'],
 ['Read latency', 'Ask in one cycle, get the word in the next. The word is on dout for that one cycle only.'],
 ['X', 'Unknown value in a simulation. Memory that was never written holds X.'],
 ['Priority', 'Who goes first when two blocks want the same port.']]],
['Feeders', [
 ['Feeder', 'A small block that turns “I need this pixel now” into a memory read and hands over the right byte at the right cycle.'],
 ['Pixel feeder', 'There are 8, f0 to f7. Feeder i serves row i of the array.'],
 ['Weight feeder', 'There is one. It sends one token per cycle to the top of the array.'],
 ['word_q', 'A 32-bit register in each feeder. It keeps the last word so that its 4 bytes can leave one by one.'],
 ['S0, S1, S2', 'The three stages of a feeder. S0: ask. S1: the SRAM answers. S2: the byte leaves.'],
 ['Command', 'What the controller sends each cycle: row, column, weight index, and whether to shift or multiply.'],
 ['Token', 'What the weight feeder sends into the array: a weight together with its control bits. It moves down one row per cycle.']]],
['The array and the way out', [
 ['PE', 'Processing element: one small multiply-and-add unit. The array has 8 × 8 = 64.'],
 ['x', 'The pixel register of a PE. It moves one PE to the left on a shift.'],
 ['acc', 'The running sum of a PE (24 bits). It belongs to one output pixel: output-stationary.'],
 ['MAC', 'Multiply and accumulate: acc = acc + x × w.'],
 ['first, last', 'Token bits. first: start the sum from 0. last: this MAC finishes the sum.'],
 ['Result chain (res)', 'Base and pipeline: a second register per PE. A finished sum is copied into it and moves up one row per cycle to the top edge.'],
 ['Tile', '8 × 8 output pixels, computed together, one per PE. Its top left corner is (r0, c0).'],
 ['Band', 'All tiles side by side: 8 output rows.'],
 ['Fill', 'The first 7 pixels of a stream. They only move into place; nothing is multiplied yet.'],
 ['Padding', 'Commands that do nothing. They stretch a kernel row to a multiple of 4 commands.'],
 ['P (period)', 'Commands per kernel row: K + 7 rounded up to a multiple of 4.'],
 ['Skew', 'Each array row works one cycle later than the row above, so each feeder does too.'],
 ['Rescaler', 'One per array column. Two stages: product = sum × M, then pixel = rounded and clipped product. It takes 2 cycles.'],
 ['Output writer', 'Puts each finished row of 8 pixels into the output RAM.'],
 ['Output side', 'Reads finished words from the output RAM and offers them to the host.'],
 ['Host', 'Whoever uses the chip. It sends the kernel and image and receives the output.']]],
['Pipeline only', [
 ['LOAD, COMPUTE, OUTPUT', 'The three stages. Each can hold a different job.'],
 ['Kernel slot', '0 or 1: which half of the kernel area a job uses. Jobs alternate.'],
 ['Released row', 'img_rel_row: rows below it are not needed by the computing job any more, so the next image may overwrite them.'],
 ['FLUSH', '16 cycles after the last command, so the last reads leave the feeders before COMPUTE is idle.'],
 ['take', 'The moment a loaded job moves from LOAD to COMPUTE.'],
 ['Absolute word number', 'Output words numbered across all jobs: job 2 continues where job 1 ended. Ring place = number mod 256.']]],
['Base-optimized only', [
 ['Ring slot', 'Image row R lives in slot R mod 24. Output row r lives in slot r mod 16.'],
 ['free_row, rows_done', 'free_row: rows below it are no longer read, so their slots may be reused. rows_done: rows that have fully arrived.'],
 ['Shadow (s)', 'A second pixel register per PE that holds the first pixel of the next kernel row.'],
 ['cap, load', 'Token bits. cap: copy the pixel of the PE below into the shadow. load: start the next kernel row from the shadow.'],
 ['Bottom feeder', 'A 9th feeder that shows array row 7 the pixels of image row r0 + u + 8.'],
 ['drain, emit', 'drain: take the sum of the PE below (sums move up). emit: the top row holds a finished output row now.'],
 ['Prefetch queue', 'head and next: two kernel words the weight feeder keeps ready.'],
 ['pop', 'The head word has given its last weight and is dropped.'],
 ['Packer, hold', 'The output side joins the end of one output row with the start of the next, keeping up to 3 bytes in hold.'],
 ['Skid register', 'A second output register. It catches a word that arrives while the host is not ready.']]]];

// ---------------------------------------------------------------- questions
const QA = [
['Groundwork', [
 ['Why does a feeder ask only every 4th cycle?', `<p>The array takes one new pixel per row in every cycle, and those pixels are neighbours in the same image row: C0, C1, C2, C3, C4, and so on. Four neighbours share one word (lanes 0 to 3). So one read gives the feeder the pixels for 4 cycles. It reads when it needs a lane-0 pixel (C0, C4, C8, …) and keeps the word in word_q for the next 3 cycles.</p><p>Asking in every cycle would waste the port and read the same word 4 times. Asking every 4th cycle leaves the port free in the other 3 cycles, and the next answer shows how the 8 feeders use those free cycles.</p>`],
 ['“If two blocks want the same door of the same bank in the same cycle”: blocks or requests?', `<p>Both, in a way: a <b>block</b> is any unit that makes <b>requests</b>. Each request is one read or one write of one word. In the base these blocks use the RAMs:</p><ul><li>Image RAM: the input side (writes) and the 8 pixel feeders (reads).</li><li>Output RAM: the input side (kernel writes), the output writer (result writes), the weight feeder (kernel reads) and the output side (result reads).</li></ul><p>A port can serve one request per cycle. So the question is always: can two requests reach the same port of the same bank in the same cycle? The design answers it in two ways. Sometimes the timing makes it impossible (pixel feeders). Sometimes a fixed priority decides and the loser waits (weight feeder before output side).</p>`],
 ['Channels only for writing? What about reading?', `<p>Reads also travel as bundles of wires: each pixel feeder sends <code>rd_en</code>, <code>rd_bank</code> and <code>rd_addr</code>, and the weight feeder and the output side have their own. The code simply does not call them channels. It uses “channel A / B” only for the two write bundles that the input side and the output writer send to port 0.</p><p>A read bundle needs no data and no mask going in. Its answer comes back on the port's <code>dout</code> wires one cycle later.</p>`],
 ['Can both ports of one macro work in the same cycle?', `<p>Yes. The two ports are independent. In the same cycle you can read on port 0 and on port 1, or write on port 0 and read on port 1, even at different addresses of the same macro.</p><ul><li>Base, cycle 80 of N = 16, K = 3: feeder 0 reads bank 0 port 0 (address 1) and feeder 4 reads bank 0 port 1 (address 32).</li><li>Base, cycle 119: the output writer writes bank 0 port 0 (address 4) while the weight feeder reads bank 0 port 1 (address 128).</li></ul><p>One case is unsafe: reading and writing the <b>same address</b> in the same cycle. The value read is then not defined. The design never does this.</p>`],
 ['“Feeders 0 to 3 have port 0 and feeders 4 to 7 have port 1”: port or bank?', `<p>Port. The port of a feeder is fixed by its number: feeders 0 to 3 always use port 0, feeders 4 to 7 always use port 1. The bank is not fixed. It follows the row being read: an even row is in bank 0, an odd row in bank 1. So feeder 2 reads bank 0 for row 2 and bank 1 for row 3, but always through port 0.</p>`],
 ['The table “Every row works one cycle later…”', `<p>The table is now drawn with real cycles and real columns (Groundwork tab, last card). Read one row at a time:</p><ul><li>Feeder 0 gets its first command in cycle 76 and reads C0 to C3, then C4 to C7 in cycle 80, then C8 to C11 in 84.</li><li>Feeder 1 gets the same commands one cycle later, so it reads in 77, 81, 85.</li><li>Feeder 2 reads in 78, 82, 86, and feeder 3 in 79, 83, 87.</li><li>Feeder 4 is four cycles behind feeder 0, so it reads in 80, 84, 88: the same cycles as feeder 0.</li></ul><p>Now read one column, one cycle: only two feeders read, i and i + 4. One uses port 0, the other port 1, so they never meet at the same door.</p>`],
 ['“The answer comes one cycle later”: why lanes 0 to 3 when the word came out on cycle 2?', `<p>The word comes out of the SRAM in cycle 1 (S1). At the end of cycle 1 the feeder copies it into word_q. From cycle 2 the word is in word_q and stays there.</p><p>word_q holds all 4 pixels, but the array takes one pixel per cycle. So the feeder sends lane 0 in cycle 2, lane 1 in cycle 3, lane 2 in cycle 4 and lane 3 in cycle 5. Meanwhile it asked for word 1 in cycle 4, which arrives in word_q at the end of cycle 5, just in time for its lane 0 in cycle 6. The table now has a “word_q holds” row.</p>`]]],
['Words', [
 ['The ring (circular buffer)', `<p>The output area has 256 places (words 0 to 255). A big job has more output words than that: N = 64, K = 2 gives 993. Word w goes to place w mod 256: word 256 to place 0, word 300 to place 44.</p><p>Overwriting place 0 is safe because word 0 was sent to the host long before. The controller makes sure: a band starts only if its last word ≤ words already sent + 256. So the array never writes a place whose old word is still waiting. A picture of this is now in the RAM sizes tab.</p>`]]],
['RAM sizes', [
 ['Kernel, point 3: why addresses 128 to 159?', `<p>The output RAM is two macros of 256 addresses each (0 to 255). The output ring needs 256 words, which is 128 per macro, so it takes addresses 0 to 127 of both. The kernel comes right after it: 64 words, again shared by the two macros, is 32 addresses each, so 128 to 159.</p><p>In binary, 128 is 1000 0000. Every output address has a 0 in that top bit and every kernel address has a 1, so the two areas can never overlap. Addresses 160 to 255 are not used in the base.</p>`],
 ['The output area', `<p>The tab now explains this with the job N = 64, K = 2 as an example, step by step: the whole output would need almost 4 KB, only two bands are ever waiting at once, two bands are at most 1008 pixels, and the next power of two is 1024 pixels = 256 words. With a drawing of the ring.</p>`]]],
['Where bytes go', [
 ['How are weights stored, why on 2 banks, and why “128 + 20 / 2” when the rule says “128 + wi / 8”?', `<p>Weights arrive in order wi = 0, 1, 2, … packed 4 to a word: kernel word k holds weights 4k to 4k + 3. They are stored exactly as they arrive. Words alternate between banks (even words in bank 0, odd words in bank 1), the same rule as for output words. So word k is in bank k mod 2 at address 128 + k / 2.</p><p>In your example, 20 was the <b>word</b> number k, not wi. Both forms say the same thing: k = wi / 4, so k / 2 = wi / 8. For W[6][12] with K = 13: wi = 90, k = 22, bank 0, address 128 + 11 = 139, lane 2. The page now shows both steps.</p><p>Why 2 banks? The kernel has to live in the output RAM, which is two macros because of the output ring. Spreading the kernel the same way keeps it to 32 addresses per macro. Speed is not the reason: the weight feeder needs at most one word every 4 cycles. (This last point is my reasoning; the design document does not say why.)</p>`],
 ['How were the three rules obtained?', `<p>All three come from the same two questions: in which word, and in which lane? The steps are now on the page, under “The three rules, derived”.</p>`]]],
['Job simulation', [
 ['Does the weight feeder read the whole kernel once per tile?', `<p>Yes. Every tile needs every weight again, because each PE holds a new output pixel. The controller restarts the weight index at 0 for each tile. So in the base all ⌈K²/4⌉ kernel words are read again per tile: N = 16, K = 3 has 4 tiles × 3 words = 12 reads. Pipeline does the same. Base-optimized also reads the whole kernel per tile, but ahead of time.</p>`],
 ['Why must kernel rows be a multiple of 4 commands? How could reads collide?', `<p>A feeder reads when its pixel is lane 0: commands 0, 4, 8, … of its kernel row, plus its own delay i. If a kernel row were K + 7 commands long, the next kernel row would start on another beat, and feeder 0's new reads could land in the same cycle as an older feeder's reads.</p><p>Example, K = 4 without padding (11 commands): in cycle 11 feeder 3 still reads kernel row 0, image row 3, while feeder 0 starts kernel row 1, image row 1. Both rows are odd, so both requests go to bank 1, and both feeders use port 0. One port, two requests: one feeder would get the wrong word, because the image RAM has no arbiter.</p><p>Padding to 12 moves feeder 0's read to cycle 12, where only feeders 0 and 4 read. In general: without padding, every even K collides; for odd K the feeders that meet always read different banks. The design pads every K, so one rule covers all of them. Bands also start only on a cycle that is a multiple of 4, for the same reason.</p>`],
 ['Where does R = r0 + u + i come from?', `<p>PE(i, j) computes output pixel (r0 + i, c0 + j). By the definition of convolution, that pixel needs image pixels (r0 + i + u, c0 + j + v) for all u and v.</p><p>The array works through the kernel one row u at a time. During kernel row u, every PE of array row i needs image row r0 + i + u. All 8 PEs of a row get their pixels from the same feeder (pixels move left through the row). So feeder i must stream image row r0 + u + i.</p>`],
 ['Output words written half, completed later', `<p>A tile row is 8 pixels with consecutive q = r × Wout + c. A word holds 4 consecutive q. If the first q is not a multiple of 4, the 8 pixels start in the middle of a word and end in the middle of another. Those two words are shared with pixels from another tile. The mask makes each tile write only its own lanes.</p><p>Example with N = 16, K = 3 (Wout = 14): output row 1 starts at q = 14, lane 2 of word 3. Tile 1 writes lanes 2 and 3 of word 3 in cycle 117. Lanes 0 and 1 of word 3 are q = 12 and 13: output row 0, columns 12 and 13, which belong to tile 2. Tile 2 writes them in cycle 151. Only then is word 3 complete.</p><p>The output side never sees half words, because it only reads words below words_ready, which jumps only when a whole band is written. If Wout is a multiple of 4, rows start at lane 0 and no word is shared. Base-optimized avoids sharing completely: each output row has its own slot.</p>`],
 ['Why does the output side send only a word every 2 cycles?', `<p>It allows one read in flight. Cycle t: ask for word n. Cycle t + 1: the SRAM answers, and at the end of t + 1 the word lands in out_data. Only now does it know that out_data will be free again, so the next read starts in t + 2. That gives one word per 2 cycles. This simple design was chosen because it is fast enough while the array computes: a tile of 64 pixels (16 words) takes K × P cycles, 36 or more, while sending its 16 words takes 32.</p><p>Base-optimized sends one word per cycle. It starts a read even when out_data is still full, and catches the extra word in a skid register.</p>`],
 ['“Two readers want the same port”: when does this happen?', `<p>Only on port 1 of the output RAM in the base and pipeline. Two blocks read there: the weight feeder (kernel words, bank k mod 2) and the output side (result words, bank w mod 2). They meet when both are active and want the same bank in the same cycle. That means the output side is sending band b while the array computes band b + 1, and a weight read (one per 4 MACs) hits the same bank.</p><p>The weight always wins, because 64 PEs depend on it and nothing in the array can wait. The output side tries again one cycle later. In N = 16, K = 3 this happens once (cycle 191). Bigger jobs have more: use “Find” in the simulation to jump to every case. Base-optimized has no such conflict, because the weights come from the image RAM.</p>`]]]];

return { DES, TERMS, QA };
})();
