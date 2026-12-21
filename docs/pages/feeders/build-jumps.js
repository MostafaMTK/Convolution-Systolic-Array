// node build-jumps.js : finds the cycle of every "Show me" jump and writes jumps.js
const F = require('./models.js'), C = require('./content.js'), fs = require('fs');
const J = {}, cache = {}; let miss = 0;
const want = [];
for (const d of C.order) { const x = C.D[d]; x.life.forEach(l => want.push([d, l[2]])); x.corners.forEach(l => want.push([d, l[2]])); x.tests.forEach(t => t[2].forEach(q => want.push([d, q.slice(0, 3)]))); }
const T = {};
for (const d of C.order) for (const s of C.D[d].sc) { const r = cache[d + s] = F.run(d, C.SC[s]); T[d + '|' + s] = r.T - 1; for (const e in r.evs) if (!C.EV[e]) console.log('no name for event', e); }
for (const [d, [s, e, k]] of want) { const r = cache[d + s]; if (!r) { console.log('scenario not listed', d, s); miss++; continue; } const x = r.evs[e]; if (!x || x.at[k] === undefined) { console.log('MISSING', d, s, e, k, x && x.n); miss++; } else J[[d, s, e, k].join('|')] = x.at[k]; }
fs.writeFileSync('jumps.js', 'window.JUMPS=' + JSON.stringify(J) + ';window.LENS=' + JSON.stringify(T) + ';');
console.log(Object.keys(J).length, 'jumps,', miss, 'missing'); console.log(T);
const cnt = (d, s) => { const r = cache[d + s]; let rd = 0, w = 0; r.M.lanes.forEach(([m, b, p], i) => { if (m === 'img') r.use[i].forEach(u => { if (/^(f|bt)/.test(u)) rd++; }); }); return rd; };
for (const s of ['p1', 'wide', 'big', 'p3']) console.log(s, 'pixel reads', C.order.filter(d => cache[d + s]).map(d => d + ':' + cnt(d, s)).join(' '));
for (const [k, v] of Object.entries(J)) console.log(k, v);
