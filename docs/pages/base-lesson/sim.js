// Job simulation: host, RAMs, feeders, PE array, rescalers, writer, output side.
// Everything shown is read from the cycle model in models.js (FeederModels).
window.SIM = (() => {
const $ = id => document.getElementById(id), rng = n => [...Array(n).keys()], FM = FeederModels, dec = FM.dec;
const bin = (v, n) => (v >>> 0).toString(2).padStart(n, '0');
const fmt = v => v >= 1e6 ? (v / 1e6).toFixed(1) + 'M' : v >= 1e5 ? Math.round(v / 1e3) + 'k' : String(v);
const IMG = 1, KER = 2, OUT = 3;

// ---------------------------------------------------------------- configuration
// mode: 'num' = random numbers, 'sym' = symbols (every value is 1, so a sum counts its terms)
const CF = { des: 'base', jobs: [{ N: 16, K: 3, M: 1, s: 0 }, { N: 16, K: 5, M: 1, s: 0 }], rng: 3, seed: 7, mode: 'num', lab: 'val' };
const SV = () => CF.mode === 'num' && CF.lab === 'val';
const hash = (s, a, b, c) => { let h = Math.imul(s ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(a + 1, 0xc2b2ae35) ^ Math.imul(b + 7, 0x27d4eb2f) ^ Math.imul(c + 13, 0x165667b1); h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12; h = Math.imul(h, 0x297a2d39); h ^= h >>> 15; return (h >>> 0) / 4294967296; };
const pv = (j, R, C) => CF.mode === 'sym' ? 1 : Math.floor(hash(CF.seed, j * 2, R, C) * (CF.rng + 1));
const wv = (j, u, v) => CF.mode === 'sym' ? 1 : Math.floor(hash(CF.seed, j * 2 + 1, u, v) * (CF.rng + 1));
const val = c => { const d = dec(c); return !d ? 0 : d.kind === IMG ? pv(d.job, d.a, d.b) : d.kind === KER ? wv(d.job, d.a, d.b) : 0; };

let R, J, T, t = 0, cur = null, tm = 0, sel = [3, 4], STEPS = [], OUTV, BASEW, X = {}, des = 'base';
const isB = () => des === 'base', isP = () => des === 'pipe', isO = () => des === 'bopt';

function jobs() { return isP() ? CF.jobs.slice(0, 2) : CF.jobs.slice(0, 1); }
function build() {
  des = CF.des; halt();
  R = FM.run(des, { jobs: jobs(), val }); J = R.M.J; T = R.T - 1;
  BASEW = []; let b = 0; for (const j of J) { BASEW.push(b); b += j.tot; }
  // one pass: what the rescalers really hand to the writer, and a few first moments
  OUTV = J.map(j => ({ v: new Float64Array(j.wout * j.wout).fill(NaN), at: new Int32Array(j.wout * j.wout).fill(1e9), gold: gold(j) }));
  X = { mac0: -1, top0: -1, c0: -1, c1: -1 };
  const S = structuredClone(R.M.S0);
  for (let c = 0; c < R.T; c++) {
    const W = R.M.comb(S);
    if (X.mac0 < 0 && S.tok[0] && S.tok[0].mac) X.mac0 = c;
    if (X.top0 < 0 && (isO() ? S.trv : S.A.rv[0])) X.top0 = c;
    if (X.c0 < 0 && W.issue) X.c0 = c;
    if (W.rv && W.row.inside) { const jb = isP() ? S.tile.job : S.cj, o = OUTV[jb], w = J[jb].wout; X.c1 = c; for (let k = 0; k < 8; k++) if (W.row.c0 + k < w) { o.v[W.row.r * w + W.row.c0 + k] = S.A.pix[k]; o.at[W.row.r * w + W.row.c0 + k] = c; } }
    R.M.clock(S, W);
  }
  STEPS = makeSteps(); cur = null; t = Math.min(t, T);
  drawStatic(); go(STEPS.length ? Math.min(STEPS[0][0], T) : 0);
}
function gold(j) {
  const w = j.wout, g = new Float64Array(w * w), sc = p => Math.min(255, j.s ? Math.floor((p * j.M + 2 ** (j.s - 1)) / 2 ** j.s) : p * j.M);
  for (let r = 0; r < w; r++) for (let c = 0; c < w; c++) { let s = 0; for (let u = 0; u < j.K; u++) for (let v = 0; v < j.K; v++) s += pv(j.i, r + u, c + v) * wv(j.i, u, v); g[r * w + c] = sc(s); }
  return g;
}

// ---------------------------------------------------------------- steps
const ev1 = (e, n = 0) => R.evs[e] && R.evs[e].at[n] !== undefined ? R.evs[e].at[n] : -1;
function makeSteps() {
  const j0 = J[0];
  if (isB() && J.length === 1 && j0.N === 16 && j0.K === 3) return LESSON.steps.map(s => [s[0], s[1], () => s[2]]);
  const L = [], add = (c, title, fn) => { if (c >= 0) L.push([c, title, fn]); };
  const D = STEPDEF[des] || [];
  for (const [e, n, title, fn] of D) add(e === 'mac0' ? X.mac0 : e === 'top0' ? X.top0 : e === 'end' ? T : ev1(e, n), title, fn);
  L.sort((a, b) => a[0] - b[0]);
  return L.filter((s, i) => i === 0 || s[0] !== L[i - 1][0] || s[1] !== L[i - 1][1]);
}
const P = j => (j.K + 7 + 3) & ~3;
const R2 = (j, R) => R & 1;
// Each: [event, occurrence, title, (ctx) => text]. ctx = { S, W, j (job of the step), t }
const COMMON = [
 ['accept', 0, 'The job is accepted', c => `The host offers a job and the controller says ready, so it is accepted. N = ${c.j.N}, K = ${c.j.K}, M = ${c.j.M}, s = ${c.j.s}. Wout = ${c.j.wout}, so the output has ${c.j.wout * c.j.wout} pixels in ${Math.ceil(c.j.wout / 8) ** 2} tile${c.j.wout > 8 ? 's' : ''}. First comes the kernel: ${c.j.kw} word${c.j.kw > 1 ? 's' : ''} of 4 weights.`],
 ['iWord', 0, 'The first image word is written', c => isO() ? `Pixels R0 C0 to C3 go to the image RAM, bank 0, address 0: slot 0 of the 24-row ring. In this design the array starts computing while the rest of the image is still arriving.` : `Pixels R0 C0 to C3 go through channel A to the image RAM, bank 0, address 0. Row R uses bank R mod 2 and the 16-word slot that starts at (R / 2) × 16.`],
 ['iRowEnds', 0, 'The end of image row 0', c => c.j.N % 4 ? `Row 0 has ${c.j.N} pixels, which is not a multiple of 4. So the word from the host that holds the end of row 0 also holds the first ${4 - c.j.N % 4} pixel${4 - c.j.N % 4 > 1 ? 's' : ''} of row 1. The input side writes only row 0's bytes now (mask ${bin((1 << (c.j.N % 4)) - 1, 4)}) and keeps the rest in its hold register. They go to lane 0 of row 1's slot, so every row starts at lane 0.` : `Row 0 has ${c.j.N} pixels, a multiple of 4, so its last word holds only row 0. Row 1 starts in the next word from the host, at bank 1, address 0.`],
 ['tailMade', 0, 'More than 4 bytes for one row: channel B helps', c => `The input side holds bytes of this row from the previous word, and the new word adds more. The total is more than 4. Channel A writes the first 4 now. Channel B writes the rest into the next word of the same slot one cycle later.`],
 ['bandStart', 0, 'The array starts: the first command', c => `The controller issues command 0 of tile (r0 = 0, c0 = 0), kernel row u = 0. ${isO() ? `Kernel row 0 has ${R.M.geo[c.j.i].len0} commands (a short pause, 7 fill, ${c.j.K} MAC, padding); the other kernel rows only ${R.M.geo[c.j.i].len}, because shadow registers replace the fill.` : `Each kernel row is ${c.j.K + 7} commands (7 fill + ${c.j.K} MAC) padded to P = ${P(c.j)}.`} A band starts only on a cycle that is a multiple of 4 (phase 0), so the feeder reads keep their fixed pattern.${isB() ? ' The whole image is in the RAM now.' : ''}`],
 ['fRead', 0, 'Feeder 0 asks for its first word', c => { const f = c.W.fd.find(x => x.r); return f ? `Feeder 0 needs pixel R${f.r.R} C${f.c.col}. That is lane 0, so it reads the word with C${f.c.col} to C${f.c.col + 3}: bank ${f.r.bank}, port 0, address ${f.r.addr}. The answer comes in the next cycle, and the pixel enters the array the cycle after.` : ''; }],
 ['twoReads', 0, 'Two feeders read in the same cycle', c => { const f = c.W.fd.map((x, i) => [x, i]).filter(x => x[0].r); return `Feeders ${f.map(x => x[1]).join(' and ')} read now. One uses port 0, the other port 1, so they never meet at the same port. From here on, every cycle has at most these two readers: feeders i and i + 4.`; }],
 ['mac0', 0, 'The first multiplication', c => { const tk = c.S.tok[0]; return `Array row 0 now holds 8 pixels, one per PE, and the token in row 0 carries W[0][0]${tk && tk.w ? ' = ' + val(tk.w) : ''} with first = 1. At the end of this cycle every PE of row 0 sets sum = pixel × weight. Row 1 does the same one cycle later, row 7 seven cycles later. Click a PE to follow its sum.`; }],
 ['padding', 0, 'Padding: empty commands', c => `Kernel row ${c.S.u} had its ${c.j.K + 7} real commands. P = ${P(c.j)}, so ${P(c.j) - c.j.K - 7} empty command${P(c.j) - c.j.K - 7 > 1 ? 's' : ''} follow. Then the next kernel row starts on a multiple of 4 cycles again. The groundwork tab shows what would collide without this.`],
 ['top0', 0, 'The first finished sums reach the top', c => isO() ? `After the last MAC of the tile, drain tokens follow. On a drain, every PE takes the sum of the PE below, so the sums move up through the acc registers. Now row 0 holds finished output row ${c.S.tr0}: emit is 1 and the rescalers take the 8 sums.` : `At the last MAC of the tile each PE copied its sum into its res register. The res registers form a chain upwards: every cycle a PE takes the res of the PE below. PE row 0 now offers its 8 sums (top_res_valid = 1) and the rescalers take them.`],
 ['tileRow', 0, 'The first output row is written', c => { const r = c.W.row; return `Two cycles after leaving the array, the rescalers hand over 8 pixels: output row ${r.r}, columns ${r.c0} to ${r.c0 + 7}. Each is round(sum × M / 2^s), clipped at 255. ${isO() ? `The output writer puts them in output row slot ${r.r & 15}: word A now, word B in the next cycle.` : `Their linear index starts at q = ${r.r} × ${c.j.wout} + ${r.c0} = ${r.q}, which is lane ${r.fb} of word ${r.q >> 2}.`}`; }],
 ['threeWords', 0, 'One row of 8 pixels touches 3 words', c => { const r = c.W.row; return `This row starts at q = ${r.q}, lane ${r.fb}. Eight bytes starting at lane ${r.fb} reach into a third word. Channels A and B write the first two words now, with masks ${bin(c.W.wa ? c.W.wa.m : 0, 4)} and ${bin(c.W.wb ? c.W.wb.m : 0, 4)}. The third word goes out on channel A in the next cycle.`; }],
 ['colMasked', 0, 'Columns past the output are cut off', c => { const r = c.W.row; return `This tile reaches column ${r.c0 + 7}, but the output has only columns 0 to ${c.j.wout - 1}. The PEs for the other columns computed too, but the mask leaves those lanes out, so nothing is written for them.`; }],
 ['rowDropped', 0, 'A row that does not exist', c => `Output row ${c.W.row.r} would be past the last output row (${c.j.wout - 1}). The writer writes nothing for it. The PEs of that array row did their work for nothing.`],
 ['colOutside', 0, 'Feeders read past the image', c => `The feeders now ask for columns at or past N = ${c.j.N}. These places hold old or unknown bytes. Only PEs whose output column is past Wout − 1 use them, and those results are masked away, so this is harmless.`],
 ['rowOutside', 0, 'A feeder reads a row past the image', c => `Some feeders now ask for rows at or past N = ${c.j.N}. These rows belong only to array rows whose output row is past Wout − 1, so the results are dropped.`],
 ['osRead', 0, 'The output side reads its first word', c => isO() ? `Output row 0 is complete (rows_ready = ${c.S.rowsReady}), so the output side reads its first word: address ${c.W.osRead.addr}, port 1. Unlike the base, it can start a new read in every cycle.` : `The first band is complete: words_ready = ${c.S.wReady}. The output side reads word 0 from bank 0, port 1. It sends one word every 2 cycles, while the array computes the next band.`],
 ['sent', 0, 'The host takes the first output word', c => `out_valid = 1 and the host is ready, so output word 0 is transferred: output pixels q = 0 to 3.`],
 ['osYields', 0, 'Two readers want the same port', c => `The output side wants a word from bank ${c.S.nw & 1}, port 1, but the weight feeder reads kernel word ${c.W.wt.kw} from the same bank and port now. The weight goes first, because 64 PEs need it now. The output side tries again in the next cycle.`],
 ['roomWait', 0, 'A band waits for room', c => isO() ? `The next band would write output rows ${c.S.r0} to ${c.S.r0 + 7} into slots still holding rows that are not read yet. The controller waits until r0 ≤ rows read + 8 (rows read: ${c.S.rowsRead}).` : `The next band's last word would land on a ring place that still holds an unsent word. The controller waits until enough words are sent: end of band − sent ≤ 256 words.`],
 ['outWrap', 0, 'The output ring starts over', c => isO() ? `Output row ${c.W.row.r} goes to slot ${c.W.row.r & 15}, where row ${c.W.row.r - 16} was. That row has already been read, so overwriting it is safe.` : `Output word ${(c.W.wa || c.W.wb).w} goes to ring place ${(c.W.wa || c.W.wb).w & 255}, where word ${((c.W.wa || c.W.wb).w & 255)} once was. That word was sent long ago.`],
 ['tileStart', 1, 'The second tile starts', c => `Tile 2 begins at r0 = ${c.S.r0}, c0 = ${c.S.c0}. The weight index starts again at 0, so the whole kernel is read again: ${c.j.kw} word${c.j.kw > 1 ? 's' : ''}, ${isO() ? 'fetched ahead by the queue' : 'one every 4 MACs'}.`],
 ['bandStart', 1, 'The second band starts', c => `Band 2: r0 = ${c.S.r0}. The feeders now read image rows ${c.S.r0} and down.`],
 ['end', 0, 'Done', c => `${J.length > 1 ? `Both jobs are done: all ${J.reduce((a, x) => a + x.tot, 0)} output words` : `The job is done: all ${c.j.tot} output words`} have been sent. Check the output image below: every pixel the hardware produced is compared with a direct convolution.`]];
const STEPDEF = {
 base: [...COMMON,
  ['kWord', 0, 'The first kernel word is written', c => `Kernel word 0 holds weights 0 to 3. It goes through channel A to the output RAM, bank 0, address 128, mask 1111. The ${c.j.kw} kernel words alternate between bank 0 and bank 1.`],
  ['wtRead', 0, 'The first weight read', c => `The weight feeder needs weight 0. That is lane 0, so it reads kernel word 0 from the output RAM: bank 0, port 1, address 128. Weights 1 to 3 then come from the same word.`]],
 pipe: [...COMMON,
  ['kWord', 0, 'The first kernel word is written', c => `Kernel word 0 of job 1 goes to the output RAM, bank 0, address ${c.W.ports.find(p => p.who === 'kW').addr}: kernel slot ${c.S.slot}.`],
  ['wtRead', 0, 'The first weight read', c => `The weight feeder reads kernel word 0 of the computing job from slot ${c.S.cslot}: bank 0, port 1, address ${c.W.wt.addr}.`],
  ['take', 0, 'Job 1 moves to COMPUTE', c => `Job 1 is fully loaded. COMPUTE is idle and the output queue has room, so job 1 moves on. LOAD is free at once and can accept job 2.`],
  ['accept', 1, 'Job 2 is accepted while job 1 computes', c => `This is the point of the pipeline: LOAD accepts job 2 now, while COMPUTE still works on job 1.`],
  ['kSlot1', 0, 'Job 2 uses kernel slot 1', c => `Job 2's kernel goes to slot 1 (addresses 160 and up), so job 1's kernel in slot 0 stays intact while the array still reads it.`],
  ['iWaitsRow', 0, 'Job 2 waits for a row to be released', c => `Job 2's next image row is row ${c.S.inp.row}. Job 1 still needs that row: the released row is only ${c.S.rel}. The input side waits. Rows are released 16 cycles after the band that last needs them starts.`],
  ['iWaitsBank', 0, 'A write steps aside for a read', c => `The input side wants port 0 of bank ${c.S.inp.row & 1}, but a pixel feeder (0 to 3) reads there now. The write waits one cycle.`],
  ['flush', 0, 'FLUSH: the last commands drain', c => `COMPUTE issued its last command. For 16 cycles it waits, so the last pixels and tokens leave the feeders and the array. Then it is idle and can take job 2.`],
  ['take', 1, 'Job 2 moves to COMPUTE', c => `Job 2 now computes. Its output words get absolute numbers that continue after job 1's last word (base ${BASEW[1]}), so they follow job 1 into the same ring.`],
  ['wtSlot1', 0, 'Weights from slot 1', c => `The weight feeder reads job 2's kernel from slot 1: address ${c.W.wt.addr}.`]],
 bopt: [...COMMON,
  ['kWord', 0, 'The first kernel word is written', c => `Kernel word 0 is written to address 192 of both banks of the image RAM at once. With two copies, a weight read can later use any free port of either bank.`],
  ['wtRead', 0, 'The weight queue fetches ahead', c => `The weight queue has room, so it fetches kernel word ${c.W.wt.kw} now, before it is needed: bank ${c.W.wt.bank}, port ${c.W.wt.port}, address ${c.W.wt.addr}. The port is the first free one, in the order bank 0 port 1, bank 1 port 1, bank 0 port 0, bank 1 port 0.`],
  ['rowsWait', 0, 'The array waits for image rows', c => `The next kernel row needs image rows up to ${c.W.need - 1}, but ${c.W.rowsDone ? 'only rows 0 to ' + (c.W.rowsDone - 1) + ' have' : 'no row has'} arrived. The controller waits. Later the rows arrive faster than they are used.`],
  ['loadWhileCompute', 0, 'The image arrives while the array computes', c => `An image word is written while the array is busy. In the base this never happens: the whole image is loaded first.`],
  ['iWaitsBank', 0, 'A write steps aside for a read', c => `The input side wants port 0 of bank ${c.S.inp.row & 1}, but a feeder or the weight queue reads there now. The write waits one cycle.`],
  ['shadowLoad', 0, 'load: the next kernel row starts from the shadows', c => `Each PE copied its next pixel from the PE below into its shadow register (cap). Now load copies shadow into x. So kernel row ${c.S.cmd.u ?? 'u + 1'} starts at once, without 7 fill commands.`],
  ['btRead', 0, 'The bottom feeder reads', c => `Array row 7 has no PE below it, so the bottom feeder supplies its shadows: 8 pixels of image row ${c.W.bt.R}, from slot ${c.W.bt.slot}. ${c.j.K <= 4 ? 'For K ≤ 4 it reads word 0 now and word 1 in the next cycle, both on port 1.' : 'It reads 2 words in this cycle: one on port 1 and one on port 0.'}`],
  ['wtPort0', 0, 'The weight read takes port 0', c => `Both ports 1 are busy, so the weight queue reads through port 0 of bank ${c.W.wt.bank}.`],
  ['ringFull', 0, 'The image ring is full', c => `The next image row is ${c.S.inp.row}. It would go to slot ${c.S.inp.row % 24}, which still holds row ${c.S.inp.row - 24}, and the array may still read that row (free_row = ${c.S.freeRow}). The input side waits.`],
  ['ringReuse', 0, 'An image row reuses a slot', c => `Row ${c.S.inp.row} goes to slot ${c.S.inp.row % 24}, where row ${c.S.inp.row - 24} was. The array has finished with that row.`],
  ['mixedWord', 0, 'One word, two output rows', c => `The output side joins the end of output row ${c.S.fl ? c.S.fl.r - 1 : ''} and the start of the next row into one word. The host gets one continuous stream, as in the base.`],
  ['skid', 0, 'The skid register catches a word', c => `A word arrived while out_data was still waiting for the host. The skid register holds it, so no word is lost.`]]
};

// ---------------------------------------------------------------- HTML

// ---------------------------------------------------------------- HTML
function html() {
  return `<div class="cfg card"><div class="ctl">
  <label>N <input id="xN" type="number" min="16" max="64"></label><label>K <input id="xK" type="number" min="2" max="16"></label>
  <span id="xj2" class="ctl" style="margin:0"><label>Job 2: N <input id="xN2" type="number" min="16" max="64"></label><label>K <input id="xK2" type="number" min="2" max="16"></label></span>
  <label>M <input id="xM" type="number" min="1" max="255"></label><label>s <input id="xS" type="number" min="0" max="31"></label>
  <label>Data <select id="xD"><option value="num">Random numbers</option><option value="sym">Symbols (a r,c · w u,v)</option></select></label>
  <label>Value range <select id="xR"><option value="3">0 to 3</option><option value="9">0 to 9</option><option value="255">0 to 255</option></select></label>
  <label>Seed <input id="xSeed" type="number"></label><button id="xRoll">Re-roll</button>
  <label>Labels <select id="xL"><option value="val">values</option><option value="pos">positions</option></select></label></div>
  <div id="xst" class="stat"></div></div>
  <div class="sw"><div class="stw"><div class="now"><div><small id="nk"></small><h2 id="nt"></h2><p id="np"></p><div class="cl" id="nc"></div></div><div class="nb"><button id="sp">Previous step</button><button id="sn" class="pri">Next step</button></div></div>
  <div class="vp" id="vp"><div class="vpc"><button id="zo" aria-label="Zoom out">−</button><span id="zl">100%</span><button id="zi" aria-label="Zoom in">+</button><button id="zf">Fit</button><button id="z1">100%</button><span class="hm">drag to move · wheel to zoom</span></div><div class="world" id="world"><div class="st" id="st"><svg id="cb" aria-hidden="true"></svg>
   <div class="bk ctlb" id="bc" style="--c:var(--ctl);grid-area:ctl"></div>
   <div class="bk" id="bh" style="--c:var(--s3);grid-area:hi"></div>
   <div class="bk" id="bk" style="--c:var(--mem);grid-area:kr"></div>
   <div class="bk" id="bi" style="--c:var(--mem);grid-area:ir"></div>
   <div class="bk" id="br" style="--c:var(--out);grid-area:rs"></div>
   <div class="bk" id="bw" style="--c:var(--wt);grid-area:wf"></div>
   <div class="bk" id="bp" style="--c:var(--dp);grid-area:pf"></div>
   <div class="bk ab" id="ba" style="--c:var(--dp);grid-area:ar"></div>
   <div class="bk" id="bo" style="--c:var(--mem);grid-area:or"></div>
   <div class="bk" id="bs" style="--c:var(--out);grid-area:os"></div>
   <div class="bk" id="bq" style="--c:var(--s3);grid-area:ho"></div>
   <div class="bk io" id="bio" style="--c:var(--s3);grid-area:io"></div>
  </div>
  <div class="leg"><span><i style="background:#7f9fd8"></i>image pixel</span><span><i style="background:#c9a3e8"></i>weight</span><span><i style="background:#5fcf8c"></i><i style="background:#3f9f9a"></i>output pixel (shade changes per tile; faded = sent)</span><span><i style="border:2px solid var(--ctl)"></i>written at the end of this cycle</span><span><i style="border:2px solid #fff"></i>read in this cycle</span></div></div></div>
  <div class="cards" id="xcards"></div></div>
  <aside><div class="pn"><h3>In this cycle</h3><ul id="say"></ul></div><div class="pn"><h3>Find</h3><div class="fd"><select id="fe" aria-label="Event"></select><button id="fb">Previous</button><button id="ff">Next</button></div></div><div class="pn ls"><h3>All steps</h3><div id="list"></div></div></aside></div>
  <div id="tip" role="tooltip" hidden></div>`;
}
const EVN = { accept: 'a job is accepted', kWord: 'kernel word written', iWord: 'image word written', iRowEnds: 'end of an image row', tailMade: 'row tail for channel B', tailWrite: 'channel B writes a tail', fRead: 'a feeder reads', twoReads: 'two feeders read', wtRead: 'weight read', padding: 'padding command', tileStart: 'a tile starts', bandStart: 'a band starts', tileRow: 'output row written', threeWords: 'row touches 3 words', colMasked: 'columns masked', rowDropped: 'row dropped', colOutside: 'columns past the image', rowOutside: 'rows past the image', osRead: 'output side reads', sent: 'host takes a word', osYields: 'port 1 conflict: output side waits', roomWait: 'band waits for room', outWrap: 'output ring reused', outWrapRead: 'reading after the ring wrapped', take: 'job moves to COMPUTE', overlap: 'LOAD and COMPUTE overlap', kSlot1: 'kernel written to slot 1', wtSlot1: 'weight read from slot 1', iWaitsRow: 'input waits for a released row', iWaitsBank: 'input waits for a busy port', tailWaits: 'tail waits for a busy port', flush: 'FLUSH', osWaitsBand: 'output side waits for a band', rowsWait: 'array waits for image rows', ringFull: 'image ring full', ringReuse: 'image slot reused', loadWhileCompute: 'loading while computing', shadowLoad: 'shadow load', btRead: 'bottom feeder reads', btBoth: 'bottom feeder reads 2 ports', btSecond: 'bottom feeder second word', btOutside: 'bottom feeder past the image', wtPort0: 'weight read on port 0', wtBank0: 'weight read bank 0 port 1', wtBank1: 'weight read bank 1 port 1', wtRefused: 'weight read refused', headFromSram: 'queue head from the SRAM', mixedWord: 'word joins two rows', skid: 'skid register used', flushWord: 'final partial word', ringRead: 'reads a row in a reused slot', colOver64: 'column above 63', rowWrap: 'row above 63', queueFull: 'output queue full', twoJobsOut: 'two jobs in the output queue', kWaitsWriter: 'kernel write waits for the writer', rowSplit: 'row split across words', tailAndNext: 'tail and next row together', osNoRoom: 'output side has no room' };
// ---------------------------------------------------------------- RAM canvases
const COL = { img: ['#7f9fd8', '#e9b872'], ker: ['#c9a3e8', '#f0a6b8'], out: [['#5fcf8c', '#3f9f9a'], ['#b9d66a', '#8abf9f']] };
function sentQ(job, q) { const S = cur.S; return isO() ? (q < S.sent * 4) : (BASEW[job] + (q >> 2) < S.sent); }
function cellInfo(code) {
  const d = dec(code); if (!d || d.kind === 15) return null;
  if (d.kind === IMG) return { c: COL.img[d.job & 1], txt: SV() ? String(pv(d.job, d.a, d.b)) : String(d.b), tip: `image job ${d.job + 1}, R${d.a} C${d.b} = ${pv(d.job, d.a, d.b)}` };
  if (d.kind === KER) return { c: COL.ker[d.job & 1], txt: SV() ? String(wv(d.job, d.a, d.b)) : d.a + ',' + d.b, tip: `weight job ${d.job + 1}, W[${d.a}][${d.b}] = ${wv(d.job, d.a, d.b)}` };
  if (d.kind === OUT) { const j = J[d.job], q = d.a * j.wout + d.b, o = OUTV[d.job].v[q]; return { c: COL.out[d.job & 1][((d.a >> 3) + (d.b >> 3)) & 1], fade: sentQ(d.job, q), txt: SV() ? (isNaN(o) ? '' : String(o)) : String(d.b), tip: `output job ${d.job + 1}, r${d.a} c${d.b}${isNaN(o) ? '' : ' = ' + o}${sentQ(d.job, q) ? ' (sent)' : ''}` }; }
  return null;
}
// spec: { banks: [{ name, mem: 'img'|'out', bank, lines: [[label, [addr...]]] }] }
function ramDraw(cv, spec, filter) {
  const w = cv.clientWidth; if (!w) return; const r = devicePixelRatio || 1, S = cur.S, P = cur.W.ports.filter(p => p.mem === spec.mem && (!filter || filter(p)));
  const LW = 46, maxW = Math.max(...spec.banks.flatMap(b => b.lines.map(l => l[1].length))), gap = 3;
  const cw = Math.max(2, Math.min(26, (w - LW - gap * maxW) / (maxW * 4))), lh = Math.max(7, Math.min(20, cw + 3)), HD = 18;
  let H = 0; for (const b of spec.banks) H += HD + b.lines.length * lh + 6;
  cv.style.height = H + 'px'; cv.width = w * r; cv.height = H * r; const g = cv.getContext('2d'); g.scale(r, r);
  g.textBaseline = 'middle'; g.textAlign = 'center'; const hit = []; let y = 0;
  for (const b of spec.banks) {
    g.font = '600 12.5px "IBM Plex Sans",sans-serif'; g.textAlign = 'left'; g.fillStyle = '#a7b0d6'; g.fillText(b.name, 0, y + 9); g.textAlign = 'center'; y += HD;
    const mem = S[spec.mem][b.bank];
    for (const [lab, addrs] of b.lines) {
      g.font = '500 11px "IBM Plex Mono",monospace'; g.fillStyle = '#8d98c6'; g.textAlign = 'right'; if (lh >= 9) g.fillText(lab, LW - 6, y + lh / 2); g.textAlign = 'center';
      addrs.forEach((a, k) => {
        const x0 = LW + k * (cw * 4 + gap), wp = P.find(p => p.rw === 'w' && p.bank === b.bank && p.addr === a), rp = P.find(p => p.rw === 'r' && p.bank === b.bank && p.addr === a);
        for (let l = 0; l < 4; l++) {
          const nw = wp && (wp.mask >> l & 1), code = nw ? wp.data[l] : mem[a * 4 + l], ci = cellInfo(code), x = x0 + l * cw;
          g.globalAlpha = ci && ci.fade && !nw ? .4 : 1; g.fillStyle = nw ? '#e7a83c' : ci ? ci.c : '#1a2348'; g.fillRect(x, y, cw - (l === 3 ? 0 : .6), lh - 1.5); g.globalAlpha = 1;
          if (ci && ci.txt && cw >= ci.txt.length * 6.3 + 2 && lh >= 12) { g.font = `500 ${Math.min(11.5, lh - 4)}px "IBM Plex Mono",monospace`; g.fillStyle = '#0a0f1f'; g.fillText(ci.txt, x + cw / 2, y + lh / 2); }
        }
        if (wp || rp) { g.strokeStyle = wp ? '#e7a83c' : '#fff'; g.lineWidth = 2; g.strokeRect(x0 - 1.5, y - 1.5, cw * 4 + 3, lh + 1.5); }
        hit.push([x0, y, cw * 4, lh, b.bank, a, mem, wp, rp]);
      });
      y += lh;
    }
    y += 6;
  }
  cv._hit = hit; cv._mem = spec.mem;
}
function tipFor(cv, e) {
  const R0 = cv.getBoundingClientRect(), x = e.clientX - R0.left, y = e.clientY - R0.top, h = (cv._hit || []).find(q => x >= q[0] && x < q[0] + q[2] && y >= q[1] && y < q[1] + q[3]);
  const tp = $('tip'); if (!h) { tp.hidden = true; return; }
  const [, , , , bank, a, mem, wp, rp] = h, lanes = rng(4).map(l => { const ci = cellInfo(mem[a * 4 + l]); return `lane ${l}: ${ci ? ci.tip : 'empty'}`; });
  tp.innerHTML = `<b>${cv._mem === 'img' ? 'Image' : 'Output'} RAM, bank ${bank}, address ${a}</b>${wp ? `<br><span style="color:var(--ctl)">written now by ${wp.who}, mask ${bin(wp.mask, 4)}</span>` : ''}${rp ? `<br>read now by ${rp.who}` : ''}<br>${lanes.join('<br>')}`;
  tp.hidden = false; tp.style.left = Math.min(innerWidth - 300, e.clientX + 14) + 'px'; tp.style.top = (e.clientY + 14) + 'px';
}
function ramSpecs() {
  const Nm = Math.max(...J.map(j => j.N)), nw = Math.ceil(Nm / 4), wds = s => rng(nw).map(k => s * 16 + k);
  let img, ker, out;
  if (isO()) {
    const j = J[0], ow = Math.ceil(j.wout / 4);
    img = { mem: 'img', banks: [0, 1].map(b => ({ name: `Bank ${b}: ring slots ${b}, ${b + 2}, …, ${22 + b}`, bank: b, lines: rng(12).map(k => ['s' + (2 * k + b), wds(k)]) })) };
    ker = { mem: 'img', banks: [0, 1].map(b => ({ name: `Bank ${b}, kernel copy`, bank: b, lines: chunk(rng(j.kw).map(k => 192 + k), 8).map(a => [String(a[0]), a]) })) };
    out = { mem: 'out', banks: [{ name: 'One macro: 16 output row slots of 16 words', bank: 0, lines: rng(Math.min(16, j.wout)).map(r => ['r' + r, rng(ow).map(k => r * 16 + k)]) }] };
  } else {
    const rows = Math.ceil(Nm / 2), totW = J.reduce((s, j) => s + j.tot, 0), A = Math.min(128, Math.ceil(totW / 2));
    img = { mem: 'img', banks: [0, 1].map(b => ({ name: `Bank ${b}: ${b ? 'odd' : 'even'} rows`, bank: b, lines: rng(rows).map(k => ['R' + (2 * k + b), wds(k)]) })) };
    const kws = J.map(j => j.kw), slots = isP() ? [0, 1] : [0];
    ker = { mem: 'out', banks: [0, 1].map(b => ({ name: `Bank ${b}`, bank: b, lines: slots.flatMap(s => { const n = Math.max(1, Math.ceil(Math.max(...kws) / 2)); return chunk(rng(n).map(k => 128 + 32 * s + k), 8).map(a => [String(a[0]), a]); }) })) };
    out = { mem: 'out', banks: [0, 1].map(b => ({ name: `Bank ${b}: ${b ? 'odd' : 'even'} words`, bank: b, lines: chunk(rng(A), 8).map(a => [String(a[0]), a]) })) };
  }
  return { img, ker, out };
}
const chunk = (a, n) => { const o = []; for (let i = 0; i < a.length; i += n) o.push(a.slice(i, i + n)); return o; };

// ---------------------------------------------------------------- blocks

// ---------------------------------------------------------------- blocks
const lbl = code => { const d = dec(code); if (!d || d.kind === 15) return '·'; return SV() ? String(val(code)) : d.kind === IMG ? (CF.mode === 'sym' ? `a${d.a},${d.b}` : `${d.a},${d.b}`) : d.kind === KER ? `w${d.a},${d.b}` : '·'; };
const portChips = (m, filt) => { const P = cur.W.ports.filter(p => p.mem === m && (!filt || filt(p))), banks = m === 'out' && isO() ? [0] : [0, 1]; return `<div class="pt">${banks.flatMap(b => [0, 1].map(q => { const p = P.filter(x => x.bank === b && x.port === q); return `<span class="${p.length ? 'on' : ''}">b${b} p${q}${p.length ? ': ' + p.map(x => `${PN[x.who] || x.who} ${x.rw === 'w' ? '→' : '←'} ${x.addr}`).join(', ') : ''}</span>`; })).join('')}</div>`; };
const PN = { iA: 'image A', iB: 'image B', kW: 'kernel', wA: 'writer A', wB: 'writer B', os: 'out side', wt: 'weights', bt: 'bottom' };
const kerP = p => p.who === 'wt' || p.who === 'kW';
const curJob = () => J[isP() ? cur.S.cj : 0];
function blocks() {
  const { S, W } = cur, j = curJob();
  // controller
  const st = isP() ? `LOAD <b>${S.f}</b>${S.f !== 'IDLE' ? ' (job ' + (S.lj + 1) + ')' : ''} · COMPUTE <b>${S.c}</b>${S.c !== 'IDLE' ? ' (job ' + (S.cj + 1) + ')' : ''} · OUTPUT queue <b>${S.q.length}</b>` : `state <b>${S.st}</b>`;
  const per = isO() ? (S.u === 0 ? R.M.geo[0].len0 : R.M.geo[0].len) : P(j);
  $('bc').innerHTML = `<div class="cs"><span><b>Controller</b></span><span>${st}</span><span>tile r0 <b>${S.r0}</b>, c0 <b>${S.c0}</b></span><span>kernel row u <b>${S.u}</b>, command <b>${S.idx}</b> of ${per}</span><span>weight index <b>${S.wi}</b></span><span>phase <b>${W.phase}</b></span>${isP() ? `<span>released rows &lt; <b>${S.rel}</b></span><span>kernel slot: load ${S.slot}, compute ${S.cslot}</span>` : ''}${isO() ? `<span>image rows arrived <b>${W.rowsDone}</b> of ${j.N}</span><span>free_row <b>${S.freeRow}</b></span>` : ''}<span>${W.issue ? (W.isMac ? `issues <b>MAC</b>${W.isFirst ? ' first' : ''}${W.isLast ? ' last' : ''}` : W.isSh ? 'issues <b>shift</b> (fill)' : (isO() && W.isLoad) ? 'issues <b>load</b>' : 'issues <b>padding</b>') : (W.run ? '<b>waits</b>' : 'no command')}</span></div>`;
  // host, both sides
  const hw = W.word;
  $('bh').classList.toggle('lit', !!W.take);
  $('bh').innerHTML = `<h3>Host: sends<span>kernel, then image</span></h3><div class="kv"><span>offers</span><span>${hw ? `<span class="lw">${hw.map(c => `<i class="${W.take ? 'on' : ''}">${lbl(c)}</i>`).join('')}</span> ${W.take ? '<b class="c-dp">taken</b>' : '<span class="q">waits</span>'}` : '<span class="q">nothing</span>'}</span><span>words left</span><span>${S.host.left}</span><span>goes to</span><span>${W.take ? (W.loadK ? 'the kernel area' : 'the image RAM') : '–'}</span></div>`;
  $('bq').classList.toggle('lit', !!W.transfer);
  $('bq').innerHTML = `<h3>Host: receives<span>output words</span></h3><div class="kv"><span>takes</span><span>${W.transfer ? `<span class="lw">${S.od.map(c => `<i class="on o">${outLbl(c)}</i>`).join('')}</span>` : '<span class="q">nothing this cycle</span>'}</span><span>received</span><span>${S.sent} of ${isP() ? J.reduce((s, x) => s + x.tot, 0) : j.tot} words</span></div>`;
  // memories
  const sp = ramSpecs();
  $('bi').classList.toggle('lit', W.ports.some(p => p.mem === 'img' && !kerP(p)));
  $('bi').innerHTML = `<h3>Image RAM<span>${isO() ? '2 × 1 KB, 24-row ring' : '2 × 2 KB'}</span></h3>${portChips('img')}<canvas id="rci"></canvas><p class="n">${isO() ? 'Row R lives in slot R mod 24.' : 'Row R starts at address (R / 2) × 16.'} Point at a word to see its 4 bytes.</p>`;
  $('bk').classList.toggle('lit', W.ports.some(kerP));
  $('bk').innerHTML = `<h3>Kernel area<span>${isO() ? 'image RAM, 192 +, both banks' : isP() ? 'output RAM, slot 0: 128 +, slot 1: 160 +' : 'output RAM, 128 +'}</span></h3><canvas id="rck"></canvas>`;
  $('bo').classList.toggle('lit', W.ports.some(p => p.mem === 'out' && !kerP(p)));
  $('bo').innerHTML = `<h3>Output RAM<span>${isO() ? '1 × 1 KB, 16 row slots' : '2 × 1 KB, ring of 256 words'}</span></h3>${portChips('out', p => isO() || !kerP(p))}<canvas id="rco"></canvas><p class="n">${isO() ? `Output row r lives in slot r mod 16. Rows complete: ${S.rowsReady}, read: ${S.rowsRead}.` : `Word w lives in bank w mod 2, address (w / 2) mod 128. Complete: ${S.wReady}, read: ${S.nw}.`}</p>`;
  // pixel feeders
  const pf = rng(8).map(i => { const f = W.fd[i], a = S.s1[i], q = S.s2[i], d = S.wq[i]; return `<tr><td><b>f${i}</b></td><td>${f.c ? `<span class="${f.r ? 'ask' : ''}">R${f.r ? f.r.R : f.c.row + i} C${f.c.col}</span>` : '<span class="q">–</span>'}</td><td>${a ? a.data ? '<b class="c-mem">word</b>' : '<span class="q">keep</span>' : '<span class="q">–</span>'}</td><td><span class="lw">${rng(4).map(l => `<i class="${q && q.lane === l ? 'on' : ''}">${d[l] ? lbl(d[l]) : q && q.lane === l ? 'X' : ''}</i>`).join('')}</span></td></tr>`; }).join('');
  const bt = isO() ? `<tr><td><b>bot</b></td><td>${W.bt ? `<span class="ask">R${W.bt.R}</span>` : '<span class="q">–</span>'}</td><td>${S.b1 ? '<b class="c-mem">word</b>' : '<span class="q">–</span>'}</td><td><span class="lw k8">${[...S.lo, ...S.hi].map(c => `<i>${c > 0 ? lbl(c) : ''}</i>`).join('')}</span></td></tr>` : '';
  $('bp').classList.toggle('lit', W.fd.some(f => f.c) || S.s2.some(Boolean));
  $('bp').innerHTML = `<h3>Pixel feeders<span>${isO() ? '8 + bottom feeder' : '8, one per array row'}</span></h3><div class="scroll"><table class="pf"><tr><th></th><th>S0 needs</th><th>S1 gets</th><th>S2 word_q (lit = leaves)</th></tr>${pf}${bt}</table></div><p class="n">Blue: lane 0, so a read is needed. X: never written.${isO() ? ' bot: 8 pixels of row r0 + u + 8, for the shadows of array row 7.' : ''}</p>`;
  // weight feeder
  $('bw').classList.toggle('lit', !!(W.wt || S.cmd.mac));
  if (isO()) {
    const tk = S.w2;
    $('bw').innerHTML = `<h3>Weight feeder<span>prefetch queue</span></h3><div class="kv"><span>request</span><span>${W.req ? (W.wt ? `<b class="c-wt">word ${W.wt.kw}</b>: bank ${W.wt.bank}, port ${W.wt.port}` : 'refused: all ports busy') : '<span class="q">queue full</span>'}</span><span>arriving</span><span>${S.wfl ? `<span class="lw">${S.wfl.map(c => `<i>${lbl(c)}</i>`).join('')}</span>` : '<span class="q">–</span>'}</span><span>head</span><span><span class="lw">${S.head.map((c, l) => `<i class="${tk && tk.mac && tk.lane === l ? 'on w' : ''}">${S.cnt ? lbl(c) : ''}</i>`).join('')}</span></span><span>next</span><span><span class="lw">${S.next.map(c => `<i>${S.cnt > 1 ? lbl(c) : ''}</i>`).join('')}</span> ${S.cnt} queued</span></div>`;
  } else {
    const k = S.w2;
    $('bw').innerHTML = `<h3>Weight feeder<span>one for the whole array</span></h3><div class="kv"><span>S0 needs</span><span>${S.cmd.mac ? `weight ${S.cmd.wi}${W.wt ? `: <b class="c-wt">read word ${W.wt.kw}</b>` : ', in word_q already'}` : S.cmd.sh ? 'nothing (fill)' : '–'}</span><span>S1 gets</span><span>${S.w1 && S.w1.data ? '<b class="c-mem">word on dout</b>' : '–'}</span><span>S2 word_q</span><span><span class="lw">${S.wwq.map((c, l) => `<i class="${k && k.mac && k.lane === l ? 'on w' : ''}">${c > 0 ? lbl(c) : ''}</i>`).join('')}</span></span></div>`;
  }
  arrayView(j); rescView(j); osView(j);
  ramDraw($('rci'), sp.img, p => !kerP(p)); ramDraw($('rck'), sp.ker, kerP); ramDraw($('rco'), sp.out, p => !kerP(p));
  ioView();
}
const outLbl = c => { const d = dec(c); if (!d || d.kind !== OUT) return ''; const o = OUTV[d.job].v[d.a * J[d.job].wout + d.b]; return SV() && !isNaN(o) ? String(o) : d.a + ',' + d.b; };

// ---------------------------------------------------------------- the PE array (same parts as the array explorer)
// look ahead 8 cycles: the token that enters row 0 and the pixel that enters each row at each coming edge
function ahead() {
  const s = structuredClone(cur.S), out = [];
  for (let q = 0; q < 8; q++) {
    const w2 = s.w2, live = w2 && (w2.sh || w2.mac || w2.load || w2.cap || w2.drain || w2.emit);
    const tok = live ? { ...w2, w: isO() ? s.head[w2.lane] : s.wwq[w2.lane] } : null;
    const px = rng(8).map(i => { const inn = i === 0 ? s.w2 : s.tok[i - 1]; if (!inn) return null; if (inn.load) return { load: 1 }; if (!inn.sh) return null; const q2 = s.s2[i]; return q2 ? { c: s.wq[i][q2.lane], R: q2.R, C: q2.C } : { c: 0 }; });
    out.push({ tok, px, run: isP() ? s.c === 'RUN' : s.st === 'COMPUTE' });
    if (s.t >= T) { while (out.length < 8) out.push({ tok: null, px: Array(8).fill(null), run: false }); break; }
    R.M.clock(s, R.M.comb(s));
  }
  return out;
}
const tokChip = (tk, run) => !tk ? (run ? ['pad', ''] : ['–', '']) : tk.mac ? [SV() ? String(val(tk.w)) : (dec(tk.w) ? `w${dec(tk.w).a},${dec(tk.w).b}` : 'w?'), 'on'] : tk.drain ? ['drain', 'dr'] : tk.load ? ['load', 'on'] : tk.sh ? ['fill', ''] : tk.emit ? ['emit', 'dr'] : tk.cap ? ['cap', ''] : ['–', ''];
let peEls = null, TR = null;
function arrayView(j) {
  const { S } = cur, A = S.A, ba = $('ba');
  if (!peEls) {
    ba.innerHTML = `<h3>PE array<span>8 × 8 · pixel x on top, running sum below${isO() ? ' · s = shadow pixel' : ''}</span></h3><div class="cap" id="acap"></div>
    <div class="scroll"><div class="awrap"><div class="top"><span>token (weight) enters row 0:</span><span class="chip" id="tk0">·</span></div>
    <div class="wq" id="wq">${rng(8).map(q => `<span class="ql">${q === 7 ? 'next edge' : q === 0 ? '+7' : ''}</span>${rng(8).map(c => `<span class="chip" id="w${7 - q}_${c}"></span>`).join('')}`).join('')}</div>
    <div class="arr">${rng(8).map(i => `<span class="rl" id="rl${i}"></span>${rng(8).map(c => `<button class="pe" data-n="${i * 8 + c}"><b></b>${isO() ? '<em></em>' : ''}<small></small></button>`).join('')}${rng(8).map(q => `<span class="chip" id="p${i}_${q}"></span>`).join('')}`).join('')}</div></div></div>
    <div class="leg"><span><i class="lgm"></i>MAC: adds pixel × weight at the end of this cycle</span><span><i class="lgs"></i>shift: takes a new pixel at the end of this cycle</span><span><i class="lgf"></i>${isO() ? 'drain: sum moving up' : 'res: sum moving up'}</span><span>faded = outside the output (wasted PE)</span></div>
    <p class="n">Above: the weight queue, the same for all 8 columns. The bottom chip enters row 0 at the next edge, the ones above it later. One token reaches every column of a row together, then moves down one row per cycle. Right: each row's pixel queue; the chip next to the array enters at the next edge. The left label is the token in that row now. Fill and pad carry no weight. Click a PE to follow it.</p>`;
    peEls = [...ba.querySelectorAll('.pe')];
    ba.onclick = e => { const b = e.target.closest('.pe'); if (b) { sel = [b.dataset.n >> 3, b.dataset.n & 7]; TR = null; draw(); } };
  }
  ba.classList.toggle('lit', S.tok.some(x => x && (x.mac || x.sh || x.drain)));
  const sk = sel[0] * 8 + sel[1], AH = ahead();
  // weight queue + token
  for (let q = 0; q < 8; q++) { const [tx, cl] = tokChip(AH[q].tok, AH[q].run); for (let c = 0; c < 8; c++) { const h = $(`w${q}_${c}`); h.textContent = tx; h.className = 'chip' + (cl ? ' ' + cl : '') + (q ? '' : ' fr'); } }
  $('tk0').textContent = tokChip(AH[0].tok, AH[0].run)[0];
  for (let i = 0; i < 8; i++) {
    const tk = S.tok[i], inn = i === 0 ? S.w2 : S.tok[i - 1], [tx, cl] = tokChip(tk && (tk.mac || tk.sh || tk.drain || tk.load || tk.cap || tk.emit) ? tk : null, AH[0].run || (isP() ? S.c === 'RUN' : S.st === 'COMPUTE'));
    $('rl' + i).innerHTML = `row ${i}<br><span class="${cl}">${tx}</span>`;
    for (let q = 0; q < 8; q++) { const p = AH[q].px[i], h = $(`p${i}_${q}`); h.textContent = !p ? '–' : p.load ? 'load' : (p.R >= j.N || p.C >= j.N) ? '×' : !p.c ? 'X' : lbl(p.c); h.className = 'chip' + (p ? ' on' : '') + (q ? '' : ' fr'); }
    for (let c = 0; c < 8; c++) {
      const n = i * 8 + c, b = peEls[n], x = S.x[n], d = dec(x), sh = inn && (inn.sh || inn.load), mac = tk && tk.mac;
      const inImg = d && d.kind === IMG && d.a < j.N && d.b < j.N;
      b.children[0].textContent = !d || d.kind === 15 ? '·' : inImg ? lbl(x) : '×';
      if (isO()) b.children[1].textContent = S.s[n] && dec(S.s[n]) ? 's ' + lbl(S.s[n]) : '';
      b.lastChild.textContent = (CF.mode === 'sym' ? 'Σ' : '') + fmt(A.acc[n]);
      const out = tk && tk.r0 !== undefined && (tk.r0 + i >= j.wout || tk.c0 + c >= j.wout);
      b.className = 'pe' + (CF.mode === 'sym' ? ' y' : '') + (mac ? ' m' : sh ? ' s' : '') + ((isO() ? tk && tk.drain : A.rv[n]) ? ' f' : '') + (n === sk ? ' sel' : '') + (out ? ' x' : '');
      b.title = `PE(${i},${c}): x = ${inImg ? `R${d.a} C${d.b} = ${val(x)}` : 'no image pixel'}, sum = ${A.acc[n]}${isO() ? '' : `, res = ${A.res[n]}${A.rv[n] ? ' (moving up)' : ''}`}`;
    }
  }
  // caption, as in the explorer: what the command in row 0 does
  const t0 = S.tok[0], TB = Math.ceil(j.wout / 8), NT = TB * TB, per = isO() ? null : P(j); let m;
  if (t0 && t0.r0 !== undefined && (t0.mac || t0.sh || t0.load)) {
    const tl = (t0.r0 >> 3) * TB + (t0.c0 >> 3);
    m = `<b>Tile ${tl + 1}/${NT}</b> (band ${(t0.r0 >> 3) + 1}, column ${(t0.c0 >> 3) + 1}; output rows ${t0.r0} to ${Math.min(t0.r0 + 7, j.wout - 1)}, columns ${t0.c0} to ${Math.min(t0.c0 + 7, j.wout - 1)}). Kernel row u = ${t0.u}, command ${t0.idx} of ${isO() ? (t0.u === 0 ? R.M.geo[0].len0 : R.M.geo[0].len) : per}. `;
    const wd = dec(t0.w);
    m += t0.mac ? `MAC with W[${wd ? wd.a : '?'}][${wd ? wd.b : '?'}] = ${val(t0.w)}: every PE of row 0 multiplies its pixel by it and adds it to its sum.${t0.first ? ' <b>First</b> MAC of the tile: the sum starts from 0.' : ''}${t0.last ? ` <b>Last</b> MAC of the tile${isO() ? ': drain tokens follow and move the sums up' : ': each PE also copies its sum into res'}.` : ''}${isO() && t0.cap ? ' Also cap: each PE copies the pixel of the PE below into its shadow.' : ''}`
      : t0.load ? 'Load: each PE takes its shadow pixel as x, so this kernel row starts without fill.' : `Fill: each row pushes a pixel in from the right edge; every PE shifts left, nothing is multiplied yet.${isO() && t0.cap ? ' Also cap: shadows copy the pixel of the PE below.' : ''}`;
    m += ' <span class="q">Row i sees this i cycles later.</span>';
  } else if (t0 && t0.drain) m = '<b>Drain.</b> Every PE in row 0 takes the sum of the PE below; sums move up one row per cycle.';
  else if (isP() ? S.c === 'RUN' : S.st === 'COMPUTE') m = S.seqDone ? '<b>All commands issued.</b> The last tokens still travel down, and sums move up.' : `<b>Padding or waiting.</b> Row 0 holds no command in this cycle${S.w2 && (S.w2.sh || S.w2.mac || S.w2.load) ? '; the next one arrives at the end of the cycle (bottom chip of the weight queue)' : ''}.${per ? ` Padding keeps each kernel row at P = ${per} commands, a multiple of 4.` : ''}`;
  else m = t > X.c1 ? '<b>The array is done.</b> Every tile has drained.' : t < X.c0 ? '<b>The array waits.</b> The job is still loading.' : '<b>All commands issued.</b> The last tokens still travel down, and sums move up.';
  $('acap').innerHTML = m;
}
// selected PE: its MACs, kept as the simulation steps forward, rebuilt by replay after a jump
function traceTerm(S) { const [i, c] = sel, n = i * 8 + c, k = S.tok[i]; if (!k || !k.mac) return null; const a = (k.first ? 0 : S.A.acc[n]) + val(S.x[n]) * val(k.w); return { x: S.x[n], w: k.w, first: k.first, last: k.last, r0: k.r0, c0: k.c0, a, t: S.t }; }
function tracePush(S) { if (!TR) return; const e = traceTerm(S); if (!e) return; if (e.first) { TR.terms = []; TR.full = 1; } TR.terms.push(e); TR.log.push(e); if (TR.log.length > 40) TR.log.shift(); TR.t = S.t + 1; }
function traceBuild() {
  const j = curJob(), per = isO() ? R.M.geo[0].len0 + (j.K - 1) * R.M.geo[0].len : j.K * P(j), t0 = Math.max(0, t - Math.round(per * 1.6) - 60), s = R.at(t0).S;
  TR = { terms: [], log: [], full: t0 === 0, t: t };
  while (s.t < t) { tracePush(s); R.M.clock(s, R.M.comb(s)); }
  TR.t = t;
}
function traceView() {
  if (!TR || TR.t !== t) traceBuild();
  const [i, c] = sel, j = curJob(), S = cur.S, now = traceTerm(S), all = [...TR.terms, ...(now ? (now.first ? [] : []) : [])];
  const terms = now ? (now.first ? [now] : [...TR.terms, now]) : TR.terms, tk = S.tok[i];
  const sy = e => { const a = dec(e.x), w = dec(e.w); return `a(${a ? a.a + ',' + a.b : '?'})·w(${w ? w.a + ',' + w.b : '?'})`; };
  const r0 = terms.length ? terms[0].r0 : tk && tk.r0, c0 = terms.length ? terms[0].c0 : tk && tk.c0;
  $('pt').textContent = `Selected PE (${i}, ${c})` + (r0 !== undefined && r0 !== null ? ` → out[${r0 + i}][${c0 + c}]${r0 + i >= j.wout || c0 + c >= j.wout ? ' (outside the output: discarded)' : ''}` : '');
  if (!terms.length) $('ex').innerHTML = `No MAC yet in this tile: the first token has not reached this PE. Sum now: <b>${S.A.acc[i * 8 + c]}</b>.`;
  else {
    const fin = terms[terms.length - 1].last, more = fin ? '' : ' + …', part = terms[terms.length - 1].a, jb = isP() ? S.cj : 0, q = (r0 + i) * j.wout + c0 + c, ov = OUTV[jb].v[q];
    $('ex').innerHTML = `<b>c(${r0 + i},${c0 + c})</b> = ${terms.map((e, k) => `${now && k === terms.length - 1 ? '<b class="c-ctl">' : ''}${sy(e)}${now && k === terms.length - 1 ? '</b>' : ''}`).join(' + ')}${more}` + (CF.mode === 'sym' ? `<br>${terms.length} of ${j.K * j.K} terms so far${fin ? ' (final)' : ''}` : `<br>= ${terms.map(e => `${val(e.x)}×${val(e.w)}`).join(' + ')}${more}<br>= <b>${part}</b> ${fin ? '(final sum)' : '(partial sum so far)'}`) + (now ? '<br><span class="c-ctl">The highlighted term is added at the end of this cycle.</span>' : '') + (fin && !isNaN(ov) && r0 + i < j.wout && c0 + c < j.wout ? `<br>After the rescaler (× ${j.M}, ÷ 2^${j.s}, rounded, max 255): <b>${ov}</b>.` : '') + (!TR.full && terms[0] && !terms[0].first ? '<br><span class="q">Earlier terms of this tile are not shown.</span>' : '');
  }
  const lg = [...TR.log, ...(now ? [now] : [])].slice(-14);
  $('log').innerHTML = lg.map(e => { const a = dec(e.x), w = dec(e.w); return `<li${e === now ? ' class="c-ctl"' : ''}>${CF.mode === 'sym' ? `a${a ? a.a + ',' + a.b : '?'} · w${w ? w.a + ',' + w.b : '?'}` : `x(${a ? a.a + ',' + a.b : '?'}) = ${val(e.x)} × W[${w ? w.a : '?'}][${w ? w.b : '?'}] = ${val(e.w)} → acc = ${e.a}`}${e.first ? '  (first)' : ''}${e.last ? (isO() ? '  (last: drains up)' : '  (last: copy to res)') : ''} <span class="q">cycle ${e.t}</span></li>`; }).join('') || '<li>no MAC yet</li>';
}
function rescView(j) {
  const { S, W } = cur, A = S.A, top = isO() ? S.trv : A.rv[0], tv = isO() ? rng(8).map(k => A.acc[k]) : rng(8).map(k => A.res[k]), jb = isP() && S.tile ? J[S.tile.job] : j;
  const row = (n, on, v) => `<tr><th>${n}</th>${v.map(x => `<td class="${on ? 'on' : ''}">${on ? fmt(x) : ''}</td>`).join('')}</tr>`;
  let wr = '';
  if (isO()) wr = W.wr ? `<b class="c-out">${W.wr.who === 'wB' ? 'word B' : 'word A'}</b> → address ${W.wr.a}, mask ${bin(W.wr.m, 4)}${W.rv ? ` (row ${W.row.r}, slot ${W.row.r & 15})` : ' (second half of the row)'}` : '<span class="q">idle</span>';
  else wr = [W.wa && `A: word ${W.wa.w} → bank ${W.wa.w & 1}, address ${W.wa.w >> 1 & 127}, mask ${bin(W.wa.m, 4)}`, W.wb && `B: word ${W.wb.w} → bank ${W.wb.w & 1}, address ${W.wb.w >> 1 & 127}, mask ${bin(W.wb.m, 4)}`].filter(Boolean).join('<br>') || '<span class="q">idle</span>';
  $('br').classList.toggle('lit', !!(top || A.v1 || A.vo || W.wa || W.wb || W.wr));
  $('br').innerHTML = `<h3>Rescalers and output writer<span>M = ${jb.M}, s = ${jb.s}</span></h3><div class="scroll"><table class="rs"><tr><th></th>${rng(8).map(k => `<th>col ${k}</th>`).join('')}</tr>${row('sum in', top, tv)}${row('× M', A.v1, [...A.p1])}${row('pixel', A.vo, [...A.pix])}</table></div><div class="kv"><span>row</span><span>${W.rv ? `output row <b>${W.row.r}</b>, columns ${W.row.c0} to ${W.row.c0 + 7}${isO() ? '' : `; q = ${W.row.q}, lane ${W.row.fb}`}${W.row.inside ? '' : ' (does not exist: dropped)'}` : '<span class="q">–</span>'}</span><span>writes</span><span>${wr}</span></div>`;
}
function osView(j) {
  const { S, W } = cur; let h;
  const L = a => `<span class="lw">${a.map(c => `<i>${outLbl(c)}</i>`).join('')}</span>`;
  if (isO()) h = `<span>read</span><span>${W.osRead ? `row ${W.osRead.r}, word ${W.osRead.w}: address ${W.osRead.addr}, ${W.osRead.n} byte${W.osRead.n > 1 ? 's' : ''}` : W.flush ? 'flush the last bytes' : '<span class="q">–</span>'}</span><span>arriving</span><span>${S.fl ? (S.fl.flush ? 'flush' : L(S.fl.d)) : '<span class="q">–</span>'}</span><span>hold</span><span>${S.hold.length ? L(S.hold) : '<span class="q">empty</span>'}</span><span>skid</span><span>${S.skid ? L(S.skid) : '<span class="q">empty</span>'}</span><span>out_data</span><span>${S.ov ? `<span class="lw">${S.od.map(c => `<i class="on o">${outLbl(c)}</i>`).join('')}</span>` : '<span class="q">empty</span>'}</span><span>sent</span><span>${S.sent} of ${j.tot}</span>`;
  else h = `<span>read</span><span>${W.osRead ? `word ${W.osRead.w}: bank ${W.osRead.bank}, port 1, address ${W.osRead.addr}` : W.ev.includes('osYields') ? '<b style="color:var(--hot)">waits: the weights use port 1</b>' : '<span class="q">–</span>'}</span><span>arriving</span><span>${S.fl ? `${L(S.fl.d)} word ${S.fl.w}` : '<span class="q">–</span>'}</span><span>out_data</span><span>${S.ov ? `<span class="lw">${S.od.map(c => `<i class="on o">${outLbl(c)}</i>`).join('')}</span>` : '<span class="q">empty</span>'}</span><span>next word</span><span>${S.nw} (complete: ${S.wReady})</span>${isP() ? `<span>queue</span><span>${S.q.map(q => 'job ' + (q.job + 1) + ' to word ' + q.end).join(', ') || 'empty'}</span>` : ''}`;
  $('bs').classList.toggle('lit', !!(W.osRead || W.transfer || S.fl));
  $('bs').innerHTML = `<h3>Output side<span>${isO() ? 'packs rows, 1 word per cycle' : '1 word per 2 cycles'}</span></h3><div class="kv">${h}</div>`;
}
// image, kernel, output (with check), selected PE: the bottom row, as in the explorer
function ioView() {
  const bx = $('bio'), { S } = cur, jb = isP() ? S.cj : 0, jj = J[jb], o = OUTV[jb];
  if (!bx.firstChild) bx.innerHTML = `<div class="iog"><div class="pn2"><h3>Image ${jj.N} × ${jj.N}, job <span id="ijb"></span> <span id="hv" class="q"></span></h3><div class="sc"><canvas id="cin"></canvas></div><div class="leg"><span><i style="background:#e7a83c"></i>held in a PE</span><span><i style="background:#45c4e6"></i>selected PE's pixel</span><span><i style="border:1px dashed #45c4e6"></i>its window</span><span><i style="border:2px solid #c9a3e8"></i>current tile's input block (8 + K − 1)²</span></div></div>
  <div class="pn2"><h3>Kernel K × K</h3><div class="kg" id="kg"></div></div>
  <div class="pn2"><h3>Output Wout × Wout</h3><div class="sc"><canvas id="cout"></canvas></div><p class="n" id="chk"></p><div class="leg"><span><i style="border:2px solid #c9a3e8"></i>current tile</span><span><i style="background:#2f6b4f"></i>correct, in the output RAM</span><span><i style="background:#5fcf8c"></i>correct and sent</span><span><i style="background:#ff5a5a"></i>wrong</span></div></div>
  <div class="pn2 wide"><h3 id="pt"></h3><p id="ex" class="tr"></p><h3>MAC log</h3><ol id="log"></ol></div></div>`;
  $('ijb').textContent = jb + 1;
  const tk = S.tok.find(x => x && x.r0 !== undefined) || null, r0 = tk ? tk.r0 : S.r0, c0 = tk ? tk.c0 : S.c0;
  const N = jj.N, ci = $('cin'), big = CF.lab === 'val' || CF.mode === 'sym', cs = Math.max(big ? (CF.mode === 'sym' ? 30 : 18) : 5, Math.floor(Math.min(460, ci.parentNode.clientWidth - 4) / N)), r = devicePixelRatio || 1, w = cs * N;
  ci.style.width = w + 'px'; ci.style.height = w + 'px'; ci.width = ci.height = w * r; let g = ci.getContext('2d'); g.scale(r, r);
  const held = new Set(); for (let n = 0; n < 64; n++) { const d = dec(S.x[n]); if (d && d.kind === IMG && d.job === jb) held.add(d.a * N + d.b); }
  const sk = sel[0] * 8 + sel[1], sd = dec(S.x[sk]), smac = S.tok[sel[0]] && S.tok[sel[0]].mac; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `500 ${CF.mode === 'sym' ? 9 : 10.5}px "IBM Plex Mono",monospace`;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const me = smac && sd && sd.kind === IMG && sd.a === y && sd.b === x, hd = held.has(y * N + x); g.fillStyle = me ? '#45c4e6' : hd ? '#e7a83c' : '#1a2348'; g.fillRect(x * cs + .5, y * cs + .5, cs - 1, cs - 1); if (cs >= 15) { g.fillStyle = me || hd ? '#0a0f1f' : '#a7b0d6'; g.fillText(CF.mode === 'sym' ? `a${y},${x}` : SV() ? pv(jb, y, x) : '', x * cs + cs / 2, y * cs + cs / 2); } }
  g.setLineDash([4, 3]); g.strokeStyle = '#45c4e6'; g.lineWidth = 1.5; g.strokeRect((c0 + sel[1]) * cs, (r0 + sel[0]) * cs, jj.K * cs, jj.K * cs); g.setLineDash([]);
  const bs = 8 + jj.K - 1; g.strokeStyle = '#c9a3e8'; g.lineWidth = 2; g.strokeRect(c0 * cs + 1, r0 * cs + 1, Math.min(bs, N - c0) * cs - 2, Math.min(bs, N - r0) * cs - 2);
  ci.onmousemove = e => { const b = ci.getBoundingClientRect(), x = Math.floor((e.clientX - b.left) / cs), y = Math.floor((e.clientY - b.top) / cs); if (x >= 0 && y >= 0 && x < N && y < N) $('hv').textContent = ` a(${y},${x})${CF.mode === 'sym' ? '' : ' = ' + pv(jb, y, x)}`; };
  if (ci._tile !== r0 * 99 + c0 && big) { ci._tile = r0 * 99 + c0; ci.parentNode.scrollTo(Math.max(0, c0 * cs - 30), Math.max(0, r0 * cs - 30)); }
  // kernel
  const K = jj.K, kc = K <= 5 ? 40 : K <= 8 ? 34 : 22, kg = $('kg'), tw = S.tok[sel[0]] && S.tok[sel[0]].mac ? dec(S.tok[sel[0]].w) : null;
  kg.style.gridTemplateColumns = `repeat(${K},${kc}px)`;
  kg.innerHTML = rng(K * K).map(i => { const u = Math.floor(i / K), v = i % K, on = tw && tw.a === u && tw.b === v; return `<i class="${on ? 'on' : ''}" title="W[${u}][${v}] = ${wv(jb, u, v)}" style="height:${kc}px;font-size:${kc > 30 ? 12 : 10}px">${kc >= 34 || CF.mode === 'num' ? (CF.mode === 'sym' ? `w${u},${v}` : wv(jb, u, v)) : ''}</i>`; }).join('');
  // output with check
  const Wo = jj.wout, co = $('cout'), cw2 = Math.max(big ? (CF.mode === 'sym' ? 30 : 22) : 5, Math.floor(Math.min(420, co.parentNode.clientWidth - 4) / Wo)), w2 = cw2 * Wo;
  co.style.width = w2 + 'px'; co.style.height = w2 + 'px'; co.width = co.height = w2 * r; g = co.getContext('2d'); g.scale(r, r); g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '500 10px "IBM Plex Mono",monospace';
  let done = 0, bad = 0, sent = 0;
  for (let y = 0; y < Wo; y++) for (let x = 0; x < Wo; x++) {
    const q = y * Wo + x, ok = o.at[q] <= t, v = o.v[q], good = ok && v === o.gold[q], snt = ok && sentQ(jb, q); if (ok) { done++; if (!good) bad++; if (snt) sent++; }
    g.fillStyle = !ok ? '#1a2348' : good ? (snt ? '#5fcf8c' : '#2f6b4f') : '#ff5a5a'; g.fillRect(x * cw2 + .5, y * cw2 + .5, cw2 - 1, cw2 - 1);
    if (cw2 >= 17 && (ok || CF.mode === 'sym')) { g.fillStyle = ok && snt ? '#0a0f1f' : ok ? '#e4e8f7' : '#5f6b9c'; g.fillText(CF.mode === 'sym' ? (ok ? v : `c${y},${x}`) : SV() ? v : '', x * cw2 + cw2 / 2, y * cw2 + cw2 / 2); }
  }
  g.strokeStyle = '#c9a3e8'; g.lineWidth = 2; g.strokeRect(c0 * cw2 + 1, r0 * cw2 + 1, Math.min(8, Wo - c0) * cw2 - 2, Math.min(8, Wo - r0) * cw2 - 2);
  if (co._tile !== r0 * 99 + c0 && big) { co._tile = r0 * 99 + c0; co.parentNode.scrollTo(Math.max(0, c0 * cw2 - 30), Math.max(0, r0 * cw2 - 30)); }
  const all = Wo * Wo, wrong = [...o.v].filter((v, q) => v !== o.gold[q]).length, TB = Math.ceil(Wo / 8);
  $('chk').innerHTML = (done === all ? (wrong === 0 ? `<b style="color:var(--out)">All ${all} outputs correct.</b> ` : `<b style="color:var(--hot)">${wrong} wrong outputs.</b> `) : `${done} of ${all} outputs written, ${bad} wrong so far. `) + `${sent} sent to the host. Each value is the rescaler's output, compared with a direct convolution${CF.mode === 'sym' ? ' (symbols: every value is 1, so each output counts its K² terms)' : ''}. ${TB * TB} tiles.`;
  traceView();
}
// ---------------------------------------------------------------- "in this cycle"
function say() {
  const { S, W } = cur, o = [], add = (c, x) => o.push([c, x]), E = new Set(W.ev), wt = 'var(--wt)', dp = 'var(--dp)', mem = 'var(--mem)', ou = 'var(--out)', ct = 'var(--ctl)';
  if (W.accept) add(ct, 'The controller accepts a job.');
  for (const p of W.ports) {
    if (p.who === 'kW' && (p.bank === 0 || !isO())) add(wt, `Kernel word ${(isP() || isB()) ? S.inp.k : p.addr - 192} is written${isO() ? ' to address ' + p.addr + ' of both banks' : `: bank ${p.bank}, address ${p.addr}`}.`);
    if (p.who === 'iA') add('#7f9fd8', `Image row ${W.A.row}, from column ${S.inp.col - (S.inp.col & 3)}: bank ${p.bank}, address ${p.addr}, mask ${bin(p.mask, 4)}.`);
    if (p.who === 'iB') add('#7f9fd8', `Channel B writes the tail of a row: bank ${p.bank}, address ${p.addr}, mask ${bin(p.mask, 4)}.`);
  }
  if (W.inWait) add('var(--hot)', `The input side waits: ${W.inWait === 'row' ? 'that row is not released yet' : W.inWait === 'ring' ? 'the ring slot is still in use' : W.inWait === 'bank' ? 'port 0 of that bank is read now' : 'the row tail is not written yet'}.`);
  W.fd.forEach((f, i) => { if (f.r) add(dp, `Feeder ${i} reads R${f.r.R} C${f.c.col} to C${f.c.col + 3}: bank ${f.r.bank}, port ${i >> 2}, address ${f.r.addr}.`); });
  if (W.bt) add(dp, `The bottom feeder reads row ${W.bt.R}: ${W.bt.lo !== null ? 'word 0 on port 1' : ''}${W.bt.lo !== null && W.bt.hi !== null ? ', ' : ''}${W.bt.hi !== null ? `word 1 on port ${W.bt.hi1 ? 1 : 0}` : ''}.`);
  const p = rng(8).filter(i => S.s2[i]); if (p.length) add(dp, `${p.length} pixel${p.length > 1 ? 's leave' : ' leaves'} the feeders, for array row${p.length > 1 ? 's' : ''} ${p.length > 2 ? p[0] + ' to ' + p[p.length - 1] : p.join(' and ')}.`);
  if (W.wt) add(wt, `The weights read kernel word ${W.wt.kw}: bank ${W.wt.bank}, port ${isO() ? W.wt.port : 1}, address ${W.wt.addr}.`);
  const mr = rng(8).filter(i => S.tok[i] && S.tok[i].mac); if (mr.length) add(dp, `Array row${mr.length > 1 ? 's' : ''} ${mr.length > 2 ? mr[0] + ' to ' + mr[mr.length - 1] : mr.join(' and ')} multipl${mr.length > 1 ? 'y' : 'ies'} and add${mr.length > 1 ? '' : 's'}.`);
  const dr = rng(8).filter(i => S.tok[i] && S.tok[i].drain); if (dr.length) add('var(--wt)', `Drain in row${dr.length > 1 ? 's' : ''} ${dr.join(', ')}: sums move up one row.`);
  if (isO() ? S.trv : S.A.rv[0]) add(ou, 'The top row hands 8 finished sums to the rescalers.');
  if (W.rv) add(ou, W.row.inside ? `8 pixels of output row ${W.row.r} reach the output writer.` : `Output row ${W.row.r} does not exist and is dropped.`);
  for (const [c, n] of [[W.wa, 'A'], [W.wb, 'B']]) if (c) add(ou, `Writer channel ${n}: output word ${c.w}, bank ${c.w & 1}, address ${c.w >> 1 & 127}, mask ${bin(c.m, 4)}.`);
  if (W.wr) add(ou, `The writer writes ${W.wr.who === 'wB' ? 'word B' : 'word A'}: address ${W.wr.a}, mask ${bin(W.wr.m, 4)}.`);
  if (W.osRead) add(ou, `The output side reads ${isO() ? `row ${W.osRead.r}, word ${W.osRead.w}: address ${W.osRead.addr}` : `word ${W.osRead.w}: bank ${W.osRead.bank}, address ${W.osRead.addr}`}.`);
  if (E.has('osYields')) add('var(--hot)', 'The output side must wait: the weight feeder uses port 1 of that bank.');
  if (W.transfer) add(ou, `The host takes output word ${S.sent}.`);
  if (E.has('roomWait')) add('var(--hot)', 'The next band waits for room in the output buffer.');
  if (E.has('rowsWait')) add('var(--hot)', 'The array waits for image rows to arrive.');
  if (!o.length) add('var(--s4)', 'Nothing moves in the RAMs, feeders or array.');
  $('say').innerHTML = o.map(([c, x]) => `<li style="--c:${c}">${x}</li>`).join('');
}


// ---------------------------------------------------------------- cables (wide layout only)
function cables() {
  const svg = $('cb');
  const q = id => { const e = $(id), l = e.offsetLeft, t2 = e.offsetTop, w = e.offsetWidth, h = e.offsetHeight; return { l, r: l + w, t: t2, b: t2 + h, cx: l + w / 2, cy: t2 + h / 2 }; };
  const { S, W } = cur, G = '#3a4679';
  const head = (x, y, dx, dy, c) => { const a = Math.atan2(dy, dx), s = Math.sin(a), k = Math.cos(a); return `<path d="M${x} ${y}L${x - 11 * k + 6 * s} ${y - 11 * s - 6 * k}L${x - 11 * k - 6 * s} ${y - 11 * s + 6 * k}z" fill="${c}"/>`; };
  const line = (pts, on, c, lab, lx, ly, anc = 'middle') => { const d = 'M' + pts.map(p => p.join(' ')).join('L'), [a, b] = pts.slice(-2), col = on ? c : G; return `<path d="${d}" fill="none" stroke="${col}" stroke-width="${on ? 3 : 2}" ${on ? 'stroke-dasharray="10 8" class="mv"' : ''}/>${head(b[0], b[1], b[0] - a[0], b[1] - a[1], col)}${lab ? `<text x="${lx}" y="${ly}" text-anchor="${anc}" font-size="13" style="fill:${on ? '#e4e8f7' : '#8d98c6'}">${lab}</text>` : ''}`; };
  const hi = q('bh'), k = q('bk'), i = q('bi'), rs = q('br'), w = q('bw'), p = q('bp'), a = q('ba'), o = q('bo'), s = q('bs'), ho = q('bq');
  let out = '';
  // host -> kernel area (right), host -> image RAM (over the top)
  const yk = Math.max(hi.t, k.t) + 40;
  out += line([[hi.r + 2, yk], [k.l - 2, yk]], !!(W.take && W.loadK), '#c9a3e8', 'kernel', (hi.r + k.l) / 2, yk - 9);
  const yg = hi.t - 16;
  out += line([[hi.cx, hi.t - 2], [hi.cx, yg], [i.cx, yg], [i.cx, i.t - 2]], !!(W.take && W.loadI), '#7f9fd8', 'image words', (hi.cx + i.cx) / 2, yg - 6);
  // image RAM <-> pixel feeders, kernel <-> weight feeder (vertical)
  const vv = (top, bot, x1, x2, onA, onB, cA, lA) => line([[x1, bot.t - 2], [x1, top.b + 2]], onA, cA, lA, x1 - 8, (top.b + bot.t) / 2 + 4, 'end') + line([[x2, top.b + 2], [x2, bot.t - 2]], onB, '#d46ba8', 'answer', x2 + 8, (top.b + bot.t) / 2 + 4, 'start');
  out += vv(i, p, p.cx - 30, p.cx + 30, W.fd.some(f => f.r) || !!W.bt, S.s1.some(x => x && x.data) || !!S.b1, '#45c4e6', 'ask');
  out += vv(k, w, w.cx - 30, w.cx + 30, !!W.wt, isO() ? !!S.wfl : !!(S.w1 && S.w1.data), '#c9a3e8', 'ask');
  // feeders -> array
  const px = S.s2.some(Boolean), tko = !!(S.w2 && (S.w2.mac || S.w2.sh || S.w2.drain || S.w2.load || S.w2.cap || S.w2.emit));
  out += line([[p.cx, p.b + 2], [p.cx, a.t - 2]], px, '#45c4e6', 'pixels', p.cx + 8, (p.b + a.t) / 2 + 4, 'start');
  out += line([[w.cx, w.b + 2], [w.cx, a.t - 2]], tko, '#c9a3e8', 'tokens', w.cx + 8, (w.b + a.t) / 2 + 4, 'start');
  // array -> rescalers (sums leave at the top)
  out += line([[rs.cx, a.t - 2], [rs.cx, rs.b + 2]], isO() ? !!S.trv : !!S.A.rv[0], '#5fcf8c', 'sums', rs.cx + 8, (rs.b + a.t) / 2 + 4, 'start');
  // writer -> output RAM, down the left edge
  out += line([[rs.l - 2, rs.cy], [8, rs.cy], [8, o.cy], [o.l - 2, o.cy]], !!(W.wa || W.wb || W.wr), '#5fcf8c', '', 0, 0);
  // output RAM <-> output side -> host
  const y1 = Math.max(o.t, s.t) + 40, y2 = y1 + 40, m = (o.r + s.l) / 2;
  out += line([[s.l - 2, y1], [o.r + 2, y1]], !!W.osRead, '#5fcf8c', 'read', m, y1 - 9) + line([[o.r + 2, y2], [s.l - 2, y2]], !!S.fl && !S.fl.flush, '#d46ba8', 'answer', m, y2 - 9);
  const yh = Math.max(s.t, ho.t) + 40;
  out += line([[s.r + 2, yh], [ho.l - 2, yh]], !!W.transfer, '#5fcf8c', 'words', (s.r + ho.l) / 2, yh - 9);
  svg.innerHTML = out;
}

// ---------------------------------------------------------------- player
function go(x) { x = Math.max(0, Math.min(T, Math.round(x) || 0)); if (cur && x === t + 1) { if (TR && TR.t === t) tracePush(cur.S); R.M.clock(cur.S, cur.W); cur.W = R.M.comb(cur.S); } else cur = R.at(x); t = x; draw(); }
function draw() {
  if ($('sim').hidden || !cur) return;
  let si = -1; STEPS.forEach((s, i) => { if (s[0] <= t) si = i; }); if (SI !== null && STEPS[SI] && STEPS[SI][0] === t) si = SI; const s = STEPS[si], exact = s && s[0] === t; SI = si;
  const ctx = { S: cur.S, W: cur.W, j: J[isP() ? (s && / 2\b/.test(s[1]) ? 1 : cur.S.cj) : 0], t };
  $('nk').textContent = !s ? 'Before the job' : exact ? `Step ${si + 1} of ${STEPS.length}, cycle ${t}` : `Cycle ${t}. Last step: ${si + 1}, cycle ${s[0]}`;
  $('nt').textContent = !s ? 'Nothing has started yet' : s[1];
  let txt = ''; if (s) { if (exact) { try { txt = s[2](ctx); } catch (e) { txt = ''; } s._txt = txt; } else txt = s._txt || ''; }
  $('np').textContent = !s ? 'The chip has just come out of reset.' : txt || 'Go to the step itself to read about it.'; $('np').style.opacity = exact || !s ? 1 : .62;
  const n163 = J.length === 1 && J[0].N === 16 && J[0].K === 3, cc = (window.CODEX || []).filter(c => c.d === des && (c.ev ? cur.W.ev.includes(c.ev) : n163 && c.c === t)).slice(0, 4); $('nc').innerHTML = (cc.length ? '<small>Code at work:</small>' : '') + cc.map(c => `<button data-c="${c.id}">${c.h}</button>`).join('');
  document.querySelectorAll('#list button').forEach((b, i) => { const on = i === si; if (on !== b.classList.contains('on')) { b.classList.toggle('on', on); if (on) { const l = b.closest('.ls'); l.scrollTop += b.getBoundingClientRect().top - l.getBoundingClientRect().top - l.clientHeight / 2; } } });
  blocks(); say(); cables(); if (!Z.fitted) zFit();
  const ph = R.st[t];
  $('cy').value = t; $('cyn').textContent = 'of ' + T; $('ph').textContent = Array.isArray(ph) ? `LOAD ${ph[0]} · COMPUTE ${ph[1]}` : ph; $('tl').setAttribute('aria-valuenow', t); $('tl').setAttribute('aria-valuemax', T); $('tl').querySelector('u').style.left = `calc(${t / T * 100}% - 2px)`;
  $('sp').disabled = si <= 0 && !STEPS.some(x => x[0] < t); $('sn').disabled = si >= STEPS.length - 1;
}
const halt = () => { clearInterval(tm); tm = 0; if ($('play')) $('play').textContent = 'Play'; };
let accu = 0;
const play = () => {
  if (tm) return halt(); if (t >= T) go(0); $('play').textContent = 'Pause'; accu = 0;
  tm = setInterval(() => {
    accu += +$('spd').value * .05; const n = Math.floor(accu); if (!n) return; accu -= n;
    const stopAt = $('stop').checked ? STEPS.find(x => x[0] > t) : null; let target = Math.min(T, t + n); if (stopAt && stopAt[0] <= target) target = stopAt[0];
    if (target - t > 60) { cur = R.at(target); t = target; TR = null; draw(); } else { while (t < target - 1) { if (TR && TR.t === t) tracePush(cur.S); R.M.clock(cur.S, cur.W); cur.W = R.M.comb(cur.S); t++; } go(target); }
    if (t >= T || (stopAt && t === stopAt[0])) halt();
  }, 50);
};
let SI = null;
const jump = d => { halt(); let i = SI !== null && STEPS[SI] && STEPS[SI][0] === t ? SI + d : d > 0 ? STEPS.findIndex(x => x[0] > t) : STEPS.reduce((a, x, k) => x[0] < t ? k : a, -1); if (i < 0 || i >= STEPS.length) return; SI = i; go(STEPS[i][0]); };
const nextEv = e => { halt(); const a = R.evs[e]; const n = a && a.at.find(x => x > t); go(n !== undefined ? n : T); };
function timeline() {
  const PHC = { IDLE: '#8d98c6', LOAD_KERNEL: '#c9a3e8', LOAD_IMAGE: '#d46ba8', COMPUTE: '#45c4e6', FINISH: '#5fcf8c', DONE: '#e4e8f7' }, col = p => Array.isArray(p) ? (p[1] === 'RUN' ? '#45c4e6' : p[1] === 'FLUSH' ? '#e7a83c' : p[0] === 'KERNEL' ? '#c9a3e8' : p[0] === 'IMAGE' ? '#d46ba8' : '#5fcf8c') : PHC[p];
  let h = '', a = 0; for (let i = 1; i <= R.T; i++) if (i === R.T || String(R.st[i]) !== String(R.st[a])) { h += `<div style="left:${a / R.T * 100}%;width:${(i - a) / R.T * 100}%;background:${col(R.st[a])};opacity:.75"></div>`; a = i; }
  $('tl').innerHTML = h + STEPS.map(s => `<i style="left:${s[0] / T * 100}%"></i>`).join('') + '<u></u>';
}
function drawStatic() {
  peEls = null; TR = null; $('bio').innerHTML = '';
  $('list').innerHTML = STEPS.map((s, i) => `<button data-i="${i}" data-t="${s[0]}"><b>${s[0]}</b><span>${s[1]}</span></button>`).join('');
  const evs = Object.keys(R.evs).filter(e => EVN[e]).sort((a, b) => R.evs[a].at[0] - R.evs[b].at[0]);
  $('fe').innerHTML = evs.map(e => `<option value="${e}">${EVN[e]} (${R.evs[e].n})</option>`).join('');
  const j = J[0], TB = Math.ceil(j.wout / 8), tiles = TB * TB, g = isO() ? R.M.geo[0] : null, per = isO() ? g.len0 + (j.K - 1) * g.len : j.K * P(j), useful = j.wout * j.wout * j.K * j.K, comp = X.c1 - X.c0 + 1;
  $('xst').innerHTML = `<div><span>Outputs</span> ${j.wout} × ${j.wout} = ${j.wout * j.wout}</div><div><span>Tiles</span> ${TB} bands × ${TB} = ${tiles}</div><div><span>${isO() ? 'Commands per kernel row' : 'P (K + 7 → × 4)'}</span> ${isO() ? `row 0: ${g.len0}, others: ${g.len}` : P(j)}</div><div><span>Cycles per tile${isO() ? '' : ' (K × P)'}</span> ${per}</div><div><span>Compute cycles${isP() ? ' (both jobs)' : ''}</span> ${comp}</div><div><span>Whole job${isP() ? 's' : ''}, host to host</span> ${T}</div><div><span>Useful MACs${isP() ? ' (job 1)' : ''}</span> ${useful}</div><div><span>Array utilization</span> ${(100 * J.reduce((s, x) => s + x.wout * x.wout * x.K * x.K, 0) / (comp * 64)).toFixed(1)}%</div><div><span>Edge efficiency (outputs ÷ 64·tiles)</span> ${(100 * j.wout * j.wout / (tiles * 64)).toFixed(1)}%</div>`;
  $('xcards').innerHTML = CARDS().map(([h, p]) => `<div class="card"><h3>${h}</h3><p>${p}</p></div>`).join('');
  timeline(); Z.fitted = false; $('xj2').hidden = !isP(); $('xR').disabled = CF.mode === 'sym';
}
const CARDS = () => {
  const j = J[0];
  return [
  ['Tiling', `There are Wout = N − K + 1 = ${j.wout} outputs per side. The array computes one 8 × 8 tile at a time: tiles go left to right inside a band of 8 output rows, then the next band. A tile needs an (8 + K − 1)² input block, so neighbouring blocks overlap by K − 1 pixels.`],
  ['Cost per tile', isO() ? `Kernel row 0 streams a short pause (${R.M.geo[0].s0} empty commands, which keep every read on its 4-cycle beat), 7 fill commands and K MACs, padded to ${R.M.geo[0].len0}. The other kernel rows need no fill: the shadow registers already hold their pixels, so they take only K = ${j.K} commands, padded to ${R.M.geo[0].len}. A tile takes ${R.M.geo[0].len0 + (j.K - 1) * R.M.geo[0].len} cycles, unless it waits for image rows.` : `Each kernel row streams K + 7 commands (7 fill, K MAC), padded to P = ${P(j)}, a multiple of 4. A tile takes K × P = ${j.K * P(j)} cycles whatever the data. Only K² = ${j.K * j.K} of them do useful work in each PE.`],
  ['Edge tiles', `When Wout is not a multiple of 8, the last tile column and band are partly empty. Those PEs still run (faded) and their results are not written. Here ${j.wout} outputs per side use ${Math.ceil(j.wout / 8)} tiles per side.`],
  ['Skew and drain', isO() ? 'Row i is i cycles behind row 0, which gives the diagonal wave. After the last MAC, drain tokens follow: on each drain every PE takes the sum of the PE below, so the sums move up through the acc registers. emit tells the rescalers that row 0 holds a finished output row.' : 'Row i is i cycles behind row 0, which gives the diagonal wave. At its last MAC (cycle T0 + i for row i) each PE copies its sum into res. The res registers form a chain upwards, one row per cycle, so output row i of the tile reaches the top at T0 + 2i: one output row every 2 cycles.'],
  ['Correctness check', `Every output pixel shown is what the model's rescalers handed to the output writer. It is compared with a direct convolution of the same numbers, rescaled with M = ${j.M} and s = ${j.s}. Symbols mode sets every value to 1, so each output must count exactly K² = ${j.K * j.K} terms.`]];
};
function wire() {
  const set = () => { const c = (id, lo, hi) => { const v = Math.max(lo, Math.min(hi, Math.round(+$(id).value) || lo)); $(id).value = v; return v; };
    CF.jobs[0] = { N: c('xN', 16, 64), K: c('xK', 2, 16), M: c('xM', 1, 255), s: c('xS', 0, 31) }; CF.jobs[1] = { N: c('xN2', 16, 64), K: c('xK2', 2, 16), M: CF.jobs[0].M, s: CF.jobs[0].s };
    CF.rng = +$('xR').value; CF.seed = c('xSeed', 0, 1e9); CF.mode = $('xD').value; CF.lab = $('xL').value; };
  const fill = () => { $('xN').value = CF.jobs[0].N; $('xK').value = CF.jobs[0].K; $('xM').value = CF.jobs[0].M; $('xS').value = CF.jobs[0].s; $('xN2').value = CF.jobs[1].N; $('xK2').value = CF.jobs[1].K; $('xR').value = CF.rng; $('xSeed').value = CF.seed; $('xD').value = CF.mode; $('xL').value = CF.lab; };
  fill();
  for (const id of ['xN', 'xK', 'xM', 'xS', 'xN2', 'xK2']) $(id).onchange = () => { set(); t = 0; build(); };
  for (const id of ['xR', 'xSeed', 'xD']) $(id).onchange = () => { const keep = t; set(); t = keep; build(); go(keep); };
  $('xL').onchange = () => { set(); draw(); };
  $('xRoll').onclick = () => { const keep = t; $('xSeed').value = Math.floor(Math.random() * 1e6); set(); build(); go(keep); };
  $('list').onclick = e => { const b = e.target.closest('button'); if (b) { halt(); SI = +b.dataset.i; go(+b.dataset.t); } };
  $('sn').onclick = () => jump(1); $('sp').onclick = () => jump(-1);
  $('ff').onclick = () => { const a = R.evs[$('fe').value]; if (!a) return; halt(); const n = a.at.find(x => x > t); if (n !== undefined) go(n); };
  $('fb').onclick = () => { const a = R.evs[$('fe').value]; if (!a) return; halt(); const n = a.at.filter(x => x < t).pop(); if (n !== undefined) go(n); };
  $('st').onmousemove = e => { const c = e.target.closest('canvas'); if (c && c._hit) tipFor(c, e); else $('tip').hidden = true; };
  $('st').onmouseleave = () => $('tip').hidden = true;
  $('tl').onpointerdown = $('tl').onpointermove = e => { if (e.type === 'pointerdown') $('tl').setPointerCapture(e.pointerId); else if (!e.buttons) return; const r = $('tl').getBoundingClientRect(); halt(); go((e.clientX - r.left) / r.width * T); };
  $('play').onclick = play; $('b0').onclick = () => { halt(); go(0); }; $('bb').onclick = () => { halt(); go(t - 1); }; $('bf').onclick = () => { halt(); go(t + 1); };
  $('jt').onclick = () => nextEv('tileStart'); $('jb').onclick = () => nextEv('bandStart'); $('je').onclick = () => { halt(); go(T); };
  $('cy').onchange = () => { halt(); go(+$('cy').value); }; $('spd').onchange = () => { if (tm) { halt(); play(); } };
  document.addEventListener('keydown', e => { if ($('sim').hidden || /INPUT|SELECT|BUTTON|TEXTAREA/.test(e.target.tagName)) return; const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (d) { e.preventDefault(); if (e.shiftKey) jump(d); else { halt(); go(t + d); } } else if (e.key === ' ') { e.preventDefault(); play(); } });
}
// ---------------------------------------------------------------- zoom and pan (left button drags)
const Z = { s: 1, x: 0, y: 0, fitted: false };
const zApply = () => { $('world').style.transform = `translate(${Z.x}px,${Z.y}px) scale(${Z.s})`; $('zl').textContent = Math.round(Z.s * 100) + '%'; };
const zAt = (s, cx, cy) => { s = Math.max(.2, Math.min(2.5, s)); Z.x = cx - (cx - Z.x) * s / Z.s; Z.y = cy - (cy - Z.y) * s / Z.s; Z.s = s; zApply(); };
const zFit = () => { const vp = $('vp'), w = $('world'); if (!vp.clientWidth) return; Z.s = Math.min(1, (vp.clientWidth - 16) / w.offsetWidth); Z.x = 8; Z.y = 44; zApply(); Z.fitted = true; };
function zoomWire() {
  const vp = $('vp'); let d = null, moved = false;
  vp.onwheel = e => { e.preventDefault(); const r = vp.getBoundingClientRect(); zAt(Z.s * Math.exp(-e.deltaY * .0015), e.clientX - r.left, e.clientY - r.top); };
  vp.onpointerdown = e => { if (e.button !== 0 || e.target.closest('.vpc')) return; d = { x: e.clientX, y: e.clientY, zx: Z.x, zy: Z.y, id: e.pointerId }; moved = false; };
  vp.onpointermove = e => { if (!d) return; const dx = e.clientX - d.x, dy = e.clientY - d.y; if (!moved && Math.hypot(dx, dy) < 5) return; if (!moved) { moved = true; vp.setPointerCapture(d.id); vp.classList.add('drag'); $('tip').hidden = true; } Z.x = d.zx + dx; Z.y = d.zy + dy; zApply(); };
  vp.onpointerup = vp.onpointercancel = () => { d = null; vp.classList.remove('drag'); };
  vp.addEventListener('click', e => { if (moved) { e.stopPropagation(); e.preventDefault(); moved = false; } }, true);
  const mid = () => [vp.clientWidth / 2, vp.clientHeight / 2];
  $('zi').onclick = () => zAt(Z.s * 1.25, ...mid()); $('zo').onclick = () => zAt(Z.s / 1.25, ...mid()); $('zf').onclick = zFit; $('z1').onclick = () => zAt(1, ...mid());
}
let inited = false;
return {
  init(el) { el.innerHTML = html(); wire(); zoomWire(); inited = true; },
  setDesign(d) { if (CF.des === d && R) return; CF.des = d; t = 0; if (inited) build(); },
  build, draw: () => { if (R) draw(); }, refit: () => { Z.fitted = false; }, go: x => go(x), halt, get t() { return t; }, fit: () => { if (R && !$('sim').hidden) { cables(); blocks(); } },
  ready: () => !!R, cfg: CF, evAt: e => (R && R.evs[e] ? R.evs[e].at[0] : -1),
  use(N, K) { CF.jobs[0].N = N; CF.jobs[0].K = K; $('xN').value = N; $('xK').value = K; t = 0; build(); }, get des() { return des; }
};
})();
