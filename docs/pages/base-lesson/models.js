// Cycle-level models of the feeders, SRAMs and schedules of the five designs.
// Hand-ported from the Verilog (branch tips of 13-14 Dec 2026). No arithmetic is
// modelled: every byte carries its coordinates, so "what is in this word" is exact.
// comb(S) = the wires of cycle S.t;  clock(S, W) = the rising edge that ends it.
(function (root) {
'use strict';
const IMG = 1, KER = 2, OUT = 3, PS = 4, PAD = 15, ZERO = -1;
const code = (job, kind, a, b) => (job << 20) | (kind << 16) | (a << 8) | b;
const dec = v => v <= 0 ? null : { job: v >> 20, kind: (v >> 16) & 15, a: (v >> 8) & 255, b: v & 255 };
const stall = (p, t) => !!p && t >= (p.from || 0) && t < (p.to || 1e9) && ((t - (p.from || 0)) % p.every) < p.len;
const up4 = x => (x + 3) & ~3;

function prep(cfg) {
  return cfg.jobs.map((j, i) => {
    const w = j.N - j.K + 1;
    return { N: j.N, K: j.K, M: j.M ?? 1, s: j.s ?? 0, i, wout: w, kw: Math.ceil(j.K * j.K / 4), iw: Math.ceil(j.N * j.N / 4), tot: Math.ceil(w * w / 4), lb: (w * w) % 4 };
  });
}
// ---- the host: sends kernel then image words, raises start when they are sent
const hostInit = () => ({ acc: 0, left: 0, idx: 0 });
function hostWord(J, idx) {
  const d = [];
  for (let l = 0; l < 4; l++) {
    if (idx < J.kw) { const p = idx * 4 + l; d.push(p < J.K * J.K ? code(J.i, KER, Math.floor(p / J.K), p % J.K) : code(J.i, PAD, 0, 0)); }
    else { const p = (idx - J.kw) * 4 + l; d.push(p < J.N * J.N ? code(J.i, IMG, Math.floor(p / J.N), p % J.N) : code(J.i, PAD, 0, 0)); }
  }
  return d;
}
const inInit = () => ({ k: 0, i: 0, row: 0, slot: 0, col: 0, hold: [0, 0, 0], fin: 0, pend: null });
// ---- the row realigner, combinational part (identical in all designs)
function realign(I, len, word) {
  const held = I.col & 3, left = len - I.col, ends = left <= 4, m = ends ? left : 4, n = held + m;
  const c = [0, 0, 0, 0, 0, 0, 0];
  for (let x = 0; x < held; x++) c[x] = I.hold[x];
  for (let x = 0; x < 4; x++) if (held + x < 7) c[held + x] = word[x];
  return { held, ends, m, n, c };
}
function realignClock(I, A, len, word, ring) {
  I.hold = A.ends ? [word[A.m] || 0, word[A.m + 1] || 0, word[A.m + 2] || 0] : A.c.slice(4, 7);
  if (!A.ends) I.col += 4;
  else if (I.row === len - 1) I.fin = 1;
  else { I.row++; I.slot = I.slot === ring - 1 ? 0 : I.slot + 1; I.col = 4 - A.m; }
}
const pre = n => (1 << Math.min(4, n)) - 1;                      // mask of the first n bytes
function wr(mem, addr, data, mask) { for (let l = 0; l < 4; l++) if (mask >> l & 1) mem[addr * 4 + l] = data[l]; }
const rd = (mem, addr) => [mem[addr * 4], mem[addr * 4 + 1], mem[addr * 4 + 2], mem[addr * 4 + 3]];
const mems = (n, words) => Array.from({ length: n }, () => new Int32Array(words * 4));
const E4 = () => [0, 0, 0, 0];
// ---- numbers (only used when cfg.val is given): value of a coded byte, rescale.v
const valOf = cfg => cfg.val || (() => 0);
const rescale = (p, s) => Math.min(255, s ? Math.floor((p + 2 ** (s - 1)) / 2 ** s) : p);
const arrInit = () => ({ acc: new Float64Array(64), res: new Float64Array(64), rv: new Uint8Array(64), p1: new Float64Array(8), v1: 0, pix: new Float64Array(8), vo: 0, mac: new Uint8Array(64) });
function rescaleClock(A, top, valid, M, s) {      // stage 2 uses the old product
  for (let j = 0; j < 8; j++) { A.pix[j] = rescale(A.p1[j], s); A.p1[j] = top[j] * M; }
  A.vo = A.v1; A.v1 = valid;
}

// =============================================================================
// BASE and PIPELINE (output-stationary, whole image in SRAM)
// =============================================================================
function OS(cfg, pipe) {
  const J = prep(cfg), NJ = J.length;
  const S0 = {
    t: 0, host: hostInit(), ready: 0, st: 'IDLE', f: 'IDLE', c: 'IDLE', lj: 0, cj: 0, slot: 1, cslot: 0,
    inp: inInit(), seqDone: 0, r0: 0, c0: 0, u: 0, idx: 0, wi: 0, flush: 0, oCount: 0, nextBase: 0, cBase: 0,
    rel: 0, relP: 0, relW: 0,
    cmd: { sh: 0, mac: 0, first: 0, last: 0, wi: 0, row: 0, col: 0, job: 0, u: 0, c0: 0, r0: 0 },
    ch: Array(9).fill(null), s1: Array(8).fill(null), s2: Array(8).fill(null), wq: Array.from({ length: 8 }, E4),
    w1: null, w2: null, wwq: E4(), tok: Array(8).fill(null), x: new Int32Array(64),
    lastAt: -99, tile: null, rowIdx: 0, wp: null, wReady: 0, rdyUp: null,
    nw: 0, fl: null, od: E4(), ov: 0, sent: 0, q: [], done: 0,
    img: mems(2, 512), out: mems(2, 256), err: 0, finished: 0, A: arrInit()
  };
  const P = j => up4(J[j].K + 7);
  function comb(S) {
    const t = S.t, W = { ev: [], ports: [], phase: (t + 1) & 3 }, ev = e => W.ev.push(e);
    const L = J[S.lj], C = J[S.cj];
    W.start = S.host.acc < NJ && S.host.left === 0;
    W.accept = S.ready && W.start && (pipe ? S.f === 'IDLE' : S.st === 'IDLE');
    if (W.accept) ev('accept');
    W.loadK = pipe ? S.f === 'KERNEL' : S.st === 'LOAD_KERNEL';
    W.loadI = pipe ? S.f === 'IMAGE' : S.st === 'LOAD_IMAGE';
    W.run = pipe ? S.c === 'RUN' : S.st === 'COMPUTE';
    // ---- pixel feeders: requests
    W.fd = [];
    const busy0 = [0, 0];
    for (let i = 0; i < 8; i++) {
      const c = i === 0 ? (S.cmd.sh ? S.cmd : null) : S.ch[i];
      let r = null;
      if (c && (c.col & 3) === 0) {
        const R = (c.row + i) & 127;
        r = { R, bank: R & 1, addr: (((R >> 1) << 4) + (c.col >> 2)) & 511 };
        W.ports.push({ mem: 'img', bank: r.bank, port: i < 4 ? 0 : 1, who: 'f' + i, rw: 'r', addr: r.addr });
        if (i < 4) busy0[r.bank] = 1;
        if (R >= C.N) ev('rowOutside');
        if (c.col >= C.N) ev('colOutside');
        if (c.col >= 64) ev('colOver64');
        if (R >= 64) ev('rowWrap');
      }
      W.fd.push({ c, r });
    }
    if (W.ports.length) ev('fRead');
    if (W.ports.length > 1) ev('twoReads');
    // ---- weight feeder: request
    const k = S.cmd;
    W.wt = null;
    if (k.mac && (k.wi & 3) === 0) {
      const kw = k.wi >> 2;
      W.wt = { kw, bank: kw & 1, addr: 128 + (pipe ? 32 * S.cslot : 0) + (kw >> 1) };
      W.ports.push({ mem: 'out', bank: W.wt.bank, port: 1, who: 'wt', rw: 'r', addr: W.wt.addr });
      ev('wtRead'); if (pipe && S.cslot) ev('wtSlot1');
    }
    // ---- output writer
    const d = t - S.lastAt - 6;
    W.rv = d >= 0 && d <= 14 && d % 2 === 0;
    W.wa = W.wb = W.wpNew = null;
    if (W.rv) {
      const T = S.tile, TJ = J[T.job], r = T.r0 + S.rowIdx, q = (r * TJ.wout + T.c0) & 4095, fb = q & 3, w0 = T.base + (q >> 2);
      const b = Array(12).fill(0); let m = 0;
      for (let j = 0; j < 8; j++) if (r < TJ.wout && T.c0 + j < TJ.wout) { b[fb + j] = code(T.job, OUT, r, T.c0 + j); m |= 1 << (fb + j); }
      W.row = { r, c0: T.c0, q, fb, w0, m, inside: r < TJ.wout };
      if (m & 15) W.wa = { w: w0, d: b.slice(0, 4), m: m & 15 };
      if (m >> 4 & 15) W.wb = { w: w0 + 1, d: b.slice(4, 8), m: m >> 4 & 15 };
      if (m >> 8) W.wpNew = { w: w0 + 2, d: b.slice(8, 12), m: m >> 8 };
      ev('tileRow');
      if (r >= TJ.wout) ev('rowDropped'); else if (T.c0 + 7 >= TJ.wout) ev('colMasked');
      if (m >> 8) ev('threeWords');
    } else if (S.wp) W.wa = S.wp;
    const busyW = [0, 0];
    for (const [c, n] of [[W.wa, 'wA'], [W.wb, 'wB']]) if (c) {
      busyW[c.w & 1] = 1;
      W.ports.push({ mem: 'out', bank: c.w & 1, port: 0, who: n, rw: 'w', addr: c.w >> 1 & 127, data: c.d, mask: c.m });
      if (c.w >= 256) ev('outWrap');
    }
    // ---- output side
    W.transfer = !!S.ov && !stall(cfg.out, t);
    W.hostOutStall = !!S.ov && stall(cfg.out, t); if (W.hostOutStall) ev('outStall');
    const active = pipe || S.st === 'COMPUTE' || S.st === 'FINISH', have = S.nw < S.wReady;
    const free = !S.ov || W.transfer, taken = W.wt && W.wt.bank === (S.nw & 1);
    W.osRead = null;
    if (active && have && !S.fl && free) {
      if (taken) ev('osYields');
      else { W.osRead = { w: S.nw, bank: S.nw & 1, addr: S.nw >> 1 & 127 }; W.ports.push({ mem: 'out', bank: S.nw & 1, port: 1, who: 'os', rw: 'r', addr: S.nw >> 1 & 127 }); ev('osRead'); if (S.nw >= 256) ev('outWrapRead'); }
    } else if (active && !have && W.run && S.nw > 0) ev('osWaitsBand');
    W.osEnd = pipe ? (S.q[0] && S.nw < S.q[0].end ? S.q[0] : S.q[1]) : { end: C.tot, lb: C.lb, job: S.cj };
    if (W.transfer) ev('sent');
    W.jobEnd = pipe && W.transfer && S.q[0] && S.sent + 1 === S.q[0].end;
    // ---- input side
    const I = S.inp;
    W.kDone = I.k === L.kw; const iIn = I.i === L.iw;
    let kOk = W.loadK && !W.kDone, iOk = W.loadI && !iIn, pendW = !!I.pend;
    if (pipe) {
      if (kOk && busyW[I.k & 1]) { kOk = false; if (S.host.left) ev('kWaitsWriter'); }
      const rowFree = S.c === 'IDLE' || I.row < S.rel, bb = busy0[I.row & 1];
      pendW = !!I.pend && !busy0[I.pend.bank];
      if (I.pend && !pendW) ev('tailWaits');
      if (iOk) { W.inWait = !rowFree ? 'row' : bb ? 'bank' : (I.pend && !pendW) ? 'tail' : ''; if (W.inWait === 'row') ev('iWaitsRow'); if (W.inWait === 'bank') ev('iWaitsBank'); iOk = !W.inWait; }
      if ((W.loadK || W.loadI) && S.c !== 'IDLE') ev('overlap');
    }
    W.inReady = kOk || iOk;
    W.hostIn = S.host.left > 0 && !stall(cfg.in, t);
    if (W.inReady && S.host.left > 0 && !W.hostIn) ev('inStall');
    W.take = W.inReady && W.hostIn;
    W.word = S.host.left > 0 ? hostWord(J[S.host.acc - 1], S.host.idx) : null;
    W.A = null;
    if (W.take && W.loadK) {
      const a = 128 + (pipe ? 32 * S.slot : 0) + (I.k >> 1);
      W.ports.push({ mem: 'out', bank: I.k & 1, port: 0, who: 'kW', rw: 'w', addr: a, data: W.word, mask: 15 }); ev('kWord'); if (pipe && S.slot) ev('kSlot1');
    }
    if (W.take && W.loadI && !I.fin) {
      const A = W.A = realign(I, L.N, W.word); A.bank = I.row & 1; A.addr = (((I.row >> 1) << 4) + (I.col >> 2)) & 511; A.row = I.row;
      W.ports.push({ mem: 'img', bank: A.bank, port: 0, who: 'iA', rw: 'w', addr: A.addr, data: A.c.slice(0, 4), mask: pre(A.n) });
      ev(A.ends ? 'iRowEnds' : 'iWord'); if (A.ends && A.n > 4) ev('tailMade'); if (A.ends && A.m < 4 && I.row < L.N - 1) ev('rowSplit');
    }
    if (pendW) { W.ports.push({ mem: 'img', bank: I.pend.bank, port: 0, who: 'iB', rw: 'w', addr: I.pend.addr, data: I.pend.d, mask: I.pend.m }); ev('tailWrite'); if (W.A) ev('tailAndNext'); }
    W.pendW = pendW;
    W.iDone = iIn && !I.pend;
    // ---- controller
    const bandPx = Math.min((S.r0 + 8) * C.wout, C.wout * C.wout);
    W.room = pipe ? (S.cBase + Math.ceil(bandPx / 4) - S.sent <= 256) : bandPx <= S.sent * 4 + 1024;
    W.bandStart = S.c0 === 0 && S.u === 0 && S.idx === 0;
    W.issue = W.run && !S.seqDone && (!W.bandStart || (W.room && W.phase === 0));
    if (W.run && !S.seqDone && W.bandStart && !W.room) ev('roomWait');
    if (W.issue && W.bandStart) ev('bandStart');
    if (W.issue && S.u === 0 && S.idx === 0) ev('tileStart');
    const per = P(S.cj), sl = C.K + 7;
    W.isSh = S.idx < sl; W.isMac = S.idx >= 7 && W.isSh; W.isFirst = W.isMac && S.u === 0 && S.idx === 7;
    W.isLast = W.isMac && S.u === C.K - 1 && S.idx === sl - 1; W.rowEnd = S.idx === per - 1;
    W.lastT = S.c0 + 8 >= C.wout; W.lastB = S.r0 + 8 >= C.wout;
    if (W.issue && !W.isSh) ev('padding');
    W.take2 = pipe && S.f === 'WAIT' && S.c === 'IDLE' && S.oCount !== 2;
    if (pipe && S.f === 'WAIT' && S.c === 'IDLE' && S.oCount === 2) ev('queueFull');
    if (W.take2) ev('take');
    if (pipe && S.q.length === 2 && S.ov) ev('twoJobsOut');
    if (S.c === 'FLUSH') ev('flush');
    return W;
  }
  function clock(S, W) {
    const t = S.t, L = J[S.lj], C = J[S.cj], I = S.inp, H = S.host;
    // memories: reads see the old content
    const get = who => { const p = W.ports.find(q => q.who === who); return p ? rd(S[p.mem][p.bank], p.addr) : null; };
    const fdData = W.fd.map((f, i) => f.r ? get('f' + i) : null), wtData = get('wt'), osData = get('os');
    const px = S.s2.map((q, i) => q ? S.wq[i][q.lane] : 0);
    for (const p of W.ports) if (p.rw === 'w') wr(S[p.mem][p.bank], p.addr, p.data, p.mask);
    // array numbers (pe.v): MAC with the token in this row, result chain moves up
    { const A = S.A, V = valOf(cfg), ores = A.res.slice(), orv = A.rv.slice(), top = ores.slice(0, 8), M = J[S.cj].M, sh = J[S.cj].s;
      for (let i = 0; i < 8; i++) { const tk = S.tok[i]; for (let j = 0; j < 8; j++) { const n = 8 * i + j; let nx = A.acc[n]; A.mac[n] = tk && tk.mac ? 1 : 0;
        if (tk && tk.mac) { nx = (tk.first ? 0 : A.acc[n]) + V(S.x[n]) * V(tk.w); A.acc[n] = nx; }
        const fin = tk && tk.mac && tk.last; A.res[n] = fin ? nx : i < 7 ? ores[n + 8] : 0; A.rv[n] = fin ? 1 : i < 7 ? orv[n + 8] : 0; } }
      rescaleClock(A, top, orv[0], M, sh); }
    // array: pixels move left where the incoming token says shift
    for (let i = 0; i < 8; i++) {
      const tk = i === 0 ? S.w2 : S.tok[i - 1];
      if (tk && tk.sh) { for (let j = 0; j < 7; j++) S.x[8 * i + j] = S.x[8 * i + j + 1]; S.x[8 * i + 7] = px[i]; }
    }
    const tok0 = S.w2 ? { ...S.w2, w: S.wwq[S.w2.lane] } : null;
    for (let i = 7; i > 0; i--) S.tok[i] = S.tok[i - 1];
    S.tok[0] = tok0;
    // feeders
    for (let i = 0; i < 8; i++) {
      if (S.s1[i] && S.s1[i].data) S.wq[i] = S.s1[i].data;
      S.s2[i] = S.s1[i];
      const f = W.fd[i]; S.s1[i] = f.c ? { lane: f.c.col & 3, data: fdData[i], R: (f.c.row + i) & 127, C: f.c.col } : null;
    }
    for (let i = 8; i > 1; i--) S.ch[i] = S.ch[i - 1];
    S.ch[1] = W.fd[0].c;
    if (S.w1 && S.w1.data) S.wwq = S.w1.data;
    S.w2 = S.w1; S.w1 = (S.cmd.sh || S.cmd.mac) ? { ...S.cmd, lane: S.cmd.wi & 3, data: wtData } : null;
    if (S.cmd.last) S.lastAt = t;
    // writer
    S.wp = W.rv ? W.wpNew : null;
    if (S.rdyUp !== null) { S.wReady = S.rdyUp; }
    S.rdyUp = null;
    if (W.rv) {
      const T = S.tile, TJ = J[T.job];
      if (S.rowIdx === 7 && T.lastT) S.rdyUp = T.base + (T.lastB ? TJ.tot : ((T.r0 + 8) * TJ.wout) >> 2);
      S.rowIdx = (S.rowIdx + 1) & 7;
    }
    // output side
    const wasDone = S.done;
    if (S.fl) { S.od = S.fl.d; }
    const ov = S.fl ? 1 : W.transfer ? 0 : S.ov;
    S.fl = null;
    if (W.osRead) {
      const e = W.osEnd, last = S.nw + 1 === e.end;
      S.fl = { w: S.nw, d: osData.map((v, l) => last && e.lb && l >= e.lb ? ZERO : v), last, job: e.job }; S.nw++;
    }
    if (W.transfer) { S.sent++; }
    S.ov = ov;
    if (pipe) {
      if (wasDone) { S.q.shift(); S.oCount--; S.finished++; }
      S.done = W.jobEnd ? 1 : 0;
    }
    // input side
    const oldPend = I.pend;
    if (W.take && W.loadK) I.k++;
    if (W.take && W.loadI) I.i++;
    if (W.pendW) I.pend = null;
    if (W.A) {
      if (W.A.ends && W.A.n > 4) I.pend = { bank: W.A.bank, addr: (W.A.addr + 1) & 511, d: [...W.A.c.slice(4, 7), 0], m: pre(W.A.n - 4), row: W.A.row };
      realignClock(I, W.A, L.N, W.word, 64);
    }
    if (W.take) { H.left--; H.idx++; }
    // controller
    const c = { sh: 0, mac: 0, first: 0, last: 0, wi: S.cmd.wi, row: S.cmd.row, col: S.cmd.col, job: S.cj, u: S.cmd.u, c0: S.cmd.c0, r0: S.cmd.r0 };
    if (pipe) {
      if (W.issue && W.bandStart) { S.relW = 16; S.relP = S.r0; }
      else if (S.relW) { S.relW--; if (!S.relW) S.rel = S.relP; }
    }
    let seqNow = 0;
    if (W.issue) {
      Object.assign(c, { sh: +W.isSh, mac: +W.isMac, first: +W.isFirst, last: +W.isLast, wi: S.wi, row: S.r0 + S.u, col: S.c0 + S.idx, u: S.u, c0: S.c0, r0: S.r0, idx: S.idx });
      if (W.isMac) S.wi = W.isLast ? 0 : S.wi + 1;
      if (W.isLast) S.tile = { r0: S.r0, c0: S.c0, lastT: W.lastT, lastB: W.lastB, job: S.cj, base: S.cBase };
      if (W.rowEnd) {
        S.idx = 0;
        if (S.u === C.K - 1) {
          S.u = 0; if (W.lastT && W.lastB) seqNow = 1;
          if (W.lastT) { S.c0 = 0; S.r0 += 8; } else S.c0 += 8;
        } else S.u++;
      } else S.idx++;
    }
    S.cmd = c;
    const oldSeq = S.seqDone; if (seqNow) S.seqDone = 1;
    if (!pipe) {
      const st = S.st;
      if (W.accept) S.st = 'LOAD_KERNEL';
      else if (st === 'LOAD_KERNEL' && W.kDone) S.st = 'LOAD_IMAGE';
      else if (st === 'LOAD_IMAGE' && W.iDone) S.st = 'COMPUTE';
      else if (st === 'COMPUTE' && oldSeq) S.st = 'FINISH';
      else if (st === 'FINISH' && S.sent - (W.transfer ? 1 : 0) === C.tot) S.st = 'DONE';
      else if (st === 'DONE') { S.st = 'IDLE'; S.finished++; }
      S.ready = +(S.st === 'IDLE' && t >= 3);
      if (W.accept) { S.lj = S.cj = H.acc; S.inp = inInit(); S.r0 = S.c0 = S.u = S.idx = S.wi = 0; S.seqDone = 0; S.nw = S.sent = 0; S.ov = 0; S.fl = null; S.wReady = 0; S.rowIdx = 0; }
    } else {
      if (S.c === 'IDLE' && W.take2) { S.c = 'RUN'; S.seqDone = 0; S.rel = 0; S.relW = 0; }
      else if (S.c === 'RUN' && oldSeq) { S.c = 'FLUSH'; S.flush = 0; }
      else if (S.c === 'FLUSH') { if (S.flush === 15) S.c = 'IDLE'; S.flush++; }
      if (W.take2) {
        S.cj = S.lj; S.cslot = S.slot; S.cBase = S.nextBase; S.nextBase += L.tot; S.oCount++;
        S.q.push({ end: S.nextBase, lb: L.lb, job: S.lj }); S.r0 = S.c0 = S.u = S.idx = S.wi = 0;
      }
      if (W.accept) { S.f = 'KERNEL'; S.slot ^= 1; S.lj = H.acc; S.inp = inInit(); }
      else if (S.f === 'KERNEL' && W.kDone) S.f = 'IMAGE';
      else if (S.f === 'IMAGE' && W.iDone) S.f = 'WAIT';
      else if (S.f === 'WAIT' && W.take2) S.f = 'IDLE';
      S.ready = +(S.f === 'IDLE' && t >= 3);
    }
    if (W.accept) { H.left = J[H.acc].kw + J[H.acc].iw; H.idx = 0; H.acc++; }
    S.t++;
  }
  return { J, S0, comb, clock, lanes: [['img', 0, 0], ['img', 1, 0], ['img', 0, 1], ['img', 1, 1], ['out', 0, 0], ['out', 1, 0], ['out', 0, 1], ['out', 1, 1]] };
}

// =============================================================================
// BASE-OPTIMIZED (24-row ring, bottom feeder, weight prefetch, 16-row output buffer)
// =============================================================================
function BO(cfg) {
  const J = prep(cfg), NJ = J.length, RING = 24;
  const nt = () => ({ sh: 0, mac: 0, first: 0, load: 0, cap: 0, drain: 0, emit: 0, bot: 0, pop: 0, lane: 0, slot: 0, col: 0 });
  const S0 = {
    t: 0, host: hostInit(), ready: 0, st: 'IDLE', cj: 0, inp: inInit(), seqDone: 0, r0: 0, c0: 0, u: 0, idx: 0, wi: 0, r0s: 0,
    drainCnt: 0, freeWait: 0, freeRow: 0, cmd: nt(), ch: Array.from({ length: 9 }, () => null),
    s1: Array(8).fill(null), s2: Array(8).fill(null), wq: Array.from({ length: 8 }, E4),
    b1: null, lo: E4(), hi: E4(), w1: nt(), w2: nt(), head: E4(), next: E4(), cnt: 0, wfl: null, fetch: 0,
    tok: Array.from({ length: 8 }, () => null), x: new Int32Array(64), s: new Int32Array(64), trv: 0, rs1: 0, rs2: 0,
    tr0: 0, tc0: 0, rowIdx: 0, wp: null, rdyUp: null, rowsReady: 0,
    rowsRead: 0, rdw: 0, flushed: 0, fl: null, od: E4(), ov: 0, skid: null, hold: [], sent: 0, finished: 0,
    img: mems(2, 256), out: mems(1, 256), A: arrInit()
  };
  const geo = J.map(j => { const len = up4(j.K), s0 = len - j.K >= 2 ? 5 : 9; return { len, s0, len0: up4(s0 + j.K + 7), kps: s0 + j.K + 6 }; });
  const mod = s => s >= RING ? s - RING : s;
  function comb(S) {
    const t = S.t, W = { ev: [], ports: [], phase: (t + 1) & 3 }, ev = e => W.ev.push(e), C = J[S.cj], G = geo[S.cj], I = S.inp;
    W.start = S.host.acc < NJ && S.host.left === 0; W.accept = S.ready && W.start && S.st === 'IDLE'; if (W.accept) ev('accept');
    W.loadK = S.st === 'LOAD_KERNEL'; W.loadI = W.run = S.st === 'COMPUTE'; const active = W.run || S.st === 'FINISH';
    const p0 = [0, 0], p1 = [0, 0];
    W.fd = [];
    for (let i = 0; i < 8; i++) {
      const c = i === 0 ? S.cmd : S.ch[i]; let r = null;
      if (c && c.sh && (c.col & 3) === 0) {
        const s = mod(c.slot + i), R = c.row + i; r = { R, slot: s, bank: s & 1, addr: ((s >> 1) << 4) | (c.col >> 2 & 15) };
        W.ports.push({ mem: 'img', bank: r.bank, port: i < 4 ? 0 : 1, who: 'f' + i, rw: 'r', addr: r.addr });
        (i < 4 ? p0 : p1)[r.bank] = 1;
        if (R >= C.N) ev('rowOutside'); if (c.col >= C.N) ev('colOutside'); if (c.col >= 64) ev('colOver64'); if (R >= RING && R < C.N) ev('ringRead');
      }
      W.fd.push({ c: c && (c.sh) ? c : null, r });
    }
    if (W.ports.length) ev('fRead');
    if (W.ports.length > 1) ev('twoReads');
    const small = C.K <= 4, b = S.ch[8]; W.bt = null;
    if (b && (b.bot || (b.cap && small))) {
      const s = mod(b.slot + 8), c7 = b.bot ? b.col : b.col - 1, w0 = (c7 >> 3 << 1) & 15, bank = s & 1, base = (s >> 1) << 4;
      W.bt = { R: b.row + 8, slot: s, bank, lo: null, hi: null, c0: c7 & ~7 };
      if (b.bot) { W.bt.lo = base | w0; W.ports.push({ mem: 'img', bank, port: 1, who: 'bt', rw: 'r', addr: base | w0 }); p1[bank] = 1; if (!small) { W.bt.hi = base | w0 | 1; W.ports.push({ mem: 'img', bank, port: 0, who: 'bt', rw: 'r', addr: base | w0 | 1 }); p0[bank] = 1; ev('btBoth'); } }
      else { W.bt.hi = base | w0 | 1; W.bt.hi1 = 1; W.ports.push({ mem: 'img', bank, port: 1, who: 'bt', rw: 'r', addr: base | w0 | 1 }); p1[bank] = 1; ev('btSecond'); }
      ev('btRead'); if (b.row + 8 >= C.N) ev('btOutside');
    }
    // ---- weight prefetch
    W.pop = S.w2.pop; W.after = S.cnt + (S.wfl ? 1 : 0) - (W.pop ? 1 : 0);
    W.req = active && W.after <= 1; W.wt = null; W.wtBusy0 = [0, 0];
    if (W.req) {
      let g = null;
      if (!p1[0]) g = [0, 1]; else if (!p1[1]) g = [1, 1]; else if (!p0[0]) g = [0, 0]; else if (!p0[1]) g = [1, 0];
      if (g) {
        W.wt = { kw: S.fetch, bank: g[0], port: g[1], addr: 192 + S.fetch };
        W.ports.push({ mem: 'img', bank: g[0], port: g[1], who: 'wt', rw: 'r', addr: 192 + S.fetch });
        ev('wtRead'); ev(g[1] ? (g[0] ? 'wtBank1' : 'wtBank0') : 'wtPort0'); if (!g[1]) W.wtBusy0[g[0]] = 1;
      } else ev('wtRefused');
    }
    if (W.pop && S.cnt === 1) ev('headFromSram');
    const busy = [p0[0] || W.wtBusy0[0], p0[1] || W.wtBusy0[1]];
    // ---- input side
    W.kDone = I.k === C.kw; W.take = false; W.A = null;
    const pendBlocked = !!I.pend && busy[I.pend.bank]; W.pendW = !!I.pend && !pendBlocked; if (pendBlocked) ev('tailWaits');
    let ok = W.loadK && !W.kDone;
    if (W.loadI && !I.fin) {
      W.inWait = !(I.row - S.freeRow < RING) ? 'ring' : busy[I.row & 1] ? 'bank' : pendBlocked ? 'tail' : '';
      if (W.inWait === 'ring') ev('ringFull'); if (W.inWait === 'bank') ev('iWaitsBank'); ok = !W.inWait;
    }
    W.inReady = ok; W.hostIn = S.host.left > 0 && !stall(cfg.in, t); if (ok && S.host.left > 0 && !W.hostIn) ev('inStall');
    W.take = ok && W.hostIn; W.word = S.host.left > 0 ? hostWord(C, S.host.idx) : null;
    if (W.take && W.loadK) { for (const bk of [0, 1]) W.ports.push({ mem: 'img', bank: bk, port: 0, who: 'kW', rw: 'w', addr: 192 + I.k, data: W.word, mask: 15 }); ev('kWord'); }
    if (W.take && W.loadI) {
      const A = W.A = realign(I, C.N, W.word); A.bank = I.row & 1; A.addr = (I.slot >> 1) << 4 | (I.col >> 2); A.row = I.row;
      W.ports.push({ mem: 'img', bank: A.bank, port: 0, who: 'iA', rw: 'w', addr: A.addr, data: A.c.slice(0, 4), mask: pre(A.n) });
      ev(A.ends ? 'iRowEnds' : 'iWord'); if (A.ends && A.n > 4) ev('tailMade'); if (I.row >= RING) ev('ringReuse'); if (S.cmd.sh) ev('loadWhileCompute');
    }
    if (W.pendW) { W.ports.push({ mem: 'img', bank: I.pend.bank, port: 0, who: 'iB', rw: 'w', addr: I.pend.addr, data: I.pend.d, mask: I.pend.m }); ev('tailWrite'); }
    W.iDone = I.fin && !I.pend; W.rowsDone = W.iDone ? C.N : I.pend ? I.row - (I.fin ? 0 : 1) : I.row; if (I.fin && I.pend) W.rowsDone = I.row - 1;
    // ---- writer
    W.rv = !!S.rs2; W.wr = null; W.wpNew = null;
    if (W.rv) {
      const r = S.tr0 + S.rowIdx, a = (r & 15) << 4 | (S.tc0 >> 2 & 15), d = [], m = [0, 0];
      for (let j = 0; j < 8; j++) { const o = r < C.wout && S.tc0 + j < C.wout; d.push(o ? code(S.cj, OUT, r, S.tc0 + j) : 0); if (o) m[j >> 2] |= 1 << (j & 3); }
      W.row = { r, c0: S.tc0, inside: r < C.wout };
      if (m[0]) W.wr = { a, d: d.slice(0, 4), m: m[0], who: 'wA' }; if (m[1]) W.wpNew = { a: a + 1, d: d.slice(4), m: m[1], who: 'wB' };
      ev('tileRow'); if (r >= C.wout) ev('rowDropped'); else if (S.tc0 + 7 >= C.wout) ev('colMasked'); if (r >= 16 && r < C.wout) ev('outWrap');
    } else if (S.wp) W.wr = S.wp;
    if (W.wr) W.ports.push({ mem: 'out', bank: 0, port: 0, who: W.wr.who, rw: 'w', addr: W.wr.a, data: W.wr.d, mask: W.wr.m });
    // ---- output side
    W.transfer = !!S.ov && !stall(cfg.out, t); if (S.ov && !W.transfer) ev('outStall');
    const occ = S.ov + (S.skid ? 1 : 0) + (S.fl ? 1 : 0) - (W.transfer ? 1 : 0), room = occ < 2, all = S.rowsRead === C.wout;
    const lastW = Math.ceil(C.wout / 4) - 1; W.osRead = null; W.flush = false;
    if (active && room && !all && S.rowsRead < S.rowsReady) {
      W.osRead = { r: S.rowsRead, w: S.rdw, addr: (S.rowsRead & 15) << 4 | S.rdw, n: S.rdw === lastW ? (C.wout % 4 || 4) : 4, end: S.rdw === lastW };
      W.ports.push({ mem: 'out', bank: 0, port: 1, who: 'os', rw: 'r', addr: W.osRead.addr }); ev('osRead');
    } else if (active && !room && S.rowsRead < S.rowsReady) ev('osNoRoom');
    if (active && room && all && !S.flushed && !S.fl && S.hold.length) { W.flush = true; ev('flushWord'); }
    W.pk = null;
    if (S.fl) { const c = [...S.hold, ...S.fl.d]; const emit = S.fl.flush || c.length >= 4; W.pk = { c, emit }; if (emit && S.hold.length) ev('mixedWord'); }
    if (S.skid) ev('skid'); if (W.transfer) ev('sent');
    // ---- controller
    const row0 = S.u === 0, lastrow = S.u === C.K - 1, i = S.idx;
    W.need = S.r0 + S.u + (lastrow ? 8 : 9); W.rowsOk = W.iDone || W.rowsDone >= W.need; W.room = S.r0 <= S.rowsRead + 8;
    W.rowStart = i === 0; W.bandStart = S.c0 === 0 && row0 && i === 0;
    W.issue = W.run && !S.seqDone && (!W.rowStart || (W.phase === 0 && W.rowsOk && (!W.bandStart || W.room)));
    if (W.run && !S.seqDone && W.rowStart && W.phase === 0) { if (!W.rowsOk) ev('rowsWait'); else if (W.bandStart && !W.room) ev('roomWait'); }
    W.rowEnd = i === (row0 ? G.len0 : G.len) - 1;
    W.isSh = row0 ? i >= G.s0 && i <= G.kps : i !== 0 && i < C.K; W.isMac = row0 ? i >= G.s0 + 7 && i <= G.kps : i < C.K;
    const v0 = row0 ? i === G.s0 + 7 : i === 0, v1 = row0 ? i === G.s0 + 8 : i === 1;
    W.isLoad = !row0 && i === 0; W.isFirst = row0 && v0; W.isLast = lastrow && W.isMac && i === (row0 ? G.kps : C.K - 1);
    W.isCap = v1 && !lastrow; W.isBot = v0 && !lastrow; W.col = row0 ? S.c0 + i - G.s0 : S.c0 + i + 7;
    W.lastT = S.c0 + 8 >= C.wout; W.lastB = S.r0 + 8 >= C.wout;
    if (W.issue && W.bandStart) ev('bandStart'); if (W.issue && row0 && i === 0) ev('tileStart'); if (S.cmd.load) ev('shadowLoad');
    W.allSent = S.sent === C.tot;
    return W;
  }
  function clock(S, W) {
    const t = S.t, C = J[S.cj], I = S.inp, H = S.host;
    const get = (who, port) => { const p = W.ports.find(q => q.who === who && q.rw === 'r' && (port === undefined || q.port === port)); return p ? rd(S[p.mem][p.bank], p.addr) : null; };
    const fdD = W.fd.map((f, i) => f.r ? get('f' + i) : null), wtD = get('wt'), osD = get('os');
    const btLo = W.bt && W.bt.lo !== null ? get('bt', 1) : null, btHi = W.bt && W.bt.hi !== null ? get('bt', W.bt.hi1 ? 1 : 0) : null;
    const px = S.s2.map((q, i) => q ? S.wq[i][q.lane] : 0);
    for (const p of W.ports) if (p.rw === 'w') wr(S[p.mem][p.bank], p.addr, p.data, p.mask);
    // ---- array numbers (pe.v): MAC, else drain takes the sum of the PE below
    { const A = S.A, V = valOf(cfg), oacc = A.acc.slice(), M = J[S.cj].M, sh = J[S.cj].s;
      for (let i = 0; i < 8; i++) { const tk = S.tok[i]; for (let j = 0; j < 8; j++) { const n = 8 * i + j; A.mac[n] = tk && tk.mac ? 1 : 0;
        if (tk && tk.mac) A.acc[n] = (tk.first ? 0 : oacc[n]) + V(S.x[n]) * V(tk.w); else if (tk && tk.drain) A.acc[n] = i < 7 ? oacc[n + 8] : 0; } }
      rescaleClock(A, oacc.slice(0, 8), S.trv ? 1 : 0, M, sh); }
    // ---- array: x window, shadows
    const ox = S.x.slice(), os = S.s.slice(), bpx = [...S.lo, ...S.hi];
    for (let i = 0; i < 8; i++) {
      const inn = i === 0 ? S.w2 : S.tok[i - 1], cur = S.tok[i];
      for (let j = 0; j < 8; j++) {
        const n = 8 * i + j;
        if (inn && inn.load) S.x[n] = os[n]; else if (inn && inn.sh) S.x[n] = j === 7 ? px[i] : ox[n + 1];
        if (cur && cur.cap) S.s[n] = i === 7 ? bpx[j] : ox[n + 8];
      }
    }
    const tok0 = { ...S.w2, w: S.head[S.w2.lane] };
    S.rs2 = S.rs1; S.rs1 = S.trv; S.trv = S.w2.emit;
    for (let i = 7; i > 0; i--) S.tok[i] = S.tok[i - 1]; S.tok[0] = tok0;
    // ---- feeders
    for (let i = 0; i < 8; i++) {
      if (S.s1[i] && S.s1[i].data) S.wq[i] = S.s1[i].data;
      S.s2[i] = S.s1[i]; const f = W.fd[i]; S.s1[i] = f.c ? { lane: f.c.col & 3, data: fdD[i], R: f.c.row + i, C: f.c.col } : null;
    }
    if (S.b1) { if (S.b1.lo) S.lo = S.b1.lo; if (S.b1.hi) S.hi = S.b1.hi; }
    S.b1 = W.bt ? { lo: btLo, hi: btHi, R: W.bt.R } : null;
    for (let i = 8; i > 1; i--) S.ch[i] = S.ch[i - 1]; S.ch[1] = S.cmd;
    // ---- weight queue
    const arr = S.wfl;
    if (W.pop) { S.head = S.cnt === 2 ? S.next : (arr || E4()); if (arr) S.next = arr; }
    else if (arr) { if (S.cnt === 0) S.head = arr; else S.next = arr; }
    S.cnt = W.after; S.wfl = W.wt ? wtD : null; if (W.wt) S.fetch = S.fetch === C.kw - 1 ? 0 : S.fetch + 1;
    S.w2 = S.w1; S.w1 = S.cmd;
    // ---- writer
    S.wp = W.rv ? W.wpNew : null; if (S.rdyUp !== null) S.rowsReady = S.rdyUp; S.rdyUp = null;
    if (W.rv) {
      const lt = S.tc0 + 8 >= C.wout, lb = S.tr0 + 8 >= C.wout;
      if (S.rowIdx === 7) { if (lt) { S.rdyUp = lb ? C.wout : S.tr0 + 8; S.tc0 = 0; S.tr0 += 8; } else S.tc0 += 8; }
      S.rowIdx = (S.rowIdx + 1) & 7;
    }
    // ---- output side
    const emit = W.pk && W.pk.emit, headFree = !S.ov || (W.transfer && !S.skid); let ew = null;
    if (W.pk) { const c = W.pk.c; if (emit) { ew = c.slice(0, 4); while (ew.length < 4) ew.push(ZERO); S.hold = c.slice(4); } else S.hold = c; }
    const sk = S.skid;
    if (W.transfer && sk) S.od = sk; else if (emit && headFree) S.od = ew;
    S.ov = W.transfer ? +(!!sk || !!emit) : emit ? 1 : S.ov;
    if (emit && !headFree) S.skid = ew; else if (W.transfer) S.skid = null;
    S.fl = W.osRead ? { d: osD.slice(0, W.osRead.n), r: W.osRead.r } : W.flush ? { d: [], flush: 1 } : null;
    if (W.osRead) { if (W.osRead.end) { S.rdw = 0; S.rowsRead++; } else S.rdw++; }
    if (W.flush) S.flushed = 1; if (W.transfer) S.sent++;
    // ---- input side
    if (W.take && W.loadK) I.k++;
    if (W.pendW) I.pend = null;
    if (W.A) { if (W.A.ends && W.A.n > 4) I.pend = { bank: W.A.bank, addr: W.A.addr + 1, d: [...W.A.c.slice(4, 7), 0], m: pre(W.A.n - 4), row: W.A.row }; realignClock(I, W.A, C.N, W.word, RING); }
    if (W.take) { H.left--; H.idx++; }
    // ---- controller
    const c = nt(); c.slot = S.cmd.slot; c.col = S.cmd.col; c.row = S.cmd.row;
    c.drain = +(S.drainCnt !== 0 && !(S.drainCnt & 1)); c.emit = S.drainCnt & 1;
    S.drainCnt = W.issue && W.isLast ? 1 : S.drainCnt ? (S.drainCnt + 1) & 15 : 0;
    if (W.issue && W.rowEnd && S.u === C.K - 1 && W.lastT) S.freeWaitN = 15; else S.freeWaitN = S.freeWait ? S.freeWait - 1 : 0;
    if (S.freeWait === 1) S.freeRow = S.r0; S.freeWait = S.freeWaitN;
    const oldSeq = S.seqDone;
    if (W.issue) {
      Object.assign(c, { sh: +W.isSh, mac: +W.isMac, first: +W.isFirst, load: +W.isLoad, cap: +W.isCap, bot: +W.isBot, pop: +(W.isMac && ((S.wi & 3) === 3 || W.isLast)), lane: S.wi & 3, slot: mod(S.r0s + S.u), col: W.col, row: S.r0 + S.u, u: S.u, wi: S.wi, r0: S.r0, c0: S.c0, idx: S.idx, last: +W.isLast });
      if (W.isMac) S.wi = W.isLast ? 0 : S.wi + 1;
      if (W.rowEnd) {
        S.idx = 0;
        if (S.u === C.K - 1) { S.u = 0; if (W.lastT && W.lastB) S.seqDone = 1; if (W.lastT) { S.c0 = 0; S.r0 += 8; S.r0s = S.r0s >= 16 ? S.r0s - 16 : S.r0s + 8; } else S.c0 += 8; } else S.u++;
      } else S.idx++;
    }
    S.cmd = c;
    const st = S.st;
    if (W.accept) S.st = 'LOAD_KERNEL'; else if (st === 'LOAD_KERNEL' && W.kDone) S.st = 'COMPUTE'; else if (st === 'COMPUTE' && oldSeq) S.st = 'FINISH';
    else if (st === 'FINISH' && W.allSent) S.st = 'DONE'; else if (st === 'DONE') { S.st = 'IDLE'; S.finished++; }
    S.ready = +(S.st === 'IDLE' && t >= 3);
    if (W.accept) {
      S.cj = H.acc; S.inp = inInit(); S.r0 = S.c0 = S.u = S.idx = S.wi = S.r0s = 0; S.seqDone = 0; S.freeRow = S.freeWait = 0; S.cnt = 0; S.wfl = null; S.fetch = 0;
      S.rowIdx = S.tr0 = S.tc0 = S.rowsReady = S.rowsRead = S.rdw = S.flushed = S.sent = 0; S.ov = 0; S.skid = null; S.fl = null; S.hold = [];
      H.left = J[H.acc].kw + J[H.acc].iw; H.idx = 0; H.acc++;
    }
    S.t++;
  }
  return { J, S0, comb, clock, geo, lanes: [['img', 0, 0], ['img', 1, 0], ['img', 0, 1], ['img', 1, 1], ['out', 0, 0], ['out', 0, 1]] };
}

// =============================================================================
// WEIGHT-STATIONARY and WS-OPTIMIZED
// =============================================================================
function WS(cfg, opt) {
  const J = prep(cfg), NJ = J.length, RING = opt ? 28 : 64;
  for (const j of J) {
    j.big = j.K > 8; j.split = j.K <= 4; j.step = j.split ? 4 : 2;
    const l = 2 * up4(j.wout + 7); j.L = Math.max(l, j.big ? 88 : 24);
  }
  const fdI = () => ({ dly: 0, tc: 255, ra: 0, v0w: 0, r: 0, ci: 0, s1: null, s2: null, na: E4(), nb: E4(), ca: E4(), cb: E4(), px: 0 });
  const pkI = (q, b) => ({ q, mw: 0, d: E4(), m: 0, p: null, age: 0, b });
  const S0 = {
    t: 0, host: hostInit(), ready: 0, st: 'IDLE', cj: 0, inp: inInit(),
    nr: 0, nci: 0, pend: null, cur: null, j: 0, quiet: 0, wlStart: 0, wlCi: 0, fdStart: null, hist: [0, 0, 0, 0], freeRow: 0, settle: 0,
    c0: null, c1: null, c2: null, fd: Array.from({ length: 8 }, fdI),
    wf: { u0: 0, v0w: 0, n: 16, lane: 0, em: 0, buf: [], s1: null, s2: null, tok: null },
    pl: Array(64).fill(null), tl: Array(64).fill(null), sh: new Int32Array(64), act: new Int32Array(64), full: new Int32Array(64), x: new Int32Array(64),
    xj: 255, xr: 0, xci: 0, enr: 0, enci: 0, r1: [null, null], r2: [null, null], pk: [0, 1, 2, 3].map(b => pkI(0, b)), rdyNew: 0, rdyCnt: 0, wReady: 0,
    nw: 0, fl: null, od: E4(), ov: 0, skid: null, sent: 0, finished: 0,
    img: mems(2, opt ? 256 : 512), out: mems(opt ? 1 : 2, 256)
  };
  const KB = opt ? 224 : 128, kmem = opt ? 'img' : 'out', slotOf = R => opt ? R % 28 : R;
  function comb(S) {
    const t = S.t, W = { ev: [], ports: [], phase: (t + 5) & 7 }, ev = e => W.ev.push(e), C = J[S.cj], I = S.inp;
    W.parity = W.phase & 1;
    W.start = S.host.acc < NJ && S.host.left === 0; W.accept = S.ready && W.start && S.st === 'IDLE'; if (W.accept) ev('accept');
    W.loadK = S.st === 'LOAD_KERNEL'; W.loadI = opt ? S.st === 'COMPUTE' : S.st === 'LOAD_IMAGE'; W.run = S.st === 'COMPUTE'; const active = W.run || S.st === 'FINISH';
    // ---- pixel feeders
    W.fd = S.fd.map((f, i) => {
      const o = { rd: [] }, ph = f.tc & 7, on = f.tc >> 3 !== 31, word = f.v0w + (f.tc >> 3);
      o.head = opt ? (i === 0 || (i === 4 && C.split)) : true;
      const add = b => {
        const R = (f.ra + i + b) & 127, s = slotOf(R), r = { b, R, word, bank: R & 1, addr: opt ? ((s >> 1) << 4 | (word & 15)) : (((R >> 1) & 31) << 4 | (word & 15)), ok: R < C.N };
        o.rd.push(r); W.ports.push({ mem: 'img', bank: r.bank, port: opt ? 1 : (i < 4 ? 0 : 1), who: 'f' + i + (b ? 'B' : 'A'), rw: 'r', addr: r.addr });
        if (R >= C.N) ev('rowOutside'); else if (word * 4 >= C.N) ev('colOutside'); else if (word * 4 + 3 >= C.N) ev('colPartial');
      };
      if (opt) { if (on && ph === i) { add(1); ev('readB'); if (o.head) { add(0); ev('readHeadA'); if (i === 4) ev('head4'); } } }
      else { const pa = (2 * (i % 4) + 2) % 8; if (on && ph === pa) { add(0); ev('readA'); } if (on && ph === (pa + 1) % 8) { add(1); ev('readB'); } }
      const v = (f.tc + 7) & 7; o.b = v & 1; o.l = v >> 1; o.on = on;
      if (opt && on && !o.head && o.l === 0 && !o.b && f.tc >= 8) ev('reuse');
      return o;
    });
    if (opt) W.start4 = 0;
    // ---- psum feeder
    const c = S.c0; W.ps = null;
    if (c && c.rd) {
      W.ps = opt ? { bank: 0, addr: 128 + 64 * c.b + c.m } : { bank: c.b, addr: 160 + c.m };
      W.ports.push({ mem: 'out', bank: W.ps.bank, port: 1, who: 'ps', rw: 'r', addr: W.ps.addr }); ev('psRead');
    }
    // ---- weight feeder
    const F = S.wf; W.wt = null; W.busy = F.n < 16 || !!F.s1 || !!F.s2 || F.buf.length > 0;
    if (F.n < 16 && F.buf.length + (F.s1 ? 1 : 0) + (F.s2 ? 1 : 0) < 2) {
      const n = F.n, u = F.u0 + ((n >> 1) & (C.split ? 3 : 7)), j = F.v0w + (n & 1), bank = u & 1;
      const blocked = opt ? !!I.pend && I.pend.bank === bank : !!W.ps && W.ps.bank === bank;
      if (blocked) ev('wtYields');
      else { W.wt = { n, u, j, bank, addr: KB + ((u >> 1) << 2 | j) }; W.ports.push({ mem: kmem, bank, port: opt ? 0 : 1, who: 'wt', rw: 'r', addr: W.wt.addr }); ev('wtRead'); if (n === 0) ev(W.run && !S.wlFirst && C.big && S.cur ? 'chunkLoad' : 'wtFirst'); if (C.split && n >= 8) ev('splitRepeat'); if (u >= C.K || 4 * j >= C.K) ev('wtZero'); }
    }
    if (F.tok) ev('token');
    // ---- snake exits
    const e1 = S.pl[63], e0 = C.split ? S.pl[31] : null;
    const act = (e, fin) => e && e.v ? e : null;
    W.x1 = act(e1); W.x0 = act(e0);
    W.ps2 = null;
    if (W.x1 && !W.x1.f) {
      const b = W.parity, m = W.x1.m; W.ps2 = opt ? { bank: 0, addr: 128 + 64 * b + m } : { bank: b, addr: 160 + m };
      W.ports.push({ mem: 'out', bank: W.ps2.bank, port: 0, who: 'pw', rw: 'w', addr: W.ps2.addr, data: [W.x1.code, W.x1.code, W.x1.code, 0], mask: 15 }); ev('psWrite');
    }
    // ---- packers -> write channels
    const pd = S.pk.map((p, i) => p.p ? i : -1).filter(i => i >= 0); W.grant = [];
    if (opt) {
      if (pd.length && !W.ps2) {
        const a = i => S.pk[i].p ? S.pk[i].age : -1, o01 = S.pk[0].p && a(0) >= a(1) ? 0 : S.pk[1].p ? 1 : 0, o23 = S.pk[2].p && a(2) >= a(3) ? 2 : S.pk[3].p ? 3 : 2;
        const g = !(S.pk[2].p || S.pk[3].p) || ((S.pk[0].p || S.pk[1].p) && a(o01) >= a(o23)) ? o01 : o23;
        W.grant.push(g); if (pd.length > 1) { ev('oldestFirst'); if (g !== pd[0]) ev('ageMatters'); }
      }
      for (const g of W.grant) { const p = S.pk[g].p; W.ports.push({ mem: 'out', bank: 0, port: 0, who: 'w' + g, rw: 'w', addr: C.big ? p.w & 127 : p.w & 255, data: p.d, mask: p.m }); if (p.w >= (C.big ? 128 : 256)) ev('outWrap'); if (p.m !== 15) ev('partialWord'); }
    } else {
      for (const b of [0, 1]) {
        const g = pd.find(i => (S.pk[i].p.w & 1) === b);
        if (g !== undefined && !(W.ps2 && W.ps2.bank === b)) { W.grant.push(g); const p = S.pk[g].p; W.ports.push({ mem: 'out', bank: b, port: 0, who: 'w' + g, rw: 'w', addr: p.w >> 1 & 127, data: p.d, mask: p.m }); if (p.w >= 256) ev('outWrap'); if (p.m !== 15) ev('partialWord'); }
      }
      if (pd.length > W.grant.length) ev('packWaits');
    }
    if (pd.length) ev('packWrite');
    // ---- output side
    W.transfer = !!S.ov && !stall(cfg.out, t); if (S.ov && !W.transfer) ev('outStall');
    W.osRead = null; const have = S.nw < S.wReady;
    if (opt) {
      const occ = S.ov + (S.skid ? 1 : 0) + (S.fl ? 1 : 0) - (W.transfer ? 1 : 0);
      if (active && have && occ < 2) { if (W.ps) ev('osYields'); else { const a = C.big ? S.nw & 127 : S.nw & 255; W.osRead = { w: S.nw, bank: 0, addr: a }; W.ports.push({ mem: 'out', bank: 0, port: 1, who: 'os', rw: 'r', addr: a }); ev('osRead'); } }
      if (S.skid) ev('skid');
    } else if (active && have && !S.fl && (!S.ov || W.transfer)) {
      const b = S.nw & 1;
      if ((W.ps && W.ps.bank === b) || (W.wt && W.wt.bank === b)) ev('osYields');
      else { W.osRead = { w: S.nw, bank: b, addr: S.nw >> 1 & 127 }; W.ports.push({ mem: 'out', bank: b, port: 1, who: 'os', rw: 'r', addr: W.osRead.addr }); ev('osRead'); }
    }
    if (W.transfer) ev('sent');
    // ---- input side
    const kIn = I.k === C.kw, iIn = I.i === C.iw; let ok = W.loadK && !kIn; W.inWait = '';
    W.freeRow = S.freeRow;
    if (W.loadI && !iIn) {
      if (opt) { W.inWait = !(I.row - S.freeRow < RING) ? 'ring' : W.wt && W.wt.bank === (I.row & 1) ? 'bank' : ''; if (W.inWait === 'ring') ev('ringFull'); if (W.inWait === 'bank') ev('iWaitsKernel'); ok = !W.inWait; } else ok = true;
    }
    W.inReady = ok; W.hostIn = S.host.left > 0 && !stall(cfg.in, t); if (ok && S.host.left > 0 && !W.hostIn) ev('inStall');
    W.take = ok && W.hostIn; W.word = S.host.left > 0 ? hostWord(C, S.host.idx) : null; W.A = null; W.k2 = W.take && W.loadK && C.K === 2;
    const im = W.loadK ? kmem : 'img';
    if (W.k2) {
      W.ports.push({ mem: kmem, bank: 0, port: 0, who: 'kW', rw: 'w', addr: KB, data: W.word, mask: 3 });
      W.ports.push({ mem: kmem, bank: 1, port: 0, who: 'kW', rw: 'w', addr: KB, data: [W.word[2], W.word[3], 0, 0], mask: 3 }); ev('k2'); ev('kWord');
      W.A = realign(I, C.K, W.word);
    } else if (W.take && !I.fin) {
      const A = W.A = realign(I, W.loadK ? C.K : C.N, W.word), s = W.loadK ? I.row : I.slot; A.bank = I.row & 1; A.row = I.row;
      A.addr = W.loadK ? KB + ((I.row >> 1) << 2 | I.col >> 2) : opt ? (s >> 1) << 4 | I.col >> 2 : (((I.row >> 1) << 4) + (I.col >> 2)) & 511;
      W.ports.push({ mem: im, bank: A.bank, port: 0, who: W.loadK ? 'kW' : 'iA', rw: 'w', addr: A.addr, data: A.c.slice(0, 4), mask: pre(A.n) });
      ev(W.loadK ? 'kWord' : A.ends ? 'iRowEnds' : 'iWord'); if (A.ends && A.n > 4) ev(W.loadK ? 'kTail' : 'tailMade'); if (!W.loadK && opt && I.row >= RING) ev('ringReuse');
    }
    if (I.pend) { W.ports.push({ mem: I.pend.mem, bank: I.pend.bank, port: 0, who: I.pend.mem === 'img' && !I.pend.ker ? 'iB' : 'kW', rw: 'w', addr: I.pend.addr, data: I.pend.d, mask: I.pend.m }); if (!I.pend.ker) ev('tailWrite'); }
    // ws: after a job's last segment the feeders coast (tc runs to 248); if the next
    // image is loading, image_ram gives port 0 to the write and the read is dropped
    if (!opt) { const w0 = W.ports.filter(p => p.mem === 'img' && p.rw === 'w').map(p => p.bank); const n = W.ports.length; W.ports = W.ports.filter(p => !(p.mem === 'img' && p.port === 0 && p.rw === 'r' && w0.includes(p.bank))); if (W.ports.length < n) ev('coastLost'); }
    W.kDone = W.loadK && kIn && !I.pend; W.iDone = iIn && !I.pend;
    W.rowsDone = W.loadK ? 0 : I.fin ? (I.pend ? C.N - 1 : C.N) : I.pend ? I.row - 1 : I.row;
    // ---- controller
    W.segLeft = S.nr < C.wout; const fin = !C.big || S.nci === 3;
    const pairEnd = Math.min((S.nr + C.step) * C.wout, C.wout * C.wout); W.room = pairEnd <= S.sent * 4 + (opt && C.big ? 512 : 1024);
    W.need = Math.min(S.nr + (C.big && S.nci >= 2 ? 8 : 0) + (C.split ? 7 : 9), C.N); W.rowsOk = !opt || W.rowsDone >= W.need;
    W.wlOk = !W.busy && !S.wlStart && (!C.split || S.quiet >= 40);
    const open = S.cur && S.j < C.L - 17, can = W.run && !S.pend && !open && W.phase === 0 && W.segLeft;
    W.decide = can && W.wlOk && W.rowsOk && (!fin || W.room);
    if (can && !W.decide) { if (!W.wlOk) ev('wlWait'); if (!W.rowsOk) ev('rowsWait'); if (W.wlOk && W.rowsOk) ev('roomWait'); }
    if (W.decide) ev('decide'); if (S.fdStart) ev('fdStart');
    W.sw = S.pend && S.pend.cnt === 0; if (W.sw) ev('segStart');
    const s = W.sw ? { r: S.pend.r, ci: S.pend.ci, j: 0 } : S.cur ? { r: S.cur.r, ci: S.cur.ci, j: S.j } : null, on = W.sw || (S.cur && S.j < C.L);
    W.slot = null;
    if (s) { const b = s.j & 1, m = s.j >> 1; W.slot = { job: S.cj, j: s.j, b, m, r: s.r, ci: s.ci, v: on && m < C.wout && (!b || s.r + 1 < C.wout) ? 1 : 0, v2: on && C.split && m < C.wout && s.r + 2 + b < C.wout ? 1 : 0, f: !C.big || s.ci === 3, on: !!on }; W.slot.rd = W.slot.v && C.big && s.ci !== 0 ? 1 : 0; }
    W.swap = S.pend && S.pend.cnt === 1;
    if (on && W.slot && !W.slot.v && !W.slot.v2) ev('emptySlot');
    W.seqDone = !W.segLeft && !S.pend && (!S.cur || S.j >= C.L); W.allSent = S.sent === C.tot;
    W.init = opt ? W.loadK || S.settle > 0 : W.loadK || W.loadI;
    return W;
  }
  function clock(S, W) {
    const t = S.t, C = J[S.cj], I = S.inp, H = S.host, F = S.wf;
    const port = who => { const p = W.ports.find(q => q.who === who && q.rw === 'r'); return p ? rd(S[p.mem][p.bank], p.addr) : null; };
    const fdD = W.fd.map((f, i) => f.rd.map(r => ({ ...r, d: port('f' + i + (r.b ? 'B' : 'A')) || E4() }))), psD = port('ps'), wtD = port('wt'), osD = port('os');
    for (const p of W.ports) if (p.rw === 'w') wr(S[p.mem][p.bank], p.addr, p.data, p.mask);
    // ---- snake: psums, weight tokens, swap; pixels run the other way
    const ox = S.x.slice();
    for (let i = 0; i < 8; i++) for (let p = 0; p < 8; p++) S.x[8 * i + p] = p === 7 ? S.fd[i].px : ox[8 * i + p + 1];
    const inS = S.c2, inT = F.tok, pl = S.pl, tl = S.tl;
    let swExit = pl[63] && pl[63].sw;
    for (let s = 63; s >= 0; s--) {
      let pin = s === 0 ? inS : (s === 32 && C.split) ? (inS && { ...inS, r: inS.r + 2, v: inS.v2, code: code(S.cj, PS + inS.ci, inS.r + 2, inS.m) }) : pl[s - 1];
      let tin = s === 0 ? inT : tl[s - 1];
      let mine = tin && (opt ? !S.full[s] : tin.tag === s);
      if (mine) { S.sh[s] = tin.w; if (opt) S.full[s] = 1; else S.full[s] = 1; }
      if (pin && pin.sw) { S.act[s] = S.sh[s]; S.full[s] = 0; }
      S.pl[s] = pin; S.tl[s] = mine ? null : tin;
    }
    // ---- psum feeder pipe
    S.c2 = S.c1 ? { ...S.c1, code: code(S.c1.job, PS + S.c1.ci, S.c1.r, S.c1.m) } : null;
    S.c1 = S.c0 ? { ...S.c0, d: psD ? psD[0] : 0 } : null;
    S.c0 = W.slot && (W.slot.v || W.slot.v2 || W.slot.on) ? { ...W.slot, sw: 0 } : null;
    if (W.swap) S.c0 = { ...(S.c0 || { job: S.cj, j: -1, b: 1, m: 0, r: 0, ci: 0, v: 0, v2: 0, f: 0, rd: 0 }), sw: 1 };
    // ---- pixel feeders
    const prevB = S.fd.map(f => f.cb), starts = S.fd.map(f => f.dly >> 7 & 1);
    const prevI = S.fd.map(f => ({ ra: f.ra, v0w: f.v0w, r: f.r, ci: f.ci }));
    S.fd.forEach((f, i) => {
      const o = W.fd[i], sp = i === 4 && C.split, st = i === 0 || sp ? S.fdStart : starts[i - 1] ? prevI[i - 1] : null;
      // pixel out and nxt -> cur
      const A = opt && !o.head ? prevB[i - 1] : f.na;
      if (o.l === 0) { f.px = o.b ? f.nb[0] : A[0]; if (o.b) f.cb = f.nb; else f.ca = A; } else f.px = o.b ? f.cb[o.l] : f.ca[o.l];
      if (f.s2) for (const r of f.s2) { const m = r.d.map((v, l) => r.ok && r.word * 4 + l < C.N ? v : ZERO); if (r.b) f.nb = m; else f.na = m; }
      f.s2 = f.s1; f.s1 = fdD[i].length ? fdD[i] : null;
      f.dly = (f.dly << 1 | (st ? 1 : 0)) & 255;
      if (st) { f.tc = 0; f.ra = (sp ? st.ra - 2 : st.ra) & 127; f.v0w = st.v0w; f.r = st.r; f.ci = st.ci; } else if (f.tc !== 255) f.tc++;
    });
    // ---- weight feeder
    const mask = (e, d) => d.map((v, l) => e.u < C.K && 4 * e.j + l < C.K ? v : ZERO);
    if (S.wlStart) { F.n = 0; F.lane = 0; F.em = 0; F.buf = []; F.s1 = F.s2 = null; F.tok = null; F.u0 = S.wlCi >> 1 ? 8 : 0; F.v0w = (S.wlCi & 1) * 2; F.ci = S.wlCi; }
    else {
      const push = opt ? F.s2 : F.s1;
      F.tok = F.buf.length ? { w: F.buf[0].d[F.lane], tag: F.em * 4 + F.lane } : null;
      if (F.buf.length) { if (F.lane === 3) { F.buf.shift(); F.em++; } F.lane = (F.lane + 1) & 3; }
      if (push) F.buf.push({ n: push.n, d: mask(push, push.d) });
      F.s2 = opt ? F.s1 : null; F.s1 = W.wt ? { ...W.wt, d: wtD } : null; if (W.wt) F.n++;
    }
    // ---- output writer
    let cand = 0, eor = 0;
    for (const g of W.grant) { S.pk[g].p = null; S.pk[g].age = -1; }
    S.pk.forEach(p => { p.age = p.p ? Math.min(3, p.age + 1) : 0; });
    for (const ex of [0, 1]) {
      const px = S.r2[ex];
      if (px) {
        const g = ex === 0 ? px.b : (C.split ? 2 + px.b : 2 + px.b), P = S.pk[g], l = P.q & 3;
        P.d[l] = code(px.job, OUT, px.r, px.m); P.m |= 1 << l; const er = P.mw === C.wout - 1;
        if (er) { eor = 1; cand = Math.max(cand, P.q + 1 === C.wout * C.wout ? C.tot : (P.q + 1) >> 2); }
        if (l === 3 || er) { if (P.p) S.lost = (S.lost || 0) + 1; P.p = { w: P.q >> 2, d: P.d, m: P.m }; P.age = 0; P.d = E4(); P.m = 0; }
        P.q += er ? (C.split ? 3 * C.wout + 1 : C.wout + 1) : 1; P.mw = er ? 0 : P.mw + 1;
      }
      S.r2[ex] = S.r1[ex]; const e = ex ? W.x1 : W.x0; S.r1[ex] = e && e.f ? { job: e.job, r: e.r + (ex && C.split ? 0 : 0) + e.b, m: e.m, b: e.b } : null;
    }
    if (S.rdyCnt === 1) S.wReady = S.rdyNew;
    if (eor) S.rdyCnt = 8; else if (S.rdyCnt) S.rdyCnt--;
    S.rdyNew = Math.max(S.rdyNew, cand);
    // ---- output side
    if (opt) {
      const hf = !S.ov || (W.transfer && !S.skid), sk = S.skid, a = S.fl;
      if (W.transfer && sk) S.od = sk; else if (a && hf) S.od = a.d;
      S.ov = W.transfer ? +(!!sk || !!a) : a ? 1 : S.ov; if (a && !hf) S.skid = a.d; else if (W.transfer) S.skid = null;
    } else { if (S.fl) S.od = S.fl.d; S.ov = S.fl ? 1 : W.transfer ? 0 : S.ov; }
    S.fl = W.osRead ? { w: S.nw, d: osD.map((v, l) => S.nw === C.tot - 1 && C.lb && l >= C.lb ? ZERO : v) } : null;
    if (W.osRead) S.nw++; if (W.transfer) S.sent++;
    // ---- input side
    I.pend = null;
    if (W.take && W.loadK) I.k++; if (W.take && W.loadI) I.i++;
    if (W.A) {
      if (W.A.ends && W.A.n > 4 && !W.k2) I.pend = { mem: W.loadK ? kmem : 'img', ker: W.loadK, bank: W.A.bank, addr: W.A.addr + 1, d: [...W.A.c.slice(4, 7), 0], m: pre(W.A.n - 4), row: W.A.row };
      realignClock(I, W.A, W.loadK ? C.K : C.N, W.word, RING);
    }
    if (W.take) { H.left--; H.idx++; }
    if (W.loadK && W.kDone) S.inp = inInit();
    // ---- controller
    S.quiet = W.busy || S.wlStart ? 0 : Math.min(63, S.quiet + 1);
    const ws = (W.loadK && W.kDone) || (W.sw && C.big && (!opt || W.segLeft)); if (W.sw) S.wlCi = (S.pend.ci + 1) & 3; if (W.loadK) S.wlCi = 0;
    S.wlStart = +!!ws;
    S.fdStart = W.decide ? { ra: S.nr + (C.big && S.nci >= 2 ? 8 : 0), v0w: C.big && S.nci & 1 ? 2 : 0, r: S.nr, ci: S.nci } : null;
    S.freeRow = S.hist[C.L >= 72 ? 1 : C.L >= 40 ? 2 : 3];
    if (W.sw) { S.cur = { r: S.pend.r, ci: S.pend.ci }; S.pend = null; S.j = 1; } else { if (S.j < 255) S.j++; if (S.pend && S.pend.cnt) S.pend.cnt--; }
    if (W.decide) { S.hist = [S.nr, ...S.hist.slice(0, 3)]; S.pend = { r: S.nr, ci: S.nci, cnt: 16 }; if (C.big && S.nci !== 3) S.nci++; else { S.nci = 0; S.nr += C.step; } }
    const st = S.st; if (S.settle) S.settle--;
    if (W.accept) S.st = 'LOAD_KERNEL'; else if (st === 'LOAD_KERNEL' && W.kDone) S.st = opt ? 'COMPUTE' : 'LOAD_IMAGE'; else if (st === 'LOAD_IMAGE' && W.iDone) S.st = 'COMPUTE';
    else if (st === 'COMPUTE' && W.seqDone) S.st = 'FINISH'; else if (st === 'FINISH' && W.allSent) S.st = 'DONE'; else if (st === 'DONE') { S.st = 'IDLE'; S.finished++; }
    S.ready = +(S.st === 'IDLE' && t >= 3);
    if (W.accept) {
      S.cj = H.acc; const N = J[S.cj], w = N.wout; S.inp = inInit(); S.nr = S.nci = 0; S.pend = S.cur = null; S.j = 0; S.hist = [0, 0, 0, 0]; S.settle = 6;
      S.pk = [0, w, N.split ? 2 * w : 0, N.split ? 3 * w : w].map(q => pkI(q)); S.rdyNew = S.rdyCnt = S.wReady = 0; S.nw = S.sent = 0; S.ov = 0; S.skid = null; S.fl = null;
      H.left = N.kw + N.iw; H.idx = 0; H.acc++;
    }
    S.t++;
  }
  const lanes = opt ? [['img', 0, 0], ['img', 1, 0], ['img', 0, 1], ['img', 1, 1], ['out', 0, 0], ['out', 0, 1]]
    : [['img', 0, 0], ['img', 1, 0], ['img', 0, 1], ['img', 1, 1], ['out', 0, 0], ['out', 1, 0], ['out', 0, 1], ['out', 1, 1]];
  return { J, S0, comb, clock, lanes };
}

const make = (design, cfg) => design === 'base' ? OS(cfg, false) : design === 'pipe' ? OS(cfg, true) : design === 'bopt' ? BO(cfg) : design === 'ws' ? WS(cfg, false) : WS(cfg, true);

// ---- run a whole scenario: per-cycle port users, events, checkpoints ----------
const CK = 128;
function run(design, cfg, max = 60000) {
  const M = make(design, cfg), S = structuredClone(M.S0), nl = M.lanes.length;
  const li = {}; M.lanes.forEach(([m, b, p], i) => li[m + b + p] = i);
  const use = M.lanes.map(() => []), st = [], evs = {}, cks = [], marks = [];
  while (S.t < max && S.finished < M.J.length) {
    if (S.t % CK === 0) cks.push(structuredClone(S));
    const W = M.comb(S);
    for (let i = 0; i < nl; i++) use[i][S.t] = '';
    for (const p of W.ports) use[li[p.mem + p.bank + p.port]][S.t] += (use[li[p.mem + p.bank + p.port]][S.t] ? '!' : '') + p.who;
    for (const e of new Set(W.ev)) { const x = evs[e] || (evs[e] = { n: 0, at: [] }); x.n++; if (x.at.length < 4000) x.at.push(S.t); }
    st[S.t] = M.phaseOf ? M.phaseOf(S) : S.st === 'IDLE' && design === 'pipe' ? [S.f, S.c, S.q.length] : S.st;
    M.clock(S, W);
  }
  const at = t => {
    t = Math.max(0, Math.min(t, st.length - 1));
    const s = structuredClone(cks[Math.floor(t / CK)]);
    while (s.t < t) M.clock(s, M.comb(s));
    return { S: s, W: M.comb(s) };
  };
  return { M, use, st, evs, at, T: st.length, design, cfg, end: S };
}
root.FeederModels = { make, run, dec, code, hostWord, KIND: { IMG, KER, OUT, PS, PAD, ZERO } };
if (typeof module !== 'undefined') module.exports = root.FeederModels;
})(typeof window !== 'undefined' ? window : globalThis);
