'use strict';
/* globals pdfjsLib */
pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';
let doc = null, page = 1, typed = '', hideT = null;
const c = document.getElementById('c'), n = document.getElementById('n');
async function show(p) {
  page = Math.max(1, Math.min(doc.numPages, p));
  const pg = await doc.getPage(page);
  const vp1 = pg.getViewport({ scale: 1 });
  const s = Math.min(innerWidth / vp1.width, innerHeight / vp1.height);
  const vp = pg.getViewport({ scale: s * devicePixelRatio });
  const off = document.createElement('canvas'); off.width = vp.width; off.height = vp.height;
  await pg.render({ canvasContext: off.getContext('2d'), viewport: vp }).promise;
  if (pg.pageNumber !== page) return;
  c.width = vp.width; c.height = vp.height; c.style.width = (vp.width / devicePixelRatio) + 'px'; c.style.height = (vp.height / devicePixelRatio) + 'px';
  c.getContext('2d').drawImage(off, 0, 0);
  n.textContent = page + ' / ' + doc.numPages;
  document.body.classList.add('show'); clearTimeout(hideT); hideT = setTimeout(() => document.body.classList.remove('show'), 1200);
}
addEventListener('keydown', e => {
  const k = e.key;
  if (/^\d$/.test(k)) { typed += k; return; }
  if (k === 'Enter' && typed) { show(+typed); typed = ''; return; }
  typed = '';
  if (['ArrowRight', 'ArrowDown', ' ', 'PageDown', 'Enter', 'n'].includes(k)) show(page + 1);
  else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace', 'p'].includes(k)) show(page - 1);
  else if (k === 'Home') show(1); else if (k === 'End') show(doc.numPages);
  else if (k === 'b' || k === 'B' || k === '.') { const b = document.getElementById('black'); b.style.display = b.style.display === 'block' ? 'none' : 'block'; }
  else if (k === 'Escape' || k === 'q') window.host.presentClose();
});
addEventListener('click', e => show(page + (e.clientX < innerWidth / 3 ? -1 : 1)));
addEventListener('resize', () => doc && show(page));
window.host.presentData().then(async d => { if (!d) return; doc = await pdfjsLib.getDocument({ data: d.pdf, isEvalSupported: false }).promise; show(d.page || 1); });
