{
const $ = id => document.getElementById(id), M = FeederModels, { SC, EV, D, order } = FEED, dec = M.dec;
const KV = ['', 'pix', 'ker', 'out', 'ps', 'ps', 'ps', 'ps'];
const kindOf = w => /^f\d|^bt|^i[AB]/.test(w) ? 'pix' : /^wt|^kW/.test(w) ? 'ker' : /^p[sw]/.test(w) ? 'ps' : 'out';
const isW = w => /^(iA|iB|kW|wA|wB|w\d|pw)$/.test(w);
const LBL = { bt: 'bot', wt: 'wt', os: 'out', iA: 'img', iB: 'tail', kW: 'ker', wA: 'A', wB: 'B', ps: 'ps', pw: 'park' };
const lab = w => LBL[w] || (/^w\d/.test(w) ? 'S' + w[1] : w);
const OSD = d => d === 'base' || d === 'pipe' || d === 'bopt';
let des = 'base', sc = 'p1', R = null, t = 0, cur = null, timer = 0, col = {}, pinned = null;
const custom = { n: 'Your own job', d: '', jobs: [{ N: 20, K: 5 }] };
const cfgOf = s => s === 'custom' ? custom : SC[s];
const colors = () => { const s = document.createElement('i'); document.body.append(s); for (const k of ['pix', 'ker', 'out', 'ps', 'ink', 'mut', 'line', 'cell', 'bg', 'pane', 'bad']) { s.style.color = `var(--${k})`; col[k] = getComputedStyle(s).color; } s.remove(); };
const cv = (c, h) => { const w = c.clientWidth, r = window.devicePixelRatio || 1; if (h) c.style.height = h + 'px'; const H = h || c.clientHeight; if (c.width !== Math.round(w * r) || c.height !== Math.round(H * r)) { c.width = Math.round(w * r); c.height = Math.round(H * r); } const g = c.getContext('2d'); g.setTransform(r, 0, 0, r, 0, 0); g.clearRect(0, 0, w, H); return [g, w, H]; };
const laneName = ([m, b, p]) => (m === 'img' ? 'Image' : 'Output') + (R.M.lanes.some(l => l[0] === m && l[1] === 1) ? ' b' + b : '') + ' p' + p;

// ---------------------------------------------------------------- run / seek
function load(s, at, pin) {
  stop(); sc = s; const c = cfgOf(s); $('sc').value = s; $('cust').classList.toggle('on', s === 'custom');
  R = M.run(des, c); cur = null;
  const ks = Object.keys(EV).filter(k => R.evs[k]); const old = $('evs').value;
  $('evs').innerHTML = ks.map(k => `<option value="${k}">${EV[k]} (${R.evs[k].n})</option>`).join(''); $('evs').value = ks.includes(old) ? old : ks.includes('twoReads') ? 'twoReads' : ks[0];
  ovc = null; setPin(pin); go(at === undefined ? (OSD(des) ? R.evs.twoReads.at[0] : R.evs.readB.at[0]) : at);
}
function go(x) {
  x = Math.max(0, Math.min(R.T - 1, Math.round(x) || 0));
  if (cur && x === t + 1) { R.M.clock(cur.S, cur.W); cur.W = R.M.comb(cur.S); } else cur = R.at(x);
  t = x; draw();
}
const stop = () => { clearInterval(timer); timer = 0; $('play').textContent = 'Play'; };
const play = () => { if (timer) return stop(); $('play').textContent = 'Pause'; timer = setInterval(() => t >= R.T - 1 ? stop() : go(t + 1), 1000 / +$('spd').value); };
function setPin(p) { pinned = p; $('pin').classList.toggle('on', !!p); if (p) $('pinT').innerHTML = `<b>${p[0]}</b> ${p[1]}`; }

// ---------------------------------------------------------------- canvases
let ovc = null;
function overview() {
  const L = R.M.lanes, [g, w, H] = cv($('ov'), L.length * 15 + 4), x0 = 92, W = w - x0, key = w + '|' + des + sc + col.ink;
  if (!ovc || ovc.key !== key) {
    const o = document.createElement('canvas'), r = window.devicePixelRatio || 1; o.width = w * r; o.height = H * r; const q = o.getContext('2d'); q.scale(r, r);
    q.font = '12px "IBM Plex Mono",monospace'; q.textBaseline = 'middle';
    L.forEach((l, i) => {
      q.fillStyle = col.mut; q.fillText(laneName(l), 0, i * 15 + 10); q.fillStyle = col.cell; q.fillRect(x0, i * 15 + 4, W, 12);
      const U = R.use[i], n = Math.ceil(W); for (let p = 0; p < n; p++) {
        const a = Math.floor(p * R.T / W), b = Math.max(a + 1, Math.floor((p + 1) * R.T / W)); const c = {}; let tot = 0;
        for (let k = a; k < b && k < R.T; k++) if (U[k]) { const z = kindOf(U[k]); c[z] = (c[z] || 0) + 1; tot++; }
        if (tot) { const z = Object.keys(c).sort((x, y) => c[y] - c[x])[0]; q.globalAlpha = .35 + .65 * tot / (b - a); q.fillStyle = col[z]; q.fillRect(x0 + p, i * 15 + 4, 1.2, 12); q.globalAlpha = 1; }
      }
    }); ovc = { key, o };
  }
  g.drawImage(ovc.o, 0, 0, w, H); const x = x0 + (t + .5) * W / R.T; g.fillStyle = col.ink; g.fillRect(x - 1, 0, 2, H);
}
function lanes() {
  const L = R.M.lanes, rh = 22, [g, w] = cv($('lanes'), L.length * rh + 18), x0 = 92, n = Math.max(7, Math.floor((w - x0) / 38)) | 1, cw = (w - x0) / n, a = t - (n >> 1);
  g.textBaseline = 'middle'; g.textAlign = 'center';
  for (let k = 0; k < n; k++) {
    const c = a + k, x = x0 + k * cw; if (c < 0 || c >= R.T) continue;
    if (c === t) { g.fillStyle = '#ffe14a'; g.fillRect(x, 0, cw, L.length * rh + 18); }
    g.fillStyle = c === t ? '#15171a' : col.mut; g.font = (c === t ? '600 ' : '') + '12px "IBM Plex Mono",monospace'; if (c === t || (c - t) % 2 === 0) g.fillText(c, x + cw / 2, 8);
    L.forEach((l, i) => {
      const u = R.use[i][c], y = 18 + i * rh; g.fillStyle = col.cell; g.fillRect(x + 1.5, y, cw - 3, rh - 3);
      if (!u) return; const z = col[kindOf(u)], wr = isW(u); g.fillStyle = z; if (wr) g.fillRect(x + 1.5, y, cw - 3, rh - 3); else { g.strokeStyle = z; g.lineWidth = 2; g.strokeRect(x + 2.5, y + 1, cw - 5, rh - 5); }
      g.fillStyle = wr ? col.bg : z; g.font = '600 12.5px "IBM Plex Mono",monospace'; g.fillText(lab(u), x + cw / 2, y + rh / 2 - 1);
    });
  }
  g.textAlign = 'left'; g.font = '12.5px "IBM Plex Mono",monospace'; L.forEach((l, i) => { g.fillStyle = col.ink; g.fillText(laneName(l), 0, 18 + i * rh + rh / 2 - 1); });
}
const hit = {};
function memory(id, banks, name) {
  const full = banks[0].length / 64, rows = full > 16 ? Math.ceil(Math.max(...R.M.J.map(j => j.N)) / 2) : full, nb = banks.length, c = $(id), narrow = c.clientWidth < 360 && nb > 1, rh = rows > 16 ? 13 : 15;
  const [g, w, H] = cv(c, rows * rh + 22), gap = 16, bw = (w - gap * (nb - 1)) / nb, lx = 34; hit[id] = { rows, nb, bw, gap, lx, rh, name };
  g.textBaseline = 'middle'; const S = cur.S, job = OSD(des) && des !== 'bopt' ? S.cj : S.cj;
  banks.forEach((mem, b) => {
    const X = b * (bw + gap); g.textAlign = 'left'; g.font = '600 12.5px "IBM Plex Mono",monospace'; g.fillStyle = col.ink; g.fillText(nb > 1 ? `bank ${b}` : 'one macro', X, 7);
    const cw = (bw - lx) / 64;
    for (let r = 0; r < rows; r++) {
      const y = 18 + r * rh; let first = null;
      g.fillStyle = col.cell; g.fillRect(X + lx, y, bw - lx, rh - 1.5);
      for (let k = 0; k < 64; k++) {
        const d = dec(mem[r * 64 + k]); if (!d || d.kind === 15) continue; if (!first) first = d;
        const z = KV[d.kind]; let al = .62; if (d.kind === 1) al = d.job !== job ? .22 : (d.a >> 3) % 2 ? .78 : .5; if (d.kind === 3) al = (d.a >> 3) % 2 ? .78 : .5; if (d.kind > 3) al = .35 + .2 * (d.kind - 4);
        g.globalAlpha = al; g.fillStyle = col[z]; g.fillRect(X + lx + k * cw, y, cw + .3, rh - 1.5); g.globalAlpha = 1;
      }
      if (rows <= 16 || r % 2 === 0 || first) { g.fillStyle = first ? col[KV[first.kind]] : col.mut; g.font = '11.5px "IBM Plex Mono",monospace'; const tx = first && first.kind === 1 ? 'R' + first.a : String(r * 16); g.fillText(tx, X, y + rh / 2 - 1); }
    }
    const mk = id === 'im' ? 'img' : 'out';
    for (const p of cur.W.ports) if (p.mem === mk && p.bank === b) {
      const x = X + lx + (p.addr % 16) * 4 * cw, y = 18 + (p.addr >> 4) * rh, z = col[kindOf(p.who)], wr = p.rw === 'w'; g.strokeStyle = col.ink; g.lineWidth = 2; g.strokeRect(x - 1, y - 1.5, 4 * cw + 2, rh + 1.5);
      const s = (wr ? '▼' : '▲') + lab(p.who); g.font = '600 12.5px "IBM Plex Mono",monospace'; const tw = g.measureText(s).width + 8, tx = x + 4 * cw + 3 + tw > X + bw ? x - tw - 3 : x + 4 * cw + 3; g.fillStyle = z; g.fillRect(tx, y - 3, tw, 16); g.fillStyle = col.bg; g.fillText(s, tx + 4, y + 5.5);
    }
  });
}
function hover(id, e) {
  const h = hit[id], r = $(id).getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, b = Math.floor(x / (h.bw + h.gap)), k = Math.floor((x - b * (h.bw + h.gap) - h.lx) / ((h.bw - h.lx) / 16)), row = Math.floor((y - 18) / h.rh);
  if (b < 0 || b >= h.nb || k < 0 || k > 15 || row < 0 || row >= h.rows) return; const a = row * 16 + k, mem = cur.S[id === 'im' ? 'img' : 'out'][b], d = [0, 1, 2, 3].map(l => mem[a * 4 + l]);
  $('hov').innerHTML = `${h.name}${h.nb > 1 ? ', bank ' + b : ''}, address <b class="mono">${a}</b>: ${d.every(v => v === 0) ? 'never written' : word(d) + ' ' + what(d)}`;
}
const what = d => { const f = d.map(dec).find(x => x && x.kind !== 15); if (!f) return ''; const j = R.M.J.length > 1 ? ` of job ${f.job + 1}` : ''; return f.kind === 1 ? `pixels of image row ${f.a}${j}` : f.kind === 2 ? `weights (row, column)${j}` : f.kind === 3 ? `output pixels (row, column)${j}` : `parked psum of output (${f.a}, ${f.b}) after chunk ${f.kind - 4}`; };

// ---------------------------------------------------------------- small pieces
function word(d, on = -1) {
  const x = d.map(dec), f = x.find(v => v && v.kind !== 15), c = f ? KV[f.kind] : 'mut'; if (f && f.kind > 3) return `<span class="wd" style="--c:var(--ps)"><b>psum</b><i>${f.a},${f.b}</i></span>`;
  const same = f && f.kind === 1 && x.every(v => !v || v.kind === 15 || v.a === f.a);
  return `<span class="wd" style="--c:var(--${c})">${same ? `<b>R${f.a}</b>` : ''}${d.map((v, l) => { const q = x[l]; return `<i class="${l === on ? 'on' : ''}${q && q.kind !== 15 ? '' : ' e'}">${q ? q.kind === 15 ? 'pad' : same ? q.b : q.a + ',' + q.b : v === -1 ? '0' : '·'}</i>`; }).join('')}</span>`;
}
const E4 = [0, 0, 0, 0], no = s => `<span class="no">${s}</span>`, req = (s, c = '') => `<span class="rq ${c}">${s}</span>`;
const row = (k, v) => `<div><span>${k}</span>${v}</div>`;
const box = (h, s, b) => `<div class="box"><p class="t">${h}<span>${s}</span></p>${b}</div>`;
const tail = (S) => row('in_ready', cur.W.inReady ? (cur.W.take ? 'yes, word taken' : 'yes, no word offered') : no('no' + ({ ring: ': ring full', bank: ': port 0 busy', tail: ': old tail waiting', row: ': row still in use' }[cur.W.inWait] || '')));

// ---------------------------------------------------------------- registers
function inputBox() {
  const { S, W } = cur, I = S.inp, held = I.col & 3, off = W.hostIn && W.word;
  return box('Input side', W.loadK ? 'loading the kernel' : W.loadI ? `image row ${I.row}, column ${I.col}` : 'idle', `<div class="kv">${row('word offered', off ? word(W.word) : no('none'))}${tail(S)}${row('hold', held ? word([0, 1, 2].map(l => l < held ? I.hold[l] : 0)) : no('empty'))}${row('tail waiting', I.pend ? word(I.pend.d) : no('none'))}</div>`);
}
function osFeeders() {
  const { S, W } = cur, bo = des === 'bopt';
  return box('Pixel feeders', 'S0 request, S1 SRAM answers, S2 pixel out', `<div class="scroll"><table class="fd"><thead><tr><th></th><th>S0: command</th><th>SRAM read</th><th>S1</th><th>word_q, lit lane = S2</th><th>to</th></tr></thead><tbody>${W.fd.map((f, i) => {
    const q = S.s2[i], s = S.s1[i]; return `<tr><td><b>f${i}</b></td><td class="mono">${f.c ? `R${f.c.row + i} C${f.c.col}` : no('–')}</td><td>${f.r ? req(`b${f.r.bank} p${i < 4 ? 0 : 1} @${f.r.addr}`) : f.c ? no('in word_q') : no('–')}</td><td class="mono">${s ? s.data ? 'word' : no('lane ' + s.lane) : no('–')}</td><td>${word(S.wq[i], q ? q.lane : -1)}</td><td class="mono">${q ? `PE(${i},7)` : no('–')}</td></tr>`;
  }).join('')}${bo ? `<tr><td><b>bot</b></td><td class="mono">${W.bt ? `R${W.bt.R} C${W.bt.c0}–${W.bt.c0 + 7}` : no('–')}</td><td>${W.bt ? req(W.bt.lo !== null && W.bt.hi !== null ? `b${W.bt.bank} p1 @${W.bt.lo}, p0 @${W.bt.hi}` : `b${W.bt.bank} p1 @${W.bt.lo !== null ? W.bt.lo : W.bt.hi}`) : no('–')}</td><td class="mono">${S.b1 ? 'word' : no('–')}</td><td>${word(S.lo)} ${word(S.hi)}</td><td class="mono">row 7</td></tr>` : ''}</tbody></table></div>`);
}
function osArray() {
  const { S } = cur, bo = des === 'bopt'; let h = '';
  for (let i = 0; i < 8; i++) { const k = S.tok[i], c = k && k.mac ? 'm' : k && (k.load || k.sh) ? 'sh' : ''; for (let j = 0; j < 8; j++) { const x = dec(S.x[8 * i + j]), s = bo && dec(S.s[8 * i + j]); h += `<div class="${c}">${x ? x.a + ',' + x.b : '·'}${bo ? `<small style="color:var(--mut)">${s ? s.a + ',' + s.b : '·'}</small>` : `<small>${c === 'm' ? 'w' + k.wi : ''}</small>`}</div>`; } }
  return box('What the array holds', bo ? 'pixel (row, column), shadow below; orange = MAC, blue = shift or load' : 'pixel (row, column); orange = MAC, blue = shift only', `<div class="scroll"><div class="arr">${h}</div></div>`);
}
function osWeight() {
  const { S, W } = cur;
  if (des === 'bopt') { const k = S.w2; return box('Weight feeder', 'prefetch queue', `<div class="kv">${row('request', W.wt ? req(`word ${W.wt.kw}: b${W.wt.bank} p${W.wt.port} @${W.wt.addr}`, 'k') : no(W.req ? 'refused' : 'queue full'))}${row('in flight', S.wfl ? word(S.wfl) : no('none'))}${row('head', S.cnt > 0 ? word(S.head, k.mac ? k.lane : -1) : no('empty'))}${row('next', S.cnt > 1 ? word(S.next) : no('empty'))}${row('token', k.mac ? `MAC${k.first ? ', first' : ''}${k.pop ? ', last use of this word' : ''}` : k.sh ? 'shift only' : no('nothing'))}</div>`); }
  const k = S.w2; return box('Weight feeder', des === 'pipe' ? `computing job reads slot ${S.cslot}` : 'same three stages', `<div class="kv">${row('S0 request', W.wt ? req(`word ${W.wt.kw}: b${W.wt.bank} p1 @${W.wt.addr}`, 'k') : no(S.cmd.mac ? 'in word_q' : 'none'))}${row('S1', S.w1 && S.w1.data ? word(S.w1.data) : no('–'))}${row('word_q', word(S.wwq, k && k.mac ? k.lane : -1))}${row('token', k ? k.mac ? `MAC with weight ${k.wi}${k.first ? ', first' : ''}${k.last ? ', last' : ''}` : 'shift only (fill)' : no('nothing'))}</div>`);
}
function outBox() {
  const { S, W } = cur, od = S.ov ? word(S.od) : no('empty'); let a = '';
  if (des === 'ws' || des === 'wsopt') a += S.pk.map((p, i) => (R.M.J[S.cj].split || i > 1) ? row(`stream ${i}`, `${p.m ? word(p.d) : no('–')} ${p.p ? 'waiting ' + word(p.p.d) : ''}`) : '').join('');
  else a += row('tile row', W.rv ? (W.row.inside ? `output row ${W.row.r}, from column ${W.row.c0}` : `row ${W.row.r}: outside, dropped`) : no('–')) + row('next cycle', W.wpNew ? word(W.wpNew.d) : no('–'));
  if (des === 'bopt') a += row('hold', S.hold.length ? word([0, 1, 2].map(l => S.hold[l] || 0)) : no('empty'));
  a += row('out_data', od + (S.ov ? W.transfer ? ' taken' : ' host not ready' : '')); if (des === 'bopt' || des === 'wsopt') a += row('skid', S.skid ? word(S.skid) : no('empty'));
  const rd = des === 'bopt' ? `rows ready ${S.rowsReady}, read ${S.rowsRead}` : des === 'pipe' ? `words ready ${S.wReady}, sent ${S.sent}` : `words ready ${S.wReady}, sent ${S.sent} of ${R.M.J[S.cj].tot}`;
  return box('Output writer and output side', rd, `<div class="kv">${a}</div>`);
}
function wsFeeders() {
  const { S, W } = cur, op = des === 'wsopt';
  return box('Pixel feeders', 'two image rows each: stream A and stream B', `<div class="scroll"><table class="fd"><thead><tr><th></th><th>tc</th><th>SRAM read</th><th>A next</th><th>A current</th><th>B next</th><th>B current</th></tr></thead><tbody>${S.fd.map((f, i) => {
    const o = W.fd[i], v = (f.tc + 6) & 7, lb = v & 1, ll = v >> 1, on = f.tc < 250 && f.tc > 1; return `<tr><td><b>f${i}</b></td><td class="mono">${f.tc === 255 ? no('idle') : f.tc}</td><td>${o.rd.length ? o.rd.map(r => req(`${r.b ? 'B' : 'A'} R${r.R} w${r.word}: b${r.bank} @${r.addr}`)).join(' ') : no('–')}</td><td>${op && !o.head ? no('from f' + (i - 1)) : word(f.na)}</td><td>${word(f.ca, on && !lb ? ll : -1)}</td><td>${word(f.nb)}</td><td>${word(f.cb, on && lb ? ll : -1)}</td></tr>`;
  }).join('')}</tbody></table></div>`);
}
function wsArray() {
  const { S } = cur, C = R.M.J[S.cj]; let h = '';
  for (let i = 0; i < 8; i++) for (let c = 0; c < 8; c++) { const s = 8 * i + (i % 2 ? c : 7 - c), x = dec(S.x[s]), w = dec(S.act[s]), p = S.pl[s]; h += `<div class="${p && p.v ? 's' : ''}">${x && x.kind === 1 ? x.a + ',' + x.b : S.x[s] === -1 ? '0' : '·'}<small>${w && w.kind === 2 ? 'w' + w.a + ',' + w.b : S.act[s] === -1 ? '0' : '·'}</small></div>`; }
  return box('What the array holds', `pixel, active weight below; pink = a real psum is here${C && C.split ? '; split after row 3' : ''}`, `<div class="scroll"><div class="arr">${h}</div></div>`);
}
function wsWeight() {
  const { S, W } = cur, F = S.wf, n = S.full.reduce((a, b) => a + b, 0), c = S.c0;
  return box('Weight feeder', W.busy ? `loading chunk ${F.ci || 0}` : 'idle', `<div class="kv">${row('request', W.wt ? req(`word ${W.wt.n}: W[${W.wt.u}][${4 * W.wt.j}…] b${W.wt.bank} @${W.wt.addr}`, 'k') : no(F.n < 16 ? W.ev.includes('wtYields') ? 'port taken, waits' : 'buffer full' : 'none'))}${row('buffer', F.buf.length ? F.buf.map((b, i) => word(b.d, i ? -1 : F.lane)).join(' ') : no('empty'))}${row('token', F.tok ? `${dec(F.tok.w) ? `W[${dec(F.tok.w).a}][${dec(F.tok.w).b}]` : '0'} for PE ${F.tok.tag}` : no('none'))}${row('shadows loaded', `<b class="mono">${n}</b> of 64`)}</div>`)
    + box('Psum feeder', c && c.j >= 0 && (c.v || c.v2) ? `slot ${c.j}: stream ${c.b ? 'B' : 'A'}, column ${c.m}` : 'empty slot', `<div class="kv">${row('request', W.ps ? req(`b${W.ps.bank} p1 @${W.ps.addr}`, 'p') : no(c && c.v ? 'none, starts at 0' : 'none'))}${row('into the snake', S.c2 && S.c2.sw ? 'swap bit' : S.c2 && (S.c2.v || S.c2.v2) ? `output (${S.c2.r + S.c2.b}, ${S.c2.m}), chunk ${S.c2.ci}${S.c2.v2 ? ` and (${S.c2.r + 2 + S.c2.b}, ${S.c2.m})` : ''}` : no('empty'))}</div>`);
}

// ---------------------------------------------------------------- narration
function say() {
  const { S, W } = cur, e = new Set(W.ev), o = [], J = R.M.J, add = (c, s, q) => o.push([c, s, q]), C = J[S.cj], ws = !OSD(des);
  const P = { IDLE: 'Idle', LOAD_KERNEL: 'Loading the kernel', LOAD_IMAGE: 'Loading the image', COMPUTE: des === 'bopt' || des === 'wsopt' ? 'Computing (image may still load)' : 'Computing', FINISH: 'Sending the last words', DONE: 'done pulse' };
  const st = des === 'pipe' ? `LOAD: ${{ IDLE: 'free', KERNEL: `kernel of job ${S.lj + 1}`, IMAGE: `image of job ${S.lj + 1}`, WAIT: `job ${S.lj + 1} waits` }[S.f]} · COMPUTE: ${{ IDLE: 'idle', RUN: 'job ' + (S.cj + 1), FLUSH: 'flush' }[S.c]} · OUTPUT: ${S.q.length ? S.q.map(q => 'job ' + (q.job + 1)).join(' and ') : 'empty'}` : P[S.st] + (J.length > 1 ? `, job ${S.cj + 1}` : '');
  $('hc').textContent = 'Cycle ' + t; $('hs').textContent = st;
  if (e.has('accept')) add('ink', 'A job is accepted; N, K, M and s are sampled.', 1);
  for (const p of W.ports.filter(p => p.who === 'kW')) add('ker', `Kernel word written to ${p.mem === 'img' ? 'image' : 'output'} RAM bank ${p.bank}, address ${p.addr}.`);
  if (W.A && !W.k2 && W.loadI) add('pix', `Input word: ${W.A.m} pixels belong to row ${W.A.row}${W.A.ends ? ', which ends here' : ''}. Writes bank ${W.A.bank}, address ${W.A.addr}.${W.A.ends && W.A.m < 4 && W.A.row < J[S.lj ?? S.cj].N - 1 ? ` The other ${4 - W.A.m} wait in hold for the next row.` : ''}${W.A.ends && W.A.n > 4 ? ' The row has a tail, written next.' : ''}`);
  if (e.has('tailWrite')) add('pix', `Row tail written to bank ${S.inp.pend.bank}, address ${S.inp.pend.addr}.`);
  if (e.has('tailWaits')) add('bad', 'A row tail wants port 0, but a read holds that bank. It waits.', 1);
  if (e.has('ringFull')) add('bad', `Row ${S.inp.row} waits: its ring slot still holds row ${S.inp.row - (des === 'bopt' ? 24 : 28)}, and rows from ${S.freeRow} up may still be read.`, 1);
  if (e.has('iWaitsRow')) add('bad', `Image word waits: row ${S.inp.row} is still used by job ${S.cj + 1} (rows below ${S.rel} are free).`, 1);
  if (e.has('iWaitsBank')) add('bad', `Image word waits: port 0 of bank ${S.inp.row & 1} is being read.`, 1);
  if (e.has('iWaitsKernel')) add('bad', `Image word waits: the weight feeder reads bank ${S.inp.row & 1}.`, 1);
  if (e.has('kWaitsWriter')) add('bad', 'Kernel word waits: the output writer uses port 0 of its bank.', 1);
  if (!ws) {
    const r = W.fd.map((f, i) => f.r ? [i, f] : 0).filter(Boolean);
    for (const [i, f] of r) { const n = []; if (f.r.R >= C.N) n.push('that row does not exist, so its result will be dropped'); else if (f.c.col >= C.N) n.push('that column does not exist, so its result will be masked'); add('pix', `Feeder ${i} reads row ${f.r.R}, columns ${f.c.col}–${f.c.col + 3}: bank ${f.r.bank}, port ${i < 4 ? 0 : 1}, address ${f.r.addr}.${n.length ? ' ' + n[0][0].toUpperCase() + n[0].slice(1) + '.' : ''}`); }
    if (!r.length && W.fd.some(f => f.c)) add('pix', 'No feeder needs a new word: all active lanes come from word_q.');
    if (W.bt) add('pix', `Bottom feeder reads row ${W.bt.R} for the shadows of array row 7${W.bt.R >= C.N ? ' (past the image, harmless)' : ''}.`);
    if (S.cmd.load) add('ink', `Kernel row ${S.cmd.u} starts: row 0 will load its shadow window instead of refilling.`);
    if (W.wt) add('ker', `Weight feeder reads kernel word ${W.wt.kw}${des === 'bopt' ? ' ahead of time' : ''}: ${des === 'bopt' ? 'image' : 'output'} RAM bank ${W.wt.bank}, port ${W.wt.port ?? 1}, address ${W.wt.addr}.`);
    if (e.has('wtRefused')) add('bad', 'All four image ports are taken: the weight read is refused and repeats.', 1);
    if (W.issue && S.idx === 0) add('ink', `Controller starts kernel row ${S.u} of tile (${S.r0}, ${S.c0}).`, 1); else if (W.issue && !W.isSh && !W.isMac) add('ink', 'The command is empty: it only keeps the 4-cycle rhythm.');
    if (W.rv) add('out', W.row.inside ? `Tile row arrives: output row ${W.row.r}, columns from ${W.row.c0}.${W.row.q !== undefined ? ` Stream position ${W.row.q}, so ${W.wpNew ? 'three' : 'two'} words are touched.` : ''}` : `Tile row ${W.row.r} is outside the output and is dropped.`);
  } else {
    if (e.has('decide')) add('ink', `Segment decided: output rows from ${S.nr}${C.big ? `, kernel chunk ${S.nci}` : ''}. Its first psum enters the snake in 20 cycles.`, 1);
    if (S.fdStart) add('ink', 'Start pulse to feeder 0' + (C.split ? ' and feeder 4.' : '.'));
    W.fd.forEach((f, i) => { if (f.rd.length) add('pix', `Feeder ${i} (tc = ${S.fd[i].tc}) reads ${f.rd.map(r => `row ${r.R} for stream ${r.b ? 'B' : 'A'}`).join(' and ')}, word ${f.rd[0].word}${f.rd[0].ok ? f.rd[0].word * 4 >= C.N ? ' (past the last column: becomes 0)' : '' : ' (past the last row: becomes 0)'}.`); });
    if (des === 'wsopt') W.fd.forEach((f, i) => { if (f.on && !f.head && f.l === 0 && !f.b && S.fd[i].tc >= 8 && S.fd[i].tc < 200) add('pix', `Feeder ${i} takes its stream-A word from feeder ${i - 1}: no SRAM read.`); });
    if (W.wt) add('ker', `Weight feeder reads word ${W.wt.n} of 16: kernel row ${W.wt.u}, columns ${4 * W.wt.j}–${4 * W.wt.j + 3}${W.wt.u >= C.K || 4 * W.wt.j >= C.K ? ' (outside the kernel: zeros)' : ''}.`);
    if (e.has('wtYields')) add('bad', des === 'ws' ? 'The weight read waits: the psum feeder uses its bank.' : 'The weight read waits: a row tail goes into its bank.', 1);
    if (W.ps) add('ps', `Psum feeder reads the parked psum of output (${S.c0.r + S.c0.b}, ${S.c0.m}) at address ${W.ps.addr}.`);
    if (W.ps2) add('ps', `Psum of output (${W.x1.r + W.x1.b}, ${W.x1.m}) leaves the snake after chunk ${W.x1.ci} and is parked at address ${W.ps2.addr}.`);
    for (const g of W.grant) add('out', `Stream ${g} writes word ${S.pk[g].p.w}${S.pk[g].p.m !== 15 ? ' (only some of its bytes)' : ''}.`);
    if (e.has('oldestFirst')) add('out', 'Several words wait for the one write port; the oldest goes first.');
    if (e.has('packWaits')) add('bad', 'Another packed word wants the same bank and waits.', 1);
    if (e.has('coastLost')) add('bad', 'A feeder still coasting from the last job loses port 0 to an image write. Its pixel is not needed.', 1);
    if (e.has('wlWait')) add('bad', C.split && !W.busy ? `The next segment waits: ${S.quiet} of 40 quiet cycles have passed since the last weight token.` : 'The next segment waits for its weights.', 1);
  }
  if (e.has('rowsWait')) add('bad', `Waiting for image rows: ${W.rowsDone} of ${W.need} are complete.`, 1);
  if (e.has('roomWait')) add('bad', 'The next output rows do not fit in the output buffer yet. The array waits for the host.', 1);
  if (e.has('queueFull')) add('bad', 'The next job is loaded, but two jobs are still being sent. COMPUTE may not take it.', 1);
  if (e.has('take')) add('ink', `Job ${S.lj + 1} moves from LOAD to COMPUTE.`, 1);
  if (e.has('osYields')) add('bad', 'The output side wants port 1 of the output RAM, but a feeder has priority. It tries again next cycle.', 1);
  if (W.osRead) add('out', des === 'bopt' ? `Output side reads row ${W.osRead.r}, word ${W.osRead.w}.` : `Output side reads word ${W.osRead.w}.`);
  if (W.flush) add('out', 'Every row is read: the bytes left in hold go out as the last word.');
  if (S.skid) add('out', 'The skid register holds a word until the host is ready.');
  if (W.transfer) add('out', 'The host takes a word.'); else if (S.ov) add('mut', 'A word is offered, but the host is not ready.');
  if (!o.length) add('mut', 'Nothing moves in the feeders or memories in this cycle.');
  $('say').innerHTML = o.slice(0, 12).map(([c, s, q]) => `<li style="--c:var(--${c})" class="${q ? 'q' : ''}">${s}</li>`).join('');
}
function draw() {
  const { S } = cur; $('cyc').value = t; $('cyc').max = R.T - 1; overview(); lanes(); say();
  const two = des === 'bopt' || des === 'wsopt', big = R.M.J[S.cj].big;
  $('imT').innerHTML = `Image RAM<span>${two ? `ring of ${des === 'bopt' ? 24 : 28} rows, kernel at the bottom` : 'one line per image row, 16 words; ' + (Math.max(...R.M.J.map(j => j.N)) === 64 ? 'all 32 lines used' : 'lines this job never uses are left out')}</span>`;
  $('omT').innerHTML = `Output RAM<span>${des === 'bopt' ? '16 output rows' : des === 'wsopt' ? (big ? 'output words, then psums' : 'output words') : des === 'ws' ? 'output words, kernel from 128, psums from 160' : 'output words, kernel from 128'}</span>`;
  memory('im', S.img, 'Image RAM'); memory('om', S.out, 'Output RAM');
  $('regs').innerHTML = OSD(des) ? osFeeders() + `<div class="two"><div>${osWeight()}${inputBox()}</div><div>${outBox()}</div></div>` + osArray() : wsFeeders() + `<div class="two"><div>${wsWeight()}</div><div>${inputBox()}${outBox()}</div></div>` + wsArray();
  const x = R.evs[$('evs').value]; if (x) { const i = x.at.filter(a => a <= t).length; $('evc').textContent = x.at.includes(t) ? `${i} of ${x.n}` : `${x.n} in this job`; }
}

// ---------------------------------------------------------------- text below
const btn = (a, txt) => `<button class="go" data-j="${a.slice(0, 3).join('|')}">${txt || 'Show cycle'} <b>${JUMPS[[des, ...a.slice(0, 3)].join('|')]}</b></button>`;
const stack = (h, rows) => `<table class="tb stack"><thead><tr>${h.map(x => `<th>${x}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map((c, i) => `<td data-l="${h[i]}">${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
function text() {
  const X = D[des];
  $('lead').textContent = X.lead;
  $('mapB').innerHTML = `<div class="maps">${X.map.map(m => `<div><h3>${m.m}</h3><p class="small">${m.each}</p><div class="mm">${m.a.map(a => `<div class="${a[3] === 'no' ? 'no' : ''}" style="--c:var(--${a[3]});width:${(a[1] - a[0] + 1) / m.size * 100}%">${a[2]}</div>`).join('')}</div><div class="ad">${m.a.map(a => `<span style="left:${a[0] / m.size * 100}%">${a[0]}</span>`).join('')}</div><p class="small" style="margin-top:6px">${m.f}</p></div>`).join('')}</div>` + stack(['Port', 'Who uses it, in order of priority', 'Who waits'], X.ports);
  $('lifeB').innerHTML = `<ol class="life">${X.life.map(l => `<li><h3>${l[0]}</h3><p>${l[1]}</p>${btn(l[2])}</li>`).join('')}</ol>`;
  $('blkB').innerHTML = X.blocks.map(b => `<div class="blk"><h3>${b[0]}</h3><div>${b.slice(1).map(p => `<p>${p}</p>`).join('')}</div></div>`).join('');
  $('tstB').innerHTML = X.tests.map(c => `<div class="case"><div><h3>${SC[c[0]].n}</h3><p class="small">${SC[c[0]].d}. Ends at cycle ${LENS[des + '|' + c[0]].toLocaleString('en')}.</p><p>${c[1]}</p></div><ul>${c[2].map(q => `<li>${btn(q, 'Cycle')}<span>${q[3]}</span></li>`).join('')}</ul></div>`).join('');
  $('corB').innerHTML = `<div class="cor">${X.corners.map((c, i) => `<div><h3>${c[0]}</h3><p>${c[1]}</p>${btn(c[2])}</div>`).join('')}</div>`;
  const u = 'https://claude.ai/artifact/U6aPoB65oz98cVQmkB7q1H' + X.ex.link;
  $('expB').innerHTML = `<p>Your conv_accel explorer shows the same moments on the real RTL, with the code lines next to them. <a href="${u}" style="color:var(--pix)">Open it on this design</a>, pick the job, and type the cycle.</p>` + stack(['Job', 'Tab and unit', 'Cycle', 'What to see'], X.ex.rows.map(r => [r[0], r[1], r[2] === null ? 'its “Show me” button' : `<b class="mono">${r[2]}</b>`, r[3]]));
}
let cmpDone = false;
function compare() {
  if (cmpDone) return; cmpDone = true; const nm = d => D[d].name;
  const T = [['Image kept in SRAM', 'all rows', 'all rows, shared by two jobs', '24-row ring', 'all rows', '28-row ring'], ['Image loads', 'before compute', 'while the previous job computes', 'during compute', 'before compute', 'during compute'], ['Pixel feeders', '8, one row each', '8, one row each', '8 + bottom feeder', '8, two rows each', '8, two rows each, chained'], ['Delay between feeders', '1 cycle', '1 cycle', '1 cycle', '8 cycles', '8 cycles'], ['Why reads never collide', 'cycle = i mod 4', 'cycle = i mod 4', 'cycle = i + 1 mod 4', '2 own phases of 8', '1 own phase of 8'], ['Kernel lives in', 'output RAM', 'output RAM, 2 slots', 'image RAM, both banks', 'output RAM, row-aligned', 'image RAM, row-aligned'], ['Kernel is read', 'once per tile', 'once per tile', 'once per tile, ahead of time', 'once per chunk', 'once per chunk'], ['Extra feeder', 'none', 'none', 'bottom feeder', 'psum feeder', 'psum feeder'], ['Output buffer', '1024 pixels, stream order', '1024 pixels, all jobs', '16 rows, row-aligned', '1024 pixels + psums', '1024, or 512 + psums'], ['Output side', '1 word per 2 cycles', '1 word per 2 cycles', '1 per cycle, packer, skid', '1 word per 2 cycles', '1 per cycle, skid'], ['SRAM', '6 KB', '6 KB', '3 KB', '6 KB', '3 KB']];
  const jobs = [['p1', 'N = 16, K = 3'], ['p3', 'N = 32, K = 13'], ['wide', 'N = 64, K = 3'], ['big', 'N = 64, K = 16']], ds = ['base', 'bopt', 'ws', 'wsopt'];
  $('cmp').innerHTML = `<h2>The five designs side by side</h2><div class="scroll"><table class="tb" style="min-width:980px"><thead><tr><th></th>${order.map(d => `<th>${nm(d)}</th>`).join('')}</tr></thead><tbody>${T.map(r => `<tr>${r.map((c, i) => i ? `<td>${c}</td>` : `<th style="border-bottom:1px solid var(--line)">${c}</th>`).join('')}</tr>`).join('')}</tbody></table></div>
  <h2 style="margin-top:40px">What it costs in cycles and image reads</h2><p>Pick a job. The pipeline is left out because one job alone takes about as long as in the base (278 cycles instead of 283 for N = 16, K = 3) and reads the same words. Its gain appears in batches: test p4 ends at cycle 3,586 instead of 3,808.</p><div class="bar">${jobs.map(([s, l]) => `<button data-c="${s}">${l}</button>`).join('')}</div><div id="cb"></div>`;
  const bars = s => {
    $('cb').innerHTML = '<p>Running the four models…</p>'; setTimeout(() => {
      const r = ds.map(d => { const x = M.run(d, SC[s]); let rd = 0; x.M.lanes.forEach((l, i) => { if (l[0] === 'img') x.use[i].forEach(u => { if (/^(f|bt)/.test(u)) rd++; }); }); return [d, x.T - 1, x.evs.sent.at[0], rd]; });
      const g = (k, h) => { const m = Math.max(...r.map(x => x[k])); return `<div><h3>${h}</h3>${r.map(x => `<div class="br"><span>${nm(x[0])}</span><div style="width:${x[k] / m * 100}%"></div><b>${x[k].toLocaleString('en')}</b></div>`).join('')}</div>`; };
      $('cb').innerHTML = `<div class="maps">${g(1, 'Last cycle of the job')}${g(2, 'Cycle of the first output word')}${g(3, 'Image words read by pixel feeders')}</div>`;
      document.querySelectorAll('[data-c]').forEach(b => b.style.outline = b.dataset.c === s ? '2px solid currentColor' : '');
    }, 30);
  };
  $('cmp').onclick = e => { const b = e.target.closest('[data-c]'); if (b) bars(b.dataset.c); }; bars('big');
}

// ---------------------------------------------------------------- wiring
const secs = ['map', 'life', 'blocks', 'tests', 'corners', 'exp'];
function tab(d, keep) {
  const c = d === 'compare'; document.querySelectorAll('#nav button').forEach(b => b.setAttribute('aria-selected', b.dataset.d === d));
  $('stage').hidden = $('links').hidden = c; secs.forEach(s => $(s).hidden = c); $('cmp').hidden = !c;
  if (c) { stop(); $('lead').textContent = 'The same job needs the same pixels and weights in every design. What differs is how often they are read, from where, and who has to wait.'; compare(); }
  else { des = d; const X = D[d]; $('sc').innerHTML = X.sc.map(s => `<option value="${s}">${SC[s].n}: ${SC[s].d}</option>`).join('') + '<option value="custom">Your own job…</option>'; text(); load(X.sc[0]); }
  if (!keep) try { history.replaceState(null, '', '#' + (c ? 'compare' : D[d].hash)); } catch { }
}
const fromHash = () => { const h = location.hash.slice(1); return h === 'compare' ? h : order.find(d => D[d].hash === h); };
$('nav').innerHTML = order.map(d => `<button role="tab" data-d="${d}">${D[d].name}</button>`).join('') + '<button role="tab" data-d="compare">Compare</button>';
$('nav').onclick = e => { const b = e.target.closest('button'); if (b) tab(b.dataset.d); };
$('links').onclick = e => { const a = e.target.closest('a'); if (a) { e.preventDefault(); $(a.dataset.s).scrollIntoView(); } };
document.querySelector('main').addEventListener('click', e => {
  const b = e.target.closest('[data-j]'); if (!b) return; const [s, ev, k] = b.dataset.j.split('|'), X = D[des], f = a => a[0] === s && a[1] === ev && a[2] === +k;
  const c = b.closest('#corners') ? X.corners.find(x => f(x[2])) : b.closest('#life') ? X.life.find(x => f(x[2])) : null, q = c ? null : X.tests.flatMap(x => x[2]).find(f);
  const at = JUMPS[[des, s, ev, k].join('|')], pin = c ? [c[0] + '.', c[1]] : q ? ['Look for:', q[3] + '.'] : null;
  if (s !== sc) load(s, at, pin); else { stop(); setPin(pin); go(at); } $('evs').value = ev; draw(); $('stage').scrollIntoView();
});
$('sc').onchange = () => { if ($('sc').value === 'custom') { $('cust').classList.add('on'); $('cGo').click(); } else load($('sc').value); };
$('cGo').onclick = () => {
  const n = (id, a, b) => { const v = Math.max(a, Math.min(b, Math.round(+$(id).value) || a)); $(id).value = v; return v; };
  const i = n('cI', 1, 50), o = n('cO', 1, 50); custom.jobs = [{ N: n('cN', 16, 64), K: n('cK', 2, 16) }]; custom.in = i > 1 ? { every: i, len: i - 1 } : null; custom.out = o > 1 ? { every: o, len: o - 1 } : null; load('custom');
};
$('play').onclick = play; $('spd').onchange = () => { if (timer) { stop(); play(); } };
for (const [id, n] of [['b10', -10], ['b1', -1], ['f1', 1], ['f10', 10]]) $(id).onclick = () => { stop(); go(t + n); };
$('cyc').onchange = () => { stop(); go(+$('cyc').value); }; $('pinX').onclick = () => setPin(null); $('evs').onchange = () => { const a = R.evs[$('evs').value].at; stop(); go(a[0]); };
$('eN').onclick = () => { const a = R.evs[$('evs').value].at.find(x => x > t); if (a !== undefined) { stop(); go(a); } }; $('eP').onclick = () => { const a = R.evs[$('evs').value].at.filter(x => x < t).pop(); if (a !== undefined) { stop(); go(a); } };
const seek = e => { const r = $('ov').getBoundingClientRect(); stop(); go((e.clientX - r.left - 92) / (r.width - 92) * R.T); };
$('ov').onpointerdown = e => { $('ov').setPointerCapture(e.pointerId); seek(e); }; $('ov').onpointermove = e => { if (e.buttons) seek(e); };
for (const id of ['im', 'om']) $(id).onpointermove = $(id).onpointerdown = e => hover(id, e);
document.addEventListener('keydown', e => { if (/INPUT|SELECT|BUTTON/.test(e.target.tagName) || $('stage').hidden) return; const k = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (k) { e.preventDefault(); stop(); go(t + k * (e.shiftKey ? 10 : 1)); } else if (e.key === ' ') { e.preventDefault(); play(); } });
colors(); tab(fromHash() || 'base', true);
window.addEventListener('hashchange', () => { const h = fromHash(); if (h) tab(h, true); });
const re = () => { colors(); ovc = null; if (!$('stage').hidden) draw(); };
const ro = new ResizeObserver(() => { if (cur && !$('stage').hidden) { ovc = null; draw(); } }); ro.observe($('ov'));
const mo = new MutationObserver(re); mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] }); matchMedia('(prefers-color-scheme: dark)').addEventListener('change', re); document.fonts?.ready.then(re);
}
