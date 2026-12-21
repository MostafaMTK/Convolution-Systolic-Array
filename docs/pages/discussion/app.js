{
const $ = i => document.getElementById(i), M = window.MODS, RTL = window.RTL, QA = window.QA, rng = n => [...Array(n).keys()];
const NAME = { b: 'Base-optimized', p: 'Pipelined' };
const C = { ctl: '#e7a83c', img: '#7f9fd8', wt: '#c9a3e8', dp: '#45c4e6', mem: '#d46ba8', out: '#5fcf8c' };
const COL = { controller: 'ctl', input_side: 'img', image_ram: 'mem', pixel_feeder: 'dp', bottom_feeder: 'dp', weight_feeder: 'wt', pe_array: 'dp', pe: 'dp', rescale: 'out', output_writer: 'out', out_ram: 'mem', output_side: 'out' };
const mod = i => M.find(m => m.id === i);
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const md = s => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
const ul = a => `<ul>${a.map(x => `<li>${md(x)}</li>`).join('')}</ul>`;
const key = a => `<div class="key">${a.map(([c, t]) => `<span><i style="background:${c}"></i>${t}</span>`).join('')}</div>`;
const fig = (cap, body) => `<figure class="card"><figcaption>${md(cap)}</figcaption>${body}</figure>`;

// ------------------------------------------------------------ SVG helpers
const wrap = (s, n) => { const L = ['']; for (const w of s.split(' ')) (L[L.length - 1] + ' ' + w).trim().length > n ? L.push(w) : L[L.length - 1] = (L[L.length - 1] + ' ' + w).trim(); return L; };
const txt = (x, y, s, c = '', a = 'middle') => `<text x="${x}" y="${y}" text-anchor="${a}" class="${c}">${esc(s)}</text>`;
const box = (x, y, w, h, t, sub, col, go) => {
  const A = wrap(t, Math.floor(w / 8.6)), B = sub ? wrap(sub, Math.floor(w / 7.1)) : [], H = A.length * 19 + B.length * 16, y0 = y + (h - H) / 2;
  return `<g ${go ? `class="go" data-go="${go}" tabindex="0" role="link" aria-label="Open ${esc(t)}"` : ''}><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="7" fill="#141b3a" stroke="${C[col] || '#3a4679'}" stroke-width="1.6"/>${A.map((l, i) => txt(x + w / 2, y0 + 15 + i * 19, l, 'bt')).join('')}${B.map((l, i) => txt(x + w / 2, y0 + A.length * 19 + 12 + i * 16, l, 'bs')).join('')}</g>`;
};
const arrow = (d, col = '#98a3cf', dash) => `<path d="${d}" fill="none" stroke="${col}" stroke-width="2" ${dash ? 'stroke-dasharray="5 5"' : ''} marker-end="url(#ah)"/>`;
const svg = (w, h, body, label) => `<div class="scroll"><svg viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(label)}" style="min-width:${Math.min(w, 820)}px"><defs><marker id="ah" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L8 4L0 8z" fill="context-stroke"/></marker></defs>${body}</svg></div>`;

// module diagram: neighbours left and right, the inside in the middle
function diagram(m, d) {
  const { in: I, box: B, link: L, out: O } = m[d].dia, rows = Math.max(...B.map(b => b[1])) + 1, BH = 74, GY = 34, GX = 34, CW = 152, FX = 258, FW = 3 * CW + 2 * GX + 32;
  const side = a => a.map(([n, s]) => ({ n, t: mod(n) ? mod(n).name : n, go: mod(n) && !mod(n)[d].none ? n : '', L: wrap(s, 28) })), hh = c => 30 + c.L.length * 16 + 6;
  const li = side(I), ro = side(O), sum = a => a.reduce((s, c) => s + hh(c), 0) + (a.length - 1) * 12;
  const FH = Math.max(rows * BH + (rows - 1) * GY + 62, sum(li), sum(ro)), H = FH + 8, oy = 4 + 40 + (FH - 62 - rows * BH - (rows - 1) * GY) / 2;
  const P = B.map(([c, r, , , , s = 1]) => ({ x: FX + 16 + c * (CW + GX), y: oy + r * (BH + GY), w: s * CW + (s - 1) * GX, h: BH, c, r, s }));
  let o = `<rect x="${FX}" y="4" width="${FW}" height="${FH}" rx="10" fill="#0c1228" stroke="#3a4679"/>` + txt(FX + 16, 27, m.file + '.v', 'fn', 'start');
  for (const [a, b] of L) {
    const p = P[a], q = P[b], right = q.x >= p.x + p.w, left = q.x + q.w <= p.x, mid = v => v + BH / 2;
    if (p.r === q.r) o += right ? arrow(`M${p.x + p.w} ${mid(p.y)}H${q.x - 2}`) : arrow(`M${p.x} ${mid(p.y)}H${q.x + q.w + 2}`);
    else { const dn = q.r > p.r, y1 = dn ? p.y + BH : p.y, y2 = dn ? q.y - 2 : q.y + BH + 2, x1 = right ? p.x + p.w - 30 : left ? p.x + 30 : Math.max(p.x, q.x) + Math.min(p.w, q.w) / 2, x2 = right ? q.x + 30 : left ? q.x + q.w - 30 : x1, ym = (y1 + y2) / 2; o += arrow(x1 === x2 ? `M${x1} ${y1}V${y2}` : `M${x1} ${y1}V${ym}H${x2}V${y2}`); }
  }
  o += B.map(([, , t, s, c], i) => box(P[i].x, P[i].y, P[i].w, BH, t, s, c)).join('');
  const chips = (a, x, w, inn) => { let y = 4 + (FH - sum(a)) / 2, r = ''; for (const c of a) { const h = hh(c); r += `<g ${c.go ? `class="go" data-go="${c.go}" tabindex="0" role="link" aria-label="Open ${esc(c.t)}"` : ''}><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="7" fill="#0f1530" stroke="${C[COL[c.go]] || '#3a4679'}"/>${txt(x + 12, y + 21, c.t, 'bt', 'start')}${c.L.map((l, i) => txt(x + 12, y + 40 + i * 16, l, 'sg', 'start')).join('')}</g>` + (inn ? arrow(`M${x + w} ${y + h / 2}H${FX - 2}`) : arrow(`M${FX + FW} ${y + h / 2}H${x - 2}`)); y += h + 12; } return r; };
  o += chips(li, 4, 222, 1) + chips(ro, FX + FW + 32, 222, 0);
  return svg(FX + FW + 32 + 226, H, o, `Block diagram of ${m.name}: inputs left, inside in the middle, outputs right`);
}

// top-level diagram
function topDia(d) {
  const b = d === 'b', g = (id, x, y, w, h, s, t) => box(x, y, w, h, t || mod(id).name, s, COL[id], id), a = arrow, K = C.ctl, w = C.wt, im = C.img, o = C.out;
  let s = g('controller', 130, 10, 850, 62, b ? 'job FSM + command sequencer: one command per cycle' : 'LOAD and COMPUTE stages, command sequencer, tile info');
  s += box(4, 150, 96, 70, 'Host', '32-bit words in') + box(4, 420, 96, 70, 'Host', '32-bit words out');
  s += g('input_side', 140, 145, 140, 80, 'splits kernel and image') + g('image_ram', 340, 140, 150, b ? 210 : 100, b ? '2 × 1 KB: 24-row ring + kernel' : '2 × 2 KB: whole image');
  s += g('pixel_feeder', 570, 140, 160, 70, '8, one per row') + g('weight_feeder', 570, b ? 290 : 280, 160, 66, b ? 'queue of 2 words' : 'reads when needed', 'Weight feeder');
  if (b) s += g('bottom_feeder', 570, 220, 160, 60, '8 pixels for row 7');
  s += g('pe_array', 810, 140, 170, 216, '8 × 8 PEs, output-stationary');
  s += g('rescale', 820, 415, 150, 80, '8 units: × M, >> s, clamp') + g('output_writer', 600, 415, 160, 80, b ? 'row of 8 pixels, 2 writes' : 'row of 8 pixels, 3 writes') + g('out_ram', 370, 410, 170, 90, b ? '1 KB: 16 output rows' : '2 × 1 KB: output ring + 2 kernels') + g('output_side', 160, 415, 150, 80, b ? 'packs rows, 1 word per cycle' : 'job queue, done per job');
  s += a('M100 185H138', im) + a('M280 185H338', im) + a('M490 175H568', im) + a('M730 175H808', im);
  s += b ? a('M490 250H568', im) + a('M730 250H808', im) + a('M490 325H568', w) + a('M730 325H808', w) + txt(310, 176, 'data', 'lb') + txt(529, 316, 'weights', 'lb')
         : a('M210 225V385H420V408', w) + a('M500 410V313H568', w) + a('M730 313H808', w) + txt(315, 377, 'kernel of the next job', 'lb') + txt(532, 304, 'weights', 'lb') + txt(310, 176, 'image', 'lb');
  s += txt(529, 166, 'pixels', 'lb') + a('M895 356V413', o) + txt(932, 389, 'sums', 'lb') + a('M820 455H762', o) + a('M600 455H542', o) + a('M370 455H312', o) + a('M160 455H102', o);
  s += a('M210 72V143', K, 1) + a('M650 72V138', K, 1) + a('M770 72V' + (b ? 340 : 335) + 'H732', K, 1) + txt(706, 110, 'pixel part', 'lb') + txt(820, 110, 'token part', 'lb') + txt(246, 110, 'phase', 'lb');
  return svg(992, 505, s, 'Top-level block diagram of the ' + NAME[d] + ' design') + key([[im, 'pixels'], [w, 'weights'], [o, 'results'], [K, 'commands (dashed)'], [C.mem, 'SRAM']]) + '<p class="n">Click a block to open its tab.</p>';
}

// ------------------------------------------------------------ figures
// spans [first, last + 1] of load, compute, send for three N 16 K 3 jobs, read from the cycle model of the lesson page
const TL = { b: [[[5, 84], [209, 288], [413, 492]], [[47, 179], [251, 383], [455, 587]], [[126, 206], [330, 410], [534, 614]]], p: [[[5, 73], [76, 268], [271, 464]], [[75, 238], [271, 434], [467, 630]], [[169, 283], [365, 478], [561, 674]]] };
const timeline = d => `<div class="tl" role="img" aria-label="Timeline of three jobs">${['Load', 'Compute', 'Send'].map((n, l) => `<div><span>${n}</span><i>${TL[d][l].map(([a, b], j) => `<u class="j${j}" style="left:${a / 6.8}%;width:${(b - a) / 6.8}%">${j + 1}</u>`).join('')}</i></div>`).join('')}</div>`;
const cells = a => `<div class="cells">${a.map(([n, l]) => `<div><span>${n}</span><p>${l.map(([t, c]) => `<i class="${c || ''}">${t}</i>`).join('')}</p></div>`).join('')}</div>`;
const strip = (rows, n) => `<div class="cm">${rows.map((r, u) => `<div><span>u = ${u}</span><p style="grid-template-columns:repeat(${n},minmax(0,1fr))">${[...r].map(c => `<i class="${{ f: 'kf', m: 'km', l: 'kl', '.': 'kn' }[c]}"></i>`).join('')}</p></div>`).join('')}</div>`;
const CK = key([[C.ctl, 'fill (shift)'], [C.dp, 'shift + MAC'], [C.out, 'load + MAC'], ['#26315f', 'empty']]);
const map = (n, reg, t) => `<div class="mm"><b>${t}</b><div>${rng(n).map(() => `<div class="mac">${reg.map(([w, c]) => `<i style="height:${w * .42}px;background:${C[c] || '#1a2348'}"></i>`).join('')}</div>`).join('')}<div class="lab">${reg.map(([w, , l]) => `<span style="height:${w * .42}px">${l}</span>`).join('')}</div></div></div>`;
const skew = o => `<div class="scroll"><table class="sk"><thead><tr><th>cycle</th>${rng(12).map(c => `<th>${c}</th>`).join('')}</tr></thead>${rng(8).map(f => `<tr><th>feeder ${f}</th>${rng(12).map(c => { const a = c >= f + o && (c - f - o) % 4 === 0; return `<td class="${a ? 'p' + (f >> 2) : ''}">${a ? 'read' : ''}</td>`; }).join('')}</tr>`).join('')}</table></div>` + key([[C.ctl, 'port 0'], [C.dp, 'port 1']]);
const grid = b => {
  let s = ''; const X = j => 150 + j * 62, Y = i => 74 + i * 46;
  for (const i of rng(8)) for (const j of rng(8)) s += `<rect x="${X(j)}" y="${Y(i)}" width="46" height="32" rx="5" fill="#141b3a" stroke="#45c4e6" stroke-width="${i && i < 7 && j < 7 ? 1 : 1.8}"/>${txt(X(j) + 23, Y(i) + 21, i + ',' + j, 'pe')}` + (j < 7 ? arrow(`M${X(j + 1)} ${Y(i) + 16}H${X(j) + 48}`, C.img) : arrow(`M${X(7) + 78} ${Y(i) + 16}H${X(7) + 48}`, C.img)) + (i < 7 ? arrow(`M${X(j) + 12} ${Y(i) + 32}V${Y(i + 1) - 1}`, C.wt) + arrow(`M${X(j) + 35} ${Y(i + 1)}V${Y(i) + 33}`, C.out) : '');
  for (const j of rng(8)) s += arrow(`M${X(j) + 12} 44V72`, C.wt) + arrow(`M${X(j) + 35} 74V46`, C.out) + (b ? arrow(`M${X(j) + 23} ${Y(8) + 8}V${Y(7) + 34}`, C.img) : '');
  s += txt(138, 34, 'weight + control bits, down', 'lw', 'start') + txt(646, 34, 'finished sums, up', 'lo', 'end') + txt(X(7) + 84, Y(3) + 14, 'pixels from 8', 'li', 'start') + txt(X(7) + 84, Y(3) + 32, 'feeders, left', 'li', 'start') + txt(138, Y(0) + 21, 'row 0: now', 'lb', 'end') + txt(138, Y(1) + 21, 'row 1: +1 cycle', 'lb', 'end') + txt(138, Y(7) + 21, 'row 7: +7 cycles', 'lb', 'end') + (b ? txt(395, Y(8) + 26, 'next window from the bottom feeder (row 7), and from the PE below (other rows)', 'li') : '');
  return svg(780, b ? 480 : 450, s, 'The 8 by 8 PE array');
};
const FIG = {
  cmdB: d => fig("Commands of one tile, K = 3. One box is one cycle: 20 + 4 + 4 = **28 cycles**. The first 9 empty boxes give the last tile's sums time to leave.", strip(['.........fffffffmmm.', 'lmm.', 'lmm.'], 20) + CK),
  cmdP: d => fig("Commands of one tile, K = 3. One box is one cycle: 3 × 12 = **36 cycles**. Every kernel row fills 7 pixels, and 2 empty boxes round it up to 12.", strip(['fffffffmmm..', 'fffffffmmm..', 'fffffffmmm..'], 20) + CK),
  realign: d => fig("The realigner with N = 17. Word 4 of the stream holds the last pixel of row 0 and the first three of row 1.", cells([['word 4 arrives', [['p16', 'img'], ['p17', 'wt'], ['p18', 'wt'], ['p19', 'wt']]], ['write now, row 0', [['p16', 'img'], ['–'], ['–'], ['–']]], ['keep in hold', [['p17', 'wt'], ['p18', 'wt'], ['p19', 'wt']]], ['word 5 arrives', [['p20', 'wt'], ['p21', 'wt'], ['p22', 'wt'], ['p23', 'wt']]], ['write now, row 1', [['p17', 'wt'], ['p18', 'wt'], ['p19', 'wt'], ['p20', 'wt']]], ['keep in hold', [['p21', 'wt'], ['p22', 'wt'], ['p23', 'wt']]]]) + key([[C.img, 'row 0'], [C.wt, 'row 1']])),
  mapB: d => fig("What each bank holds, drawn to scale. Numbers are word addresses.", map(2, [[192, 'img', '0–191: 12 image rows'], [64, 'wt', '192–255: kernel (same in both)']], 'Bank 0: even rows. Bank 1: odd rows.')),
  mapP: d => fig("What each bank holds, drawn to scale. Numbers are word addresses.", map(2, [[512, 'img', '0–511: 32 image rows']], 'Bank 0: even rows. Bank 1: odd rows.')),
  skewB: d => fig("Who reads in which cycle, while kernel row 0 fills. Cycle 0 is a multiple of 4. In every cycle at most two feeders read, one on each port.", skew(1)),
  skewP: d => fig("Who reads in which cycle. Cycle 0 is the start of a kernel row. In every cycle at most two feeders read, one on each port.", skew(0)),
  copy: d => fig("The same 8 pixels, reused. At the start of kernel row u + 1, array row i needs what array row i + 1 had at the start of row u.", cells([['array row 6, now', rng(8).map(x => ['R6 C' + x, 'img'])], ['array row 7, now', rng(8).map(x => ['R7 C' + x, 'dp'])], ['bottom feeder', rng(8).map(x => ['R8 C' + x, 'out'])], ['array row 6, next', rng(8).map(x => ['R7 C' + x, 'dp'])], ['array row 7, next', rng(8).map(x => ['R8 C' + x, 'out'])]]) + '<p class="n">Example with r0 = 0, c0 = 0, u = 0.</p>'),
  copyP: d => fig("One tile with K = 3 in this design: 7 fill cycles in every kernel row.", strip(['fffffffmmm..', 'fffffffmmm..', 'fffffffmmm..'], 20) + CK),
  queue: d => fig("The queue while a word is used up. A new word is fetched early, so `head` never waits.", cells([['weights in use', [['w0', 'wt'], ['w1', 'wt'], ['w2', 'wt'], ['w3', 'wt'], ['w4', 'out'], ['w5', 'out'], ['w6', 'out'], ['w7', 'out']]], ['head', [['word 0', 'wt'], ['word 0', 'wt'], ['word 0', 'wt'], ['word 0', 'wt'], ['word 1', 'out'], ['word 1', 'out'], ['word 1', 'out'], ['word 1', 'out']]], ['next', [['word 1', 'out'], ['word 1', 'out'], ['word 1', 'out'], ['word 1', 'out'], ['–'], ['word 2', 'dp'], ['word 2', 'dp'], ['word 2', 'dp']]]]) + '<p class="n">Simplified: one MAC every cycle, and a free port at once.</p>'),
  slots: d => fig("The two kernel slots in the output RAM. Jobs use them in turn.", cells([['job 1', [['slot 0: 128–159', 'wt']]], ['job 2', [['slot 1: 160–191', 'img']]], ['job 3', [['slot 0: 128–159', 'wt']]]])),
  mac: d => fig("One output pixel with K = 2. One MAC per cycle; on the first one the sum starts again.", `<div class="scroll"><table class="tb"><tr><th>MAC</th><th>x (pixel)</th><th>w (weight)</th><th>x × w</th><th>acc after it</th></tr><tr><td>1, first = 1</td><td>1</td><td>1</td><td>1</td><td>0 + 1 = 1</td></tr><tr><td>2</td><td>2</td><td>2</td><td>4</td><td>1 + 4 = 5</td></tr><tr><td>3</td><td>4</td><td>0</td><td>0</td><td>5 + 0 = 5</td></tr><tr><td>4, last</td><td>1</td><td>1</td><td>1</td><td>5 + 1 = <b>6</b></td></tr></table></div><p class="n">These are the numbers of the example in the handout.</p>`),
  gridB: d => fig("The array: three kinds of data, three directions, only between neighbours.", grid(1)),
  gridP: d => fig("The array: three kinds of data, three directions, only between neighbours. Finished sums travel in their own registers.", grid(0)),
  round: d => fig("The three examples of the handout.", `<div class="scroll"><table class="tb"><tr><th>acc</th><th>M</th><th>s</th><th>acc × M</th><th>+ half</th><th>>> s</th><th>output</th></tr><tr><td>1,000</td><td>77</td><td>9</td><td>77,000</td><td>77,256</td><td>150</td><td><b>150</b></td></tr><tr><td>6</td><td>3</td><td>2</td><td>18</td><td>20</td><td>5 (4.5 goes up)</td><td><b>5</b></td></tr><tr><td>4,000</td><td>77</td><td>9</td><td>308,000</td><td>308,256</td><td>602</td><td><b>255</b> (clamped)</td></tr></table></div>`.replace('<th>>>', '<th>&gt;&gt;')),
  wordsB: d => fig("Output row 1, columns 0 to 7, when the output is 14 pixels wide: always 2 words.", cells([['address 16, now', [['c0', 'out'], ['c1', 'out'], ['c2', 'out'], ['c3', 'out']]], ['address 17, next', [['c4', 'out'], ['c5', 'out'], ['c6', 'out'], ['c7', 'out']]]])),
  wordsP: d => fig("Output row 1, columns 0 to 7, when the output is 14 pixels wide. It starts at q = 14, so it touches 3 words.", cells([['word 3, channel A', [['row 0'], ['row 0'], ['c0', 'out'], ['c1', 'out']]], ['word 4, channel B', [['c2', 'out'], ['c3', 'out'], ['c4', 'out'], ['c5', 'out']]], ['word 5, next cycle', [['c6', 'out'], ['c7', 'out'], ['later'], ['later']]]])),
  mapOB: d => fig("The macro, drawn to scale. Numbers are word addresses.", map(1, [[128, 'out', '0–127: rows of one band'], [128, 'dp', '128–255: rows of the other band']], 'One 1 KB macro')),
  mapOP: d => fig("What each bank holds, drawn to scale. Numbers are word addresses.", map(2, [[128, 'out', '0–127: output ring, 256 words in total'], [32, 'wt', '128–159: kernel slot 0'], [32, 'img', '160–191: kernel slot 1'], [64, '', '192–255: empty']], 'Bank 0: even words. Bank 1: odd words.')),
  pack: d => fig("The packer with output rows of 14 pixels. Row 0 ends in the middle of a word, and row 1 fills the rest.", cells([['read: end of row 0', [['c12', 'out'], ['c13', 'out'], ['–'], ['–']]], ['hold', [['c12', 'out'], ['c13', 'out']]], ['read: start of row 1', [['c0', 'dp'], ['c1', 'dp'], ['c2', 'dp'], ['c3', 'dp']]], ['word sent', [['c12', 'out'], ['c13', 'out'], ['c0', 'dp'], ['c1', 'dp']]], ['hold', [['c2', 'dp'], ['c3', 'dp']]]]) + key([[C.out, 'row 0'], [C.dp, 'row 1']])),
  queueP: d => fig("Two jobs in the ring. Both have 14 × 14 outputs: 49 words each. The queue knows only where each job ends.", cells([['words', [['job 1: words 0–48', 'img'], ['job 2: words 49–97', 'wt']]], ['queue entries', [['end = 49', 'img'], ['end = 98', 'wt']]]])),
};

// ------------------------------------------------------------ code
const KW = /\b(module|endmodule|input|output|wire|reg|assign|always|begin|end|if|else|case|endcase|for|generate|endgenerate|genvar|posedge|negedge|or|parameter|localparam|integer|default)\b/g;
const hl = l => { const i = l.indexOf('//'), c = i < 0 ? l : l.slice(0, i), r = i < 0 ? '' : l.slice(i); return esc(c).replace(/\b(\d+'[bdh][0-9a-fA-F_]+)/g, '<s>$1</s>').replace(KW, '<em>$1</em>') + (r ? `<q>${esc(r)}</q>` : ''); };
const lines = (L, from) => L.map((l, i) => `<u>${from + i}</u>${hl(l)}`).join('\n');
const path = (m, d) => (d === 'p' && m.file !== 'rescale' ? 'rtl/overlapped/' : 'rtl/') + m.file + '.v';
function code(m, d) {
  const src = RTL[d][m.file].split('\n');
  return `<h3 class="sec">The code <span>${path(m, d)}</span></h3>` + m[d].code.map(([a, n, t, x]) => {
    const i = src.findIndex(l => l.includes(a)); let L = src.slice(i, i + n); const cut = Math.min(...L.filter(l => l.trim()).map(l => l.search(/\S/))); L = L.map(l => l.slice(cut));
    return `<article class="ck"><pre>${lines(L, i + 1)}</pre><div><h4>${esc(t)}</h4><p>${md(x)}</p></div></article>`;
  }).join('') + `<details class="full"><summary>Full file: ${path(m, d)} (${src.length} lines)</summary><pre data-src="${m.file}"></pre></details>`;
}

// ------------------------------------------------------------ views
let des = 'b', tab = 'top';
const qcount = (id, d) => QA.filter(q => q.m === id && q.d.includes(d)).length;
function qa(q, open) { return `<details ${open ? 'open' : ''}><summary><span>${md(q.q)}</span>${q.hot ? '<em>very likely</em>' : ''}</summary><div><p>${md(q.a)}</p>${q.x ? `<p class="push"><b>If they push:</b> ${md(q.x)}</p>` : ''}${q.m ? `<button data-go="${q.m}">Open ${esc(mod(q.m).name)}</button>` : ''}</div></details>`; }
function module(m) {
  const v = m[des], o = mod(m.id)[des === 'b' ? 'p' : 'b'];
  const qs = QA.filter(q => q.m === m.id && q.d.includes(des));
  const ask = qs.length ? `<h3 class="sec">Questions about this part</h3><div class="card qa">${qs.map(q => qa(q)).join('')}</div>` : '';
  if (v.none) return `<h2>${m.name}</h2><p class="lead">${md(v.none)}</p>${FIG[v.fig](des)}<section class="card"><h3>Remember</h3>${ul(v.remember)}</section>`;
  if (m.id === 'top') return `<h2>${NAME[des]}: top level</h2><p class="lead">${md(v.one)}</p>
    <figure class="card">${topDia(des)}</figure>
    <div class="two"><section class="card"><h3>One job, step by step</h3><ol class="steps">${v.flow.map(([g, t]) => `<li><p>${md(t)}</p><button data-go="${g}">${mod(g).name}</button></li>`).join('')}</ol></section>
    <div><section class="card"><h3>Numbers to know</h3><table class="tb">${v.key.map(([a, b]) => `<tr><td>${a}</td><td><b>${b}</b></td></tr>`).join('')}</table><p class="n">From the submitted final run and <code>docs/design.md</code>${des === 'p' ? '. “First design” is the team\'s first version, which this one extends.' : '.'}</p></section>
    <section class="card"><h3>Remember</h3>${ul(v.remember)}</section></div></div>
    ${fig(des === 'b' ? "Three jobs in a row (N = 16, K = 3). Load and Compute of **one** job overlap. Different jobs never do." : "Three jobs in a row (N = 16, K = 3). Job 2 loads while job 1 computes, and job 1 is sent while job 2 computes.", timeline(des))}
    <section class="card"><h3>The two designs side by side</h3><div class="scroll"><table class="tb cmp"><tr><th></th><th>Base-optimized</th><th>Pipelined</th></tr>${[['Role', 'The graded design', 'The bonus: overlapped jobs'], ['Built on', 'Our first design, optimized', 'Our first design, plus job overlap'], ['Jobs inside at once', '1', 'Up to 3'], ['Image RAM', '2 × 1 KB, ring of 24 rows', '2 × 2 KB, all 64 rows'], ['Kernel', 'Image RAM, a copy in each bank', 'Output RAM, 2 slots'], ['Output RAM', '1 × 1 KB, one slot per row', '2 × 1 KB, packed ring'], ['Next kernel row', 'Copy from the PE below', 'Fill 7 pixels again'], ['Results leave through', 'The accumulators', 'Separate result registers'], ['Cycles per tile (K = 3 / 16)', '28 / 272', '36 / 384'], ['Reference batch', '15,763 cycles', '22,347 cycles']].map(r => `<tr>${r.map((c, i) => `<td>${i ? c : `<b>${c}</b>`}</td>`).join('')}</tr>`).join('')}</table></div></section>
    ${code(m, des)}${ask}`;
  return `<h2>${m.name}</h2><p class="lead">${md(v.one)}</p><figure class="card">${diagram(m, des)}</figure>
    <div class="two"><section class="card"><h3>How it works</h3>${ul(v.how)}</section><div><section class="card"><h3>Remember</h3>${ul(v.remember)}</section><section class="card vs"><h3>In the other design</h3><p>${md(v.vs)}</p></section></div></div>
    ${FIG[v.fig](des)}${code(m, des)}${ask}`;
}
const TOP = ['Architecture', 'Compute core', 'Memory', 'Control', 'Streams and jobs', 'Rescale', 'PPA and flow', 'Verification', 'Bonus', 'Weak points'];
let qt = 'All', qs = '', hot = false;
function questions() {
  return `<h2>Questions the TA may ask</h2><p class="lead">These follow the handout, the FAQ, our design document and the code. Nobody can know the real questions. Try to answer aloud first, then open the answer.</p>
    <div class="qbar"><input id="qs" type="search" placeholder="Search questions" aria-label="Search questions" value="${esc(qs)}"><select id="qt" aria-label="Topic">${['All', ...TOP].map(t => `<option ${t === qt ? 'selected' : ''}>${t}</option>`).join('')}</select><label><input type="checkbox" id="qh" ${hot ? 'checked' : ''}>Very likely only</label><button id="qr">Ask me one</button><button id="qo">Open all</button></div><p class="n" id="qn"></p><div id="ql"></div>`;
}
const shown = () => QA.filter(q => q.d.includes(des) && (qt === 'All' || q.t === qt) && (!hot || q.hot) && (!qs || (q.q + q.a + (q.x || '')).toLowerCase().includes(qs.toLowerCase())));
function drawQ() { const S = shown(); $('qn').textContent = `${S.length} questions for ${NAME[des]}.`; $('ql').innerHTML = TOP.filter(t => S.some(q => q.t === t)).map(t => `<section class="card qa"><h3>${t}</h3>${S.filter(q => q.t === t).map(q => qa(q)).join('')}</section>`).join('') || '<p>No question matches. Clear the search or choose another topic.</p>'; $('qo').textContent = 'Open all'; }
function render(keep) {
  $('nav').innerHTML = [...M.map(m => [m.id, m.name]), ['questions', 'Questions']].map(([i, n]) => `<button data-v="${i}" aria-current="${i === tab ? 'page' : 'false'}" class="${mod(i) && mod(i)[des].none ? 'off' : ''}">${n}</button>`).join('');
  $('des').value = des; const E = $('main');
  E.innerHTML = tab === 'questions' ? questions() : module(mod(tab));
  if (tab === 'questions') drawQ();
  const n = document.querySelector('#nav [aria-current=page]'); $('nav').scrollLeft = n.offsetLeft - $('nav').clientWidth / 2 + 40;
  if (!keep) scrollTo(0, 0);
}
const go = t => { tab = t; const h = '#' + t.replace(/_/g, '-') + '-' + (des === 'b' ? 'optimized' : 'pipelined'); if (location.hash !== h) history.replaceState(null, '', h); render(); };
const route = () => { const h = location.hash.slice(1); des = /pipelined$/.test(h) ? 'p' : 'b'; const t = h.replace(/-(optimized|pipelined)$/, '').replace(/-/g, '_'); tab = t === 'questions' || mod(t) ? t : 'top'; render(); };
document.addEventListener('click', e => {
  const g = e.target.closest('[data-go]'), v = e.target.closest('[data-v]');
  if (v) go(v.dataset.v); else if (g) go(g.dataset.go);
  else if (e.target.id === 'qo') { const open = e.target.textContent === 'Open all'; document.querySelectorAll('#ql details').forEach(d => { d.open = open; }); e.target.textContent = open ? 'Close all' : 'Open all'; }
  else if (e.target.id === 'qr') { const D = [...document.querySelectorAll('#ql details')]; if (!D.length) return; D.forEach(d => { d.open = false; d.classList.remove('pick'); }); const d = D[Math.floor(Math.random() * D.length)]; d.classList.add('pick'); d.scrollIntoView({ block: 'center' }); d.querySelector('summary').focus({ preventScroll: true }); }
});
document.addEventListener('keydown', e => { const g = e.target.closest && e.target.closest('g[data-go]'); if (g && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); go(g.dataset.go); } });
document.addEventListener('input', e => { if (e.target.id === 'qs') { qs = e.target.value; drawQ(); } });
document.addEventListener('change', e => { if (e.target.id === 'qt') { qt = e.target.value; drawQ(); } if (e.target.id === 'qh') { hot = e.target.checked; drawQ(); } });
document.addEventListener('toggle', e => { const p = e.target.open && e.target.querySelector && e.target.querySelector('pre[data-src]'); if (p && !p.firstChild) p.innerHTML = lines(RTL[des][p.dataset.src].split('\n'), 1); }, true);
$('des').onchange = e => { des = e.target.value; go(tab); };
addEventListener('hashchange', route); route();
}
