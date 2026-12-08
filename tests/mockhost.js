// Stand-in for preload.js in browser tests
(() => {
  const post = (u, o) => fetch(u, { method: 'POST', body: JSON.stringify(o) }).then(r => r.json());
  const b64 = s => s ? Uint8Array.from(atob(s), c => c.charCodeAt(0)) : null;
  const deck = new URLSearchParams(location.search).get('deck');
  window.__saved = null; window.__menu = null;
  window.host = {
    launch: async () => deck ? { path: deck } : null,
    read: async p => post('/read', { path: p }),
    openDialog: async () => null,
    save: async (p, text) => { window.__saved = text; return { path: p }; },
    saveAs: async (text) => { window.__saved = text; return { path: '/tmp/x.tex', name: 'x.tex' }; },
    setState: s => { window.__state = s; }, askSave: async () => 'discard', closeNow: () => {}, recent: async () => [],
    reveal: () => {}, native: () => {}, clip: t => { window.__clip = String(t); }, clipRead: async () => window.__clip || '',
    texInfo: async () => ({ pdflatex: '/usr/bin/pdflatex', version: 'TeX Live' }),
    compile: async o => { const r = await post('/compile', { text: o.text, full: true }); r.pdf = b64(r.pdf); return r; },
    compileFrame: async o => { const r = await post('/compile', { text: o.text }); r.pdf = b64(r.pdf); return r; },
    exportPdf: async () => null,
    readFigure: async (rel) => { const r = await post('/fig', { file: rel }); if (r.data) r.data = b64(r.data); return r; },
    pickFigure: async () => 'plot', present: () => {}, presentData: async () => null, presentClose: () => {},
    onMenu: fn => { window.__menu = fn; }
  };
})();
