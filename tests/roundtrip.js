/* Round-trip test: every deck in tests/decks splits into frames and blocks and joins back byte for byte.
   Run: node tests/roundtrip.js [--tree] */
'use strict';
const fs = require('fs'), path = require('path');
const TM = require('../renderer/texmodel.js');

const blockTex = b => b.k === 'cont' ? b.headPre + (b.title == null ? '' : b.title) + b.headPost + kidsTex(b.kids) + b.tail + b.foot : b.src;
const kidsTex = ks => ks.map(k => k.lead + blockTex(k)).join('');
const frameTex = f => f.src.slice(0, f.blocksStart) + kidsTex(f.kids) + f.tail + f.src.slice(f.blocksEnd);
function show(b, d) {
  const pad = '  '.repeat(d);
  if (b.k === 'cont') { console.log(pad + '[' + b.env + ']' + (b.title != null ? ' title=' + JSON.stringify(b.title) : '') + (b.ov ? ' ov=' + b.ov : '') + (b.width ? ' w=' + b.width : '') + (b.label ? ' label=' + b.label : '')); b.kids.forEach(k => show(k, d + 1)); }
  else console.log(pad + b.k + ': ' + JSON.stringify(b.src.length > 70 ? b.src.slice(0, 70) + '…' : b.src));
}
let fail = 0;
const dir = path.join(__dirname, 'decks');
for (const f of fs.readdirSync(dir).filter(x => x.endsWith('.tex'))) {
  const text = fs.readFileSync(path.join(dir, f), 'utf8');
  const d = TM.splitDoc(text);
  if (TM.joinDoc(d) !== text) { console.log('FAIL join', f); fail++; continue; }
  let n = 0;
  for (const c of d.chunks) {
    if (c.kind !== 'frame') { if (process.argv.includes('--tree')) console.log('-- between:', JSON.stringify(c.src)); continue; }
    n++;
    const fr = TM.parseFrame(c.src);
    const back = frameTex(fr);
    if (back !== c.src) { console.log('FAIL frame', f, n, '\n--- in\n' + c.src + '\n--- out\n' + back); fail++; }
    if (process.argv.includes('--tree')) { console.log(`== ${f} frame ${n}: title=${fr.title ? JSON.stringify(c.src.slice(...fr.title)) : '-'} sub=${fr.sub ? JSON.stringify(c.src.slice(...fr.sub)) : '-'} (${fr.titleKind}) opts=${fr.opts} ov=${fr.overlay}`); fr.kids.forEach(k => show(k, 1)); }
  }
  console.log((fail ? '' : 'ok   ') + f + ': ' + n + ' frames, ' + d.chunks.length + ' chunks');
}
process.exit(fail ? 1 : 0);
