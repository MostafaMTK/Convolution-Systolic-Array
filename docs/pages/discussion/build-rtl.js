// node build-rtl.js <folder that holds rtl/ and rtl/overlapped/> [show]
// Writes rtl.js (full sources) and checks that every code excerpt in mods.js exists.
const fs = require('fs'), path = require('path'), dir = process.argv[2];
const F = ['conv_accel', 'controller', 'input_side', 'image_ram', 'pixel_feeder', 'bottom_feeder', 'weight_feeder', 'pe', 'pe_array', 'rescale', 'output_writer', 'out_ram', 'output_side'];
const rd = p => fs.existsSync(p) ? fs.readFileSync(p, 'utf8').replace(/\r/g, '').trimEnd() : null, R = { b: {}, p: {} };
for (const f of F) { R.b[f] = rd(path.join(dir, 'rtl', f + '.v')); const o = rd(path.join(dir, 'rtl/overlapped', f + '.v')); if (o) R.p[f] = o; }
R.p.rescale = R.b.rescale;
fs.writeFileSync(path.join(__dirname, 'rtl.js'), 'window.RTL=' + JSON.stringify(R).replace(/</g, '\\u003c') + ';\n');
global.window = { RTL: R }; require('./mods.js'); let bad = 0, n = 0;
for (const m of window.MODS) for (const d of ['b', 'p']) for (const [a, len, t] of m[d].code || []) {
  n++; const L = R[d][m.file].split('\n'), i = L.findIndex(x => x.includes(a));
  if (i < 0) { bad++; console.log('MISSING', d, m.id, a); } else if (process.argv[3]) console.log(`\n## ${d} ${m.id}: ${t}\n` + L.slice(i, i + len).join('\n'));
}
console.log(n, 'code pieces,', bad, 'missing');
