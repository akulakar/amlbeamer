/* AMLBeamer: the window. The document, the slide sorter, the side pane (slide preview, presentation PDF, LaTeX, log),
   commands, undo, files and typesetting. */
'use strict';
/* globals TM, ED, MathJax, pdfjsLib, CodeMirror */
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const H = window.host;
const S = { doc: null, path: null, name: 'Untitled', dirty: false, saved: '', cur: -1, info: null, zoom: 0,
  deck: null, deckText: null, framePdf: new Map(), side: 'slide', engine: 'pdflatex', pz: { slide: 1, deck: 1 } };
let toastT;
function toast(msg, ms) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, ms || 2600); }
const esc = s => TM.esc(s);
if (window.pdfjsLib) pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';

const TEMPLATE = String.raw`\documentclass[10pt,t]{beamer}

\AtBeginDocument{\usebeamerfont{normal text}}

\usetheme[progressbar=frametitle]{metropolis}
\usepackage[T1]{fontenc}
\usepackage{libertine}
\usepackage{libertinust1math}
\usefonttheme{serif}
\usepackage{metropolismodified}
\usepackage{amsmath,amssymb}
\usepackage{graphicx}
\usepackage{ragged2e}
\usepackage{etoolbox}
\usepackage{xpatch}

% Justify text in frames, blocks and lists
% (beamer hard-codes \raggedright inside its list environments, so patch it out)
\apptocmd{\frame}{}{\justifying}{}
\addtobeamertemplate{block begin}{}{\justifying}
\makeatletter
\patchcmd{\beamer@enum@}{\raggedright}{\justifying}{}{}
\xpatchcmd{\itemize}{\raggedright}{\justifying}{}{}
\patchcmd{\@@description}{\raggedright}{\justifying}{}{}
\makeatother

\title{Title of the talk}
\author{Your Name}
\institute{Your Institution}
\date{\today}

\begin{document}

\begin{frame}
  \titlepage
\end{frame}

\begin{frame}{First slide}
  \begin{itemize}
    \item A first point
    \item A second point, with math: $e^{i\pi}+1=0$
  \end{itemize}
\end{frame}

\end{document}
`;

/* ---------- theme look ----------
   Measured from the PDFs beamer makes (16:9, 11pt): text margin (mm), header strips above the title (mm), a filled
   frame-title bar, its height, sidebars, and the footline. */
const THEMES = {
  default: { m: 10 }, Madrid: { m: 3.8, bar: 1, foot: 'info', balls: 1 }, Boadilla: { m: 3.8, foot: 'info', balls: 1 },
  AnnArbor: { m: 3.8, head: 3.9, bar: 1, foot: 'info', balls: 1, struct: '#002f5f', hl: '#f5c518' }, CambridgeUS: { m: 3.8, head: 3.9, bar: 1, light: 1, foot: 'info', balls: 1, struct: '#a30000' },
  Warsaw: { m: 10, head: 4, bar: 1, foot: 'split', balls: 1 }, Copenhagen: { m: 10, head: 4, bar: 1, foot: 'split', balls: 1 }, Luebeck: { m: 10, head: 4, bar: 1, foot: 'split', balls: 1 },
  Malmoe: { m: 10, head: 4, foot: 'split', balls: 1 }, Berlin: { m: 10, head: 9.1, bar: 1, foot: 'split', balls: 1 }, Ilmenau: { m: 10, head: 9.1, bar: 1, foot: 'split', balls: 1 },
  Dresden: { m: 10, head: 9.1, foot: 'split', balls: 1 }, Frankfurt: { m: 10, head: 6.2, bar: 1, balls: 1 }, Darmstadt: { m: 10, head: 9.1, bar: 1, balls: 1 },
  JuanLesPins: { m: 10, head: 9.4, bar: 1, balls: 1 }, Antibes: { m: 10, head: 10.2, bar: 1, balls: 1 }, Singapore: { m: 10, head: 12.5, light: 1, center: 1, balls: 1 },
  Szeged: { m: 10, head: 12.3, balls: 1 }, Montpellier: { m: 10, head: 12.3 }, Rochester: { m: 10, bar: 1, barh: 15.8 },
  PaloAlto: { m: 3, side: 17.8, bar: 1, barh: 15.8, balls: 1 }, Berkeley: { m: 3, side: 17.8, bar: 1, barh: 15.8, balls: 1 }, Hannover: { m: 3, side: 17.8, balls: 1 },
  Goettingen: { m: 5, sideR: 22, balls: 1 }, Marburg: { m: 5, sideR: 22, balls: 1 }, Pittsburgh: { m: 10, right: 1 }, Bergen: { m: 2.6, side: 40 },
  metropolis: { m: 10, bar: 1, barh: 10.5, dark: 1, struct: '#23373b' }, moloch: { m: 10, bar: 1, barh: 10.5, dark: 1, struct: '#23373b' }
};
const COLOR = { beaver: '#a30000', crane: '#d98c00', seahorse: '#5050b0', whale: '#3333b3', dolphin: '#3333b3', albatross: '#2a2a7a', wolverine: '#12355b', spruce: '#2f6b4f', dove: '#555', fly: '#555', seagull: '#666', beetle: '#3d3d70', rose: '#3333b3', orchid: '#3333b3', lily: '#3333b3', owl: '#2c3e50', default: '#3333b3' };
function applyLook() {
  const L = S.info, st = document.documentElement.style;
  /* metropolismodified.sty: metropolis with a light frame title, a thin orange progress line, brown structure and red/gold blocks */
  const T = L.mm ? Object.assign({}, THEMES.metropolis, { dark: 0, mm: 1, struct: '#4e3629' }) : THEMES[L.theme] || THEMES.default;
  const struct = (L.mm ? null : COLOR[L.color]) || T.struct || COLOR.default;
  const mm = v => (v * 5).toFixed(1) + 'px';
  st.setProperty('--struct', struct);
  st.setProperty('--alert', T.mm ? '#ed1c24' : T.dark ? '#eb811b' : '#ff0000');
  st.setProperty('--example', T.mm ? '#e0a500' : '#008000');
  st.setProperty('--sw', mm(L.aspect[0])); st.setProperty('--sh', mm(L.aspect[1]));
  st.setProperty('--fs', (L.size * 0.3528 * 5).toFixed(2) + 'px');
  st.setProperty('--tz', (172 / (L.aspect[0] * 5)).toFixed(4));
  st.setProperty('--ml', mm(T.m)); st.setProperty('--head', mm(T.head || 0)); st.setProperty('--side', mm(T.side || 0)); st.setProperty('--sideR', mm(T.sideR || 0));
  st.setProperty('--barh', mm(T.barh || 0)); st.setProperty('--foot', mm(T.foot ? 3.2 : 0));
  const app = $('#app');
  Object.assign(app.dataset, { bar: T.bar ? '1' : '', metro: T.dark ? '1' : '', mm: T.mm ? '1' : '', font: L.font || '', serif: L.serif ? '1' : '', light: T.light ? '1' : '', center: T.center ? '1' : '', right: T.right ? '1' : '', foot: T.foot || '', head: T.head ? '1' : '', side: T.side ? '1' : '', sider: T.sideR ? '1' : '' });
  ED.ctx.look = { bar: !!T.bar, balls: !!T.balls, foot: T.foot || '', head: !!T.head, side: !!(T.side || T.sideR), mm: !!T.mm };
  ED.ctx.aspect = L.aspect;
  ED.ctx.valign = L.valign || 'c';
  ED.ctx.toast = toast;
  ED.ctx.allTex = text;
  ED.ctx.onEscape = () => { ED.selectBlock(null); $('#sorter').focus(); };
  $('#stTheme').textContent = (L.theme || 'default theme') + (L.color ? ' · ' + L.color : '') + ' · ' + aspectName(L.aspect) + ' · ' + L.engine + (L.mm ? ' · metropolismodified' : '') + (L.theme && !THEMES[L.theme] ? ' (theme look approximated)' : '');
}
const aspectName = a => ({ '128x96': '4:3', '160x90': '16:9', '160x100': '16:10', '140x90': '14:9', '125x100': '5:4', '135x90': '3:2' })[a.join('x')] || a.join('×');

/* ---------- context the editor needs from the whole document ---------- */
function buildContext() {
  const d = S.doc, pre = d.pre;
  S.info = TM.look(pre);
  S.engine = S.info.engine;
  const F = {};
  for (const k of ['title', 'subtitle', 'author', 'institute', 'date', 'titlegraphic']) { const f = TM.preambleField(pre, k); if (f) F[k] = f; }
  ED.ctx.fields = F;
  const secs = [];
  for (const c of d.chunks) if (c.kind === 'between') secs.push(...TM.sectionsIn(c.src));
  ED.ctx.sections = secs;
  const gp = /\\graphicspath\s*\{((?:\s*\{[^}]*\})+)\s*\}/.exec(pre.replace(/(^|[^\\])%.*$/gm, '$1'));
  ED.ctx.prefixes = gp ? [...gp[1].matchAll(/\{([^}]*)\}/g)].map(m => m[1]) : [];
  ED.ctx.colors = docColors(pre, S.info);
  ED.ctx.docPath = S.path;
  /* the indentation the writer uses inside frames */
  let ind = null;
  for (const c of d.chunks) { if (c.kind !== 'frame') continue; const m = /\n([ \t]*)\S/.exec(c.src.slice(c.src.indexOf('\n'))); if (m) { ind = m[1]; break; } }
  ED.ctx.indent = ind == null ? '  ' : ind;
  ED.ctx.meta = metaFor;
  applyLook();
}

/* colours the document defines: metropolismodified.sty's, then \definecolor in the preamble */
const MM_COLORS = { red: '#ed1c24', brown: '#4e3629', gold: '#ffc72c', darkgold: '#e0a500', gray: '#e1e4e8', orange: '#b04a1e', darkgray: '#f0f0fa' };
function docColors(pre, L) {
  const out = Object.assign({}, L && L.mm ? MM_COLORS : {});
  const clean = pre.replace(/(^|[^\\])%.*$/gm, '$1');
  for (const m of clean.matchAll(/\\definecolor\s*\{([^}]+)\}\s*\{([^}]+)\}\s*\{([^}]+)\}/g)) {
    const [name, model, v] = [m[1].trim(), m[2].trim(), m[3].trim()];
    const n = v.split(',').map(x => parseFloat(x));
    if (model === 'RGB' && n.length === 3) out[name] = 'rgb(' + n.join(',') + ')';
    else if (model === 'rgb' && n.length === 3) out[name] = 'rgb(' + n.map(x => Math.round(x * 255)).join(',') + ')';
    else if (model === 'HTML') out[name] = '#' + v;
    else if (model === 'gray' && n.length === 1) out[name] = 'rgb(' + Array(3).fill(Math.round(n[0] * 255)).join(',') + ')';
  }
  return out;
}
/* the text-colour palette: the theme's colours first, then a few standard ones */
function paletteColors() {
  const C = ED.ctx.colors || {};
  const theme = S.info && S.info.mm ? ['red', 'orange', 'brown', 'darkgold'] : [];
  const own = Object.keys(C).filter(k => !theme.includes(k) && !(k in MM_COLORS && S.info && S.info.mm)).slice(0, 6);
  return [...new Set([...theme, ...own, 'red', 'blue', 'teal', 'purple', 'black!60'])].slice(0, 12);
}
function colorMenu(btn) {
  let m = $('#colormenu');
  if (!m) { m = document.createElement('div'); m.id = 'colormenu'; m.className = 'colormenu'; document.body.append(m); }
  m.innerHTML = '';
  for (const c of paletteColors()) {
    const b = document.createElement('button'); b.className = 'sw'; b.title = '\\textcolor{' + c + '}'; b.style.background = ED.cssColor(c);
    b.addEventListener('mousedown', e => e.preventDefault());
    b.onclick = () => { m.hidden = true; applyColor(c); };
    m.append(b);
  }
  const none = document.createElement('button'); none.className = 'sw none'; none.title = 'No colour'; none.textContent = '⌀';
  none.addEventListener('mousedown', e => e.preventDefault()); none.onclick = () => { m.hidden = true; applyColor(null); };
  m.append(none);
  const r = btn.getBoundingClientRect();
  m.style.left = r.left + 'px'; m.style.top = (r.bottom + 6) + 'px'; m.hidden = false;
  setTimeout(() => document.addEventListener('mousedown', function off(e) { if (!m.contains(e.target)) { m.hidden = true; document.removeEventListener('mousedown', off); } }), 0);
}
function applyColor(c) {
  if (!ED.fmtColor(c)) { toast('Select some text first.'); return; }
  if (c) { S.lastColor = c; $('#bColor .dot').style.background = ED.cssColor(c); }
}
/* the frame number and section of the frame whose source is src (for headers and footlines) */
function metaFor(src) {
  let n = 0, total = 0, sec = '', sub = '', at = null;
  for (const c of S.doc.chunks) {
    if (c.kind === 'frame') { total++; if (at == null) n++; if (c.src === src && at == null) at = { n, sec, sub }; continue; }
    if (at != null) continue;
    for (const x of TM.sectionsIn(c.src)) { if (x.level === 'section') { sec = x.title; sub = ''; } else if (x.level === 'subsection') sub = x.title; }
  }
  return Object.assign({ n: 0, sec: '', sub: '' }, at || {}, { total, secs: ED.ctx.sections.filter(x => x.level === 'section').map(x => x.title) });
}

/* ---------- loading ---------- */
function load(src, path, name, keepCur) {
  const d = TM.splitDoc(src);
  if (!d) { showNoDoc(src, path, name); return false; }
  $('#app').classList.remove('nodoc');
  S.doc = d; S.path = path || null; S.name = name || (path ? path.split('/').pop() : 'Untitled');
  S.framePdf.clear(); S.deck = null; S.deckText = null;
  ED.figCache.clear();
  buildContext();
  try { ED.defineMacros(d.pre); } catch (e) { /* MathJax not ready */ }
  renderSorter();
  const frames = frameIdx();
  let cur = keepCur != null && d.chunks[keepCur] && d.chunks[keepCur].kind === 'frame' ? keepCur : frames[0];
  select(cur == null ? -1 : cur);
  setDirty(text() !== S.saved);
  $('#docname').textContent = S.name;
  $('#docname').title = S.path || '';
  clearDeck();
  return true;
}
function showNoDoc(text, path, name) {
  S.doc = { pre: text, chunks: [], tail: '', post: '' }; S.path = path; S.name = name;
  $('#app').classList.add('nodoc');
  $('#docname').textContent = name || 'Untitled';
  toast('No \\begin{document} found: the file is shown in the LaTeX pane only.', 5000);
  setSide('latex');
}
const frameIdx = () => S.doc.chunks.map((c, i) => c.kind === 'frame' ? i : -1).filter(i => i >= 0);
const text = () => TM.joinDoc(S.doc);
function setDirty(v) {
  S.dirty = v;
  H.setState({ dirty: v, name: S.name, path: S.path });
  $('#docname').classList.toggle('dirty', v);
}

/* ---------- the sorter ---------- */
let thumbIO = null;
function renderSorter() {
  const box = $('#sorter'); box.innerHTML = '';
  if (thumbIO) thumbIO.disconnect();
  thumbIO = new IntersectionObserver(es => { for (const e of es) if (e.isIntersecting) { paintThumb(e.target); } }, { root: box, rootMargin: '400px' });
  let n = 0;
  S.doc.chunks.forEach((c, i) => {
    if (c.kind === 'between') {
      const secs = TM.sectionsIn(c.src);
      for (const s of secs) {
        const r = document.createElement('div'); r.className = 'secrow lvl-' + s.level; r.dataset.i = i;
        r.innerHTML = '<span class="sg">' + (s.level === 'section' ? '§' : s.level === 'subsection' ? '·' : '‥') + '</span><span class="sn"></span>';
        r.querySelector('.sn').innerHTML = TM.parseInline(s.title); ED.renderMathIn(r);
        r.title = 'Double-click to rename';
        r.ondblclick = () => renameSection(i, s);
        box.append(r);
      }
      const rest = TM.sectionsIn(c.src).reduce((t, s) => t.replace(c.src.slice(s.start, s.end), ''), c.src);
      if (rest.replace(/(^|[^\\])%[^\n]*/g, '$1').trim() || !secs.length) {
        const r = document.createElement('div'); r.className = 'texrow'; r.dataset.i = i;
        r.textContent = (rest.trim() || c.src).split('\n')[0].slice(0, 40);
        r.title = 'LaTeX between slides — click to edit';
        r.onclick = () => editBetween(i);
        box.append(r);
      }
      return;
    }
    n++;
    const t = document.createElement('div'); t.className = 'thumb'; t.dataset.i = i; t.draggable = true;
    t.innerHTML = '<span class="tn">' + n + '</span><div class="tbox"><div class="mini"></div></div>';
    t.onclick = () => { select(i); };
    t.oncontextmenu = e => { e.preventDefault(); select(i); thumbMenu(e, i); };
    t.addEventListener('dragstart', e => { e.dataTransfer.setData('text/x-frame', String(i)); e.dataTransfer.effectAllowed = 'move'; t.classList.add('dragging'); });
    t.addEventListener('dragend', () => { t.classList.remove('dragging'); $$('.dropb,.dropa', box).forEach(x => x.classList.remove('dropb', 'dropa')); });
    t.addEventListener('dragover', e => { if (!e.dataTransfer.types.includes('text/x-frame')) return; e.preventDefault(); const r = t.getBoundingClientRect(); const after = e.clientY > r.top + r.height / 2; $$('.dropb,.dropa', box).forEach(x => x.classList.remove('dropb', 'dropa')); t.classList.add(after ? 'dropa' : 'dropb'); });
    t.addEventListener('drop', e => { e.preventDefault(); const from = +e.dataTransfer.getData('text/x-frame'); const after = t.classList.contains('dropa'); t.classList.remove('dropa', 'dropb'); moveFrame(from, i, after); });
    box.append(t);
    thumbIO.observe(t);
  });
  markCurrent();
}
function paintThumb(t, force) {
  const c = S.doc.chunks[+t.dataset.i];
  if (!c || c.kind !== 'frame') return;
  if (!force && t._src === c.src && t._look === S.info) return;
  t._src = c.src; t._look = S.info;
  const mini = t.querySelector('.mini');
  try { const s = ED.renderSlide(c.src, false); mini.innerHTML = ''; mini.append(s); } catch (e) { mini.textContent = 'Cannot show: ' + e.message; }
}
function thumbOf(i) { return $('#sorter .thumb[data-i="' + i + '"]'); }
function markCurrent() {
  $$('#sorter .thumb.cur').forEach(x => x.classList.remove('cur'));
  const t = thumbOf(S.cur); if (t) { t.classList.add('cur'); t.scrollIntoView({ block: 'nearest' }); }
  const fr = frameIdx(), k = fr.indexOf(S.cur);
  $('#stSlide').textContent = fr.length ? 'Slide ' + (k + 1) + ' of ' + fr.length : 'No slides';
}

/* ---------- the current slide ---------- */
let slideEl = null;
function select(i, focusTitle) {
  flushEdit();
  ED.closePop(false);
  S.cur = i;
  const stage = $('#stageInner'); stage.innerHTML = '';
  slideEl = null;
  if (i < 0 || !S.doc.chunks[i]) { stage.innerHTML = '<div class="noslides">No slides yet. <button class="pri" id="bFirst">Add a slide</button></div>'; $('#bFirst').onclick = () => cmd('new-slide'); markCurrent(); return; }
  const c = S.doc.chunks[i];
  slideEl = ED.renderSlide(c.src, true);
  slideEl._chunk = c;
  stage.append(slideEl);
  ED.attach(slideEl);
  fit();
  markCurrent();
  syncLatex(true);
  scheduleFrame(0);
  if (focusTitle) ED.caretTo(slideEl._t);
}
let editT = null, snapT = null;
let structPending = false;
ED.ctx.onBefore = () => { flushEdit(); snap(); structPending = true; };
ED.ctx.onChange = () => { clearTimeout(editT); if (structPending) { structPending = false; flushEdit(); snap(); return; } editT = setTimeout(flushEdit, 120); };
ED.ctx.onTitleInfo = () => titleInfo();
function flushEdit() {
  clearTimeout(editT); editT = null;
  if (!slideEl || !slideEl._chunk) return;
  const c = slideEl._chunk;
  let ns;
  try { ns = ED.frameTex(slideEl); } catch (e) { console.error(e); toast('Could not write this slide: ' + e.message); return; }
  if (ns === c.src) return;
  c.src = ns;
  afterChange(false);
  const t = thumbOf(S.cur); if (t) { clearTimeout(t._pt); t._pt = setTimeout(() => paintThumb(t), 250); }
  syncLatex();
  scheduleFrame(900);
}
function afterChange(full) {
  const changedNow = text() !== S.saved;
  if (changedNow !== S.dirty || !S.dirty) setDirty(changedNow);
  clearTimeout(snapT); snapT = setTimeout(snap, full ? 0 : 600);
  updateDeckState();
  if (full) { buildContext(); renderSorter(); }
}
function fit() {
  if (!slideEl) return;
  const st = $('#stage'), w = st.clientWidth - 56, h = st.clientHeight - 56;
  const sw = S.info.aspect[0] * 5, sh = S.info.aspect[1] * 5;
  const z = S.zoom || Math.max(0.3, Math.min(w / sw, h / sh));
  slideEl.style.zoom = z;
  $('#stZoom').textContent = Math.round(z * 100) + '%';
}
window.addEventListener('resize', () => { fit(); });

/* ---------- undo ---------- */
const past = [], future = [];
let lastSnap = null;
const stateNow = () => JSON.stringify({ pre: S.doc.pre, tail: S.doc.tail, post: S.doc.post, chunks: S.doc.chunks.map(c => ({ kind: c.kind, lead: c.lead, src: c.src })), cur: S.cur });
function snap() {
  clearTimeout(snapT); snapT = null;
  if (!S.doc) return;
  const s = stateNow();
  if (s === lastSnap) return;
  if (lastSnap) { past.push(lastSnap); if (past.length > 300) past.shift(); future.length = 0; }
  lastSnap = s;
}
function restore(s) {
  const o = JSON.parse(s);
  S.doc.pre = o.pre; S.doc.tail = o.tail; S.doc.post = o.post; S.doc.chunks = o.chunks;
  lastSnap = s;
  buildContext(); renderSorter(); select(o.cur);
  setDirty(text() !== S.saved);
  updateDeckState();
}
function undo() { flushEdit(); snap(); if (!past.length) { toast('Nothing to undo'); return; } future.push(lastSnap); restore(past.pop()); }
function redo() { flushEdit(); if (!future.length) { toast('Nothing to redo'); return; } past.push(lastSnap); restore(future.pop()); }
/* a structural change made outside the canvas */
function structural(fn, sel) {
  flushEdit(); snap();
  fn();
  buildContext(); renderSorter();
  if (sel !== undefined) select(sel, false); else select(S.cur);
  afterChange(true);
}

/* ---------- slides and sections ---------- */
function curFrameOrLast() { if (S.cur >= 0) return S.cur; const f = frameIdx(); return f.length ? f[f.length - 1] : -1; }
function newSlide() {
  const at = curFrameOrLast();
  const c = { kind: 'frame', lead: '\n\n', src: '\\begin{frame}\n\\end{frame}' };
  let pos = at < 0 ? S.doc.chunks.length : at + 1;
  structural(() => { S.doc.chunks.splice(pos, 0, c); }, pos);
  ED.caretTo(slideEl._t);
}
/* copy, cut and paste whole slides (the sorter): the frame's LaTeX goes through the system clipboard, so slides
   paste into other decks and other editors too */
let slideClipAt = 0, slideClip = '';
function copySlide(cut) {
  if (S.cur < 0) return;
  flushEdit();
  slideClipAt = Date.now();
  slideClip = S.doc.chunks[S.cur].src;
  H.clip(slideClip);
  if (cut) { delSlide(S.cur); toast('Slide cut — ⌘V in the sidebar to paste it', 2200); }
  else toast('Slide copied — ⌘V in the sidebar to paste it after the current slide', 2200);
}
async function pasteSlides(txt) {
  slideClipAt = Date.now();
  if (txt == null) txt = H.clipRead ? await H.clipRead() : slideClip;
  const d = TM.splitDoc('\\begin{document}\n' + String(txt || '') + '\n\\end{document}');
  const add = d ? d.chunks.filter(c => c.src.trim()) : [];
  if (!add.some(c => c.kind === 'frame')) { toast('The clipboard holds no slide (\\begin{frame}…\\end{frame}).'); return; }
  add.forEach(c => { c.lead = '\n\n'; });
  const at = curFrameOrLast(), pos = at < 0 ? S.doc.chunks.length : at + 1;
  const first = pos + add.findIndex(c => c.kind === 'frame');
  structural(() => { S.doc.chunks.splice(pos, 0, ...add); }, first);
  toast(add.filter(c => c.kind === 'frame').length > 1 ? 'Slides pasted' : 'Slide pasted', 1400);
}
/* a new title slide after the current one; the title, author… are set with Format ▸ Title Page Details */
function newTitleSlide() {
  const at = curFrameOrLast(), pos = at < 0 ? S.doc.chunks.length : at + 1;
  structural(() => { S.doc.chunks.splice(pos, 0, { kind: 'frame', lead: '\n\n', src: '\\begin{frame}\n' + (ED.ctx.indent || '  ') + '\\titlepage\n\\end{frame}' }); }, pos);
  if (!ED.ctx.fields || !ED.ctx.fields.title) titleInfo();
}
function dupSlide() { if (S.cur < 0) return; const c = S.doc.chunks[S.cur]; const pos = S.cur + 1; structural(() => S.doc.chunks.splice(pos, 0, { kind: 'frame', lead: '\n\n', src: c.src }), pos); toast('Slide duplicated'); }
function delSlide(i) {
  i = i == null ? S.cur : i; if (i < 0) return;
  const fr = frameIdx(), k = fr.indexOf(i);
  const next = fr[k + 1] != null ? fr[k + 1] - 1 : fr[k - 1] != null ? fr[k - 1] : -1;
  structural(() => S.doc.chunks.splice(i, 1), next);
  toast('Slide deleted — ⌘Z to undo');
}
function moveSlide(dir) {
  const i = S.cur; if (i < 0) return;
  const j = i + dir; if (j < 0 || j >= S.doc.chunks.length) return;
  structural(() => { const a = S.doc.chunks; [a[i], a[j]] = [a[j], a[i]]; }, j);
}
function moveFrame(from, to, after) {
  if (from === to) return;
  const a = S.doc.chunks, c = a[from];
  let pos = after ? to + 1 : to;
  structural(() => { a.splice(from, 1); if (from < pos) pos--; a.splice(pos, 0, c); if (!/\n/.test(c.lead)) c.lead = '\n\n'; }, pos);
}
async function newSection() {
  const v = await ask('New section before this slide', 'Section title', '');
  if (v == null || !v.trim()) return;
  const at = S.cur < 0 ? S.doc.chunks.length : S.cur;
  structural(() => { S.doc.chunks.splice(at, 0, { kind: 'between', lead: '\n\n', src: '\\section{' + v.trim() + '}' }); }, at + 1);
}
async function renameSection(i, s) {
  const c = S.doc.chunks[i];
  const v = await ask('Rename section', 'Title (LaTeX)', s.title, true);
  if (v == null) return;
  if (!v.trim()) { if (await confirmDlg('Remove the section “' + s.title + '”?', 'Its slides stay where they are.')) structural(() => { c.src = (c.src.slice(0, s.start) + c.src.slice(s.end)).replace(/^\s+|\s+$/g, ''); if (!c.src) S.doc.chunks.splice(i, 1); }); return; }
  structural(() => { c.src = c.src.slice(0, s.tstart) + v + c.src.slice(s.tend); });
}
async function editBetween(i) {
  const c = S.doc.chunks[i];
  const v = await ask('LaTeX between slides', 'Kept exactly as written; empty it to remove it.', c.src, true, true);
  if (v == null || v === c.src) return;
  structural(() => { if (!v.trim()) S.doc.chunks.splice(i, 1); else c.src = v.replace(/\s+$/, ''); });
}
function thumbMenu(e, i) {
  menu(e.clientX, e.clientY, [
    ['New Slide After', () => newSlide()], ['Duplicate', () => dupSlide()], ['Delete', () => delSlide(i)], null,
    ['Copy Slide  ⌘C', () => copySlide(false)], ['Cut Slide  ⌘X', () => copySlide(true)], ['Paste Slide After  ⌘V', () => pasteSlides()], null,
    ['Move Up', () => moveSlide(-1)], ['Move Down', () => moveSlide(1)], null, ['Section Before…', () => newSection()]
  ]);
}

/* ---------- preview of the current frame ---------- */
let frameT = null;
function frameDoc(i) {
  const d = S.doc;
  let sec = null, sub = null, secN = 0, subN = 0, fn = 0;
  for (let k = 0; k < i; k++) {
    const c = d.chunks[k];
    if (c.kind === 'frame') { fn++; continue; }
    for (const s of TM.sectionsIn(c.src)) {
      if (s.level === 'section') { if (!s.star) secN++; sec = c.src.slice(s.start, s.end); sub = null; subN = 0; }
      else if (s.level === 'subsection') { if (!s.star) subN++; sub = c.src.slice(s.start, s.end); }
    }
  }
  let body = '\n\\AtBeginSection{}\\AtBeginSubsection{}\n';
  if (sec) { body += '\\setcounter{section}{' + Math.max(0, secN - 1) + '}' + sec + '\n'; if (sub) body += '\\setcounter{subsection}{' + Math.max(0, subN - 1) + '}' + sub + '\n'; }
  body += '\\setcounter{framenumber}{' + fn + '}\n';
  const head = d.pre + body;
  return { text: head + d.chunks[i].src + '\n\\end{document}\n', offset: head.split('\n').length - 1 };
}
function scheduleFrame(ms) { clearTimeout(frameT); frameT = setTimeout(compileFrame, ms); }
async function compileFrame() {
  if (S.cur < 0 || !S.doc) return;
  const i = S.cur, fd = frameDoc(i);
  const key = fd.text;
  const box = $('#slidePdf');
  if (S.framePdf.has(key)) { showFramePdf(S.framePdf.get(key)); return; }
  $('#slideState').textContent = 'Typesetting…'; $('#slideState').className = 'muted busy';
  const r = await H.compileFrame({ text: fd.text, engine: S.engine });
  if (!r || r.superseded) return;
  r.offset = fd.offset; r.frame = i;
  if (r.pdf) { if (S.framePdf.size > 40) S.framePdf.delete(S.framePdf.keys().next().value); S.framePdf.set(key, r); }
  if (S.cur === i) showFramePdf(r);
}
async function showFramePdf(r) {
  const box = $('#slidePdf'), st = $('#slideState');
  if (!box.clientWidth) { box._pending = r; return; }
  box._pending = null;
  const errs = (r.errors || []).filter(e => e.main);
  const banner = $('#slideErr');
  if (errs.length) {
    const e = errs[0], ln = e.line != null ? e.line - r.offset : null;
    banner.hidden = false;
    banner.innerHTML = '<b>' + esc(e.msg) + '</b>' + (ln != null && ln > 0 ? ' <span class="muted">— line ' + ln + ' of this slide</span>' : '') + (e.ctx ? '<code>' + esc(e.ctx) + '</code>' : '') + (errs.length > 1 ? ' <span class="muted">(+' + (errs.length - 1) + ' more)</span>' : '');
  } else banner.hidden = true;
  if (!r.pdf) { st.textContent = errs.length ? 'LaTeX error' : 'No output'; st.className = 'muted bad'; return; }
  st.textContent = (r.seconds ? r.seconds.toFixed(1) + ' s' : 'cached') + (errs.length ? ' · with errors' : '');
  st.className = 'muted' + (errs.length ? ' bad' : '');
  box._last = r;
  const doc = await pdfjsLib.getDocument({ data: r.pdf.slice(0), isEvalSupported: false }).promise;
  const frag = document.createDocumentFragment();
  const w = (box.clientWidth - 40) * S.pz.slide;
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const vp1 = page.getViewport({ scale: 1 }), scale = w / vp1.width, vp = page.getViewport({ scale: scale * devicePixelRatio });
    const wrap = document.createElement('div'); wrap.className = 'ppage';
    if (doc.numPages > 1) wrap.innerHTML = '<div class="plbl">Step ' + p + ' of ' + doc.numPages + '</div>';
    const c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height; c.style.width = w + 'px';
    wrap.append(c); frag.append(wrap);
    await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
  }
  box.innerHTML = ''; box.append(frag);
}

/* ---------- the whole presentation ---------- */
function updateDeckState() { const fresh = S.deck && S.deckText === text(); $('#deckState').textContent = S.deck ? (fresh ? 'Up to date' : 'Out of date — ⌘R') : 'Not typeset yet — ⌘R'; $('#bTypeset').classList.toggle('stale', !fresh); }
function clearDeck() { $('#deckPages').innerHTML = '<div class="pdfempty"><p class="big">No PDF yet</p><p>Press <kbd>⌘R</kbd> to typeset the presentation.</p></div>'; $('#loglist').innerHTML = ''; $('#logsum').textContent = 'Typeset to see errors and warnings.'; updateDeckState(); }
async function typeset() {
  flushEdit();
  if (!S.doc) return null;
  const t = text();
  $('#bTypeset').classList.add('busy'); $('#deckState').textContent = 'Typesetting…';
  const r = await H.compile({ text: t, name: S.name, engine: S.engine });
  $('#bTypeset').classList.remove('busy');
  if (!r || r.superseded) return null;
  showLog(r);
  if (r.pdf) { S.deck = r.pdf; S.deckText = t; await showDeck(r.pdf); }
  updateDeckState();
  const errs = (r.errors || []).length;
  toast(r.pdf ? (errs ? 'Typeset with ' + errs + ' error' + (errs > 1 ? 's' : '') + ' (see Log)' : 'Typeset in ' + r.seconds.toFixed(1) + ' s') : 'LaTeX failed — see Log', 3000);
  if (!r.pdf) setSide('log'); else if (S.side !== 'deck' && errs === 0) setSide('deck');
  return r;
}
let deckDoc = null, deckLabels = null;
async function showDeck(pdf) {
  const box = $('#deckPages');
  if (!box.clientWidth) { box._pending = pdf; return; }   /* the tab is hidden: draw it when shown */
  box._pending = null; box.innerHTML = '';
  deckDoc = await pdfjsLib.getDocument({ data: pdf.slice(0), isEvalSupported: false }).promise;
  deckLabels = await deckDoc.getPageLabels().catch(() => null);
  const w = (box.clientWidth - 40) * S.pz.deck;
  const io = new IntersectionObserver(es => { for (const e of es) if (e.isIntersecting && !e.target._done) { e.target._done = 1; paintPage(e.target); } }, { root: box, rootMargin: '600px' });
  const p1 = await deckDoc.getPage(1); const vp1 = p1.getViewport({ scale: 1 });
  for (let p = 1; p <= deckDoc.numPages; p++) {
    const wrap = document.createElement('div'); wrap.className = 'ppage dpage'; wrap.dataset.p = p;
    wrap.style.height = (w * vp1.height / vp1.width) + 'px'; wrap.style.width = w + 'px';
    wrap.title = 'Page ' + p + (deckLabels ? ' (slide ' + deckLabels[p - 1] + ')' : '') + ' — click to edit this slide';
    wrap.onclick = () => { const i = frameForPage(p); if (i != null) select(i); };
    box.append(wrap); io.observe(wrap);
  }
}
async function paintPage(wrap) {
  const page = await deckDoc.getPage(+wrap.dataset.p);
  const w = parseFloat(wrap.style.width), vp1 = page.getViewport({ scale: 1 }), vp = page.getViewport({ scale: (w / vp1.width) * devicePixelRatio });
  const c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height; c.style.width = w + 'px';
  wrap.append(c);
  await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
}
/* zoom of the Slide and PDF panes: f > 0 multiplies, 0 fits the pane width; the scroll position is kept in proportion */
let pzT = null;
function paneZoom(pane, f) {
  if (pane !== 'slide' && pane !== 'deck') return;
  S.pz[pane] = f === 0 ? 1 : Math.max(0.25, Math.min(6, S.pz[pane] * f));
  $('#pane-' + pane + ' .pzv').textContent = S.pz[pane] === 1 ? 'Fit' : Math.round(S.pz[pane] * 100) + '%';
  clearTimeout(pzT);
  pzT = setTimeout(async () => {
    const box = $(pane === 'slide' ? '#slidePdf' : '#deckPages');
    const fy = box.scrollHeight ? box.scrollTop / box.scrollHeight : 0, fx = box.scrollWidth ? box.scrollLeft / box.scrollWidth : 0;
    if (pane === 'slide') { if (box._last) await showFramePdf(box._last); } else if (S.deck) await showDeck(S.deck);
    box.scrollTop = fy * box.scrollHeight; box.scrollLeft = fx * box.scrollWidth;
  }, 60);
}
/* beamer labels each page with its frame number */
function frameForPage(p) {
  const fr = frameIdx();
  const lbl = deckLabels && deckLabels[p - 1];
  const n = lbl && /^\d+$/.test(lbl) ? +lbl : p;
  return fr[Math.min(fr.length, n) - 1];
}
function pageForFrame(i) {
  const n = frameIdx().indexOf(i) + 1;
  if (deckLabels) { const k = deckLabels.findIndex(l => l === String(n)); if (k >= 0) return k + 1; }
  return n;
}
function showLog(r) {
  const list = $('#loglist'); list.innerHTML = '';
  const errs = r.errors || [], warns = r.warnings || [];
  $('#logsum').textContent = errs.length + ' error' + (errs.length === 1 ? '' : 's') + ', ' + warns.length + ' warning' + (warns.length === 1 ? '' : 's') + (r.seconds ? ' · ' + r.seconds.toFixed(1) + ' s' : '');
  const lineFrame = lineMap();
  for (const e of errs) {
    const d = document.createElement('div'); d.className = 'logitem err';
    const fi = e.main && e.line ? lineFrame(e.line) : null;
    d.innerHTML = '<span class="lk">Error</span><span class="lm">' + esc(e.msg) + (e.ctx ? '<code>' + esc(e.ctx) + '</code>' : '') + '</span><span class="ll">' + (fi ? 'slide ' + fi.n : e.file + (e.line ? ':' + e.line : '')) + '</span>';
    if (fi) d.onclick = () => select(fi.i);
    list.append(d);
  }
  for (const w of warns) {
    const d = document.createElement('div'); d.className = 'logitem warn';
    const fi = w.line ? lineFrame(w.line) : null;
    d.innerHTML = '<span class="lk">Warning</span><span class="lm">' + esc(w.msg) + '</span><span class="ll">' + (fi ? 'slide ' + fi.n : '') + '</span>';
    if (fi) d.onclick = () => select(fi.i);
    list.append(d);
  }
  $('#rawlog').textContent = r.log || r.output || '';
  const b = $('#logBadge'); b.hidden = !errs.length; b.textContent = errs.length;
}
function lineMap() {
  const starts = []; let line = 1 + S.doc.pre.split('\n').length - 1, n = 0;
  S.doc.chunks.forEach((c, i) => { line += c.lead.split('\n').length - 1; const end = line + c.src.split('\n').length - 1; if (c.kind === 'frame') { n++; starts.push({ i, n, a: line, b: end }); } line = end; });
  return l => starts.find(s => l >= s.a && l <= s.b) || null;
}
async function present() {
  flushEdit();
  let pdf = S.deck && S.deckText === text() ? S.deck : null;
  if (!pdf) { toast('Typesetting the presentation…', 8000); const r = await typeset(); pdf = r && r.pdf; }
  if (!pdf) return;
  H.present(pdf, S.cur >= 0 ? pageForFrame(S.cur) : 1);
}

/* ---------- LaTeX pane ---------- */
let cm = null, cmScope = 'frame', cmDirty = false, cmSetting = false;
function initLatex() {
  cm = CodeMirror($('#cmhost'), { mode: 'stex', lineNumbers: true, lineWrapping: true, matchBrackets: true, indentUnit: 2, value: '' });
  cm.on('change', () => { if (cmSetting) return; cmDirty = true; latexState(); });
  cm.setOption('extraKeys', { 'Shift-Enter': () => applyLatex(), 'Esc': () => { cmDirty = false; syncLatex(true); } });
  $('#cmScope').onchange = e => { if (cmDirty && !confirm('Discard the changes in the LaTeX pane?')) { e.target.value = cmScope; return; } cmScope = e.target.value; cmDirty = false; syncLatex(true); };
  $('#bApply').onclick = applyLatex;
  $('#bRevert').onclick = () => { cmDirty = false; syncLatex(true); };
}
function latexState() { $('#bApply').hidden = $('#bRevert').hidden = !cmDirty; $('#srcstate').textContent = cmDirty ? 'Edited — apply with ⇧⏎' : 'Matches the slides'; }
function syncLatex(force) {
  if (!cm || (cmDirty && !force)) return;
  if (S.side !== 'latex' && !force) { cm._stale = true; return; }
  const v = cmScope === 'pre' ? S.doc.pre : cmScope === 'all' ? text() : (S.cur >= 0 ? S.doc.chunks[S.cur].src : '');
  if (cm.getValue() !== v) { cmSetting = true; const sc = cm.getScrollInfo(); cm.setValue(v); cm.scrollTo(sc.left, sc.top); cmSetting = false; }
  cmDirty = false; cm._stale = false; latexState();
}
function applyLatex() {
  if (!cmDirty) return;
  const v = cm.getValue();
  if (cmScope === 'all') { flushEdit(); snap(); const cur = S.cur; load(v, S.path, S.name, cur); S.saved = S.saved; setDirty(v !== S.saved); afterChange(false); cmDirty = false; latexState(); return; }
  if (cmScope === 'pre') {
    if (!/\\begin\{document\}\s*$/.test(v)) { toast('The preamble must end with \\begin{document}.'); return; }
    structural(() => { S.doc.pre = v; }); try { ED.defineMacros(v); } catch (e) { /* */ }
    S.framePdf.clear(); select(S.cur); cmDirty = false; latexState(); return;
  }
  if (S.cur < 0) return;
  const r = TM.splitBody(v);
  if (!r.chunks.some(c => c.kind === 'frame')) { toast('Keep \\begin{frame} … \\end{frame} in the slide’s LaTeX.'); return; }
  const lead = S.doc.chunks[S.cur].lead;
  r.chunks[0].lead = lead + r.chunks[0].lead.replace(/^\s+/, '');
  const at = S.cur, firstFrame = at + r.chunks.findIndex(c => c.kind === 'frame');
  structural(() => { S.doc.chunks.splice(at, 1, ...r.chunks); }, firstFrame);
  cmDirty = false; syncLatex(true);
}

/* ---------- side pane ---------- */
function setSide(k) {
  S.side = k;
  $$('#side .tab').forEach(t => t.setAttribute('aria-selected', t.dataset.tab === k ? 'true' : 'false'));
  $$('#side .pane').forEach(p => { p.hidden = p.id !== 'pane-' + k; });
  $('#app').classList.remove('noside');
  if (k === 'deck' && $('#deckPages')._pending) showDeck($('#deckPages')._pending);
  if (k === 'slide' && $('#slidePdf')._pending) showFramePdf($('#slidePdf')._pending);
  if (k === 'latex') { cm.refresh(); if (cm._stale || !cmDirty) syncLatex(true); }
}

/* ---------- title page details ---------- */
async function titleInfo() {
  const F = ED.ctx.fields, keys = [['title', 'Title'], ['subtitle', 'Subtitle'], ['author', 'Author'], ['institute', 'Institute'], ['date', 'Date']];
  const dlg = $('#dlg');
  dlg.innerHTML = '<h3>Title page</h3><p class="muted">LaTeX allowed, e.g. <code>\\today</code>, <code>\\and</code>, <code>\\\\</code>.</p>' +
    keys.map(([k, l]) => '<label class="fld"><span>' + l + '</span><input data-k="' + k + '" spellcheck="false" value="' + esc(F[k] ? F[k].value : '') + '"></label>').join('') +
    '<div class="btns"><button class="ghost" data-r="0">Cancel</button><button class="pri" data-r="1">OK</button></div>';
  const ok = await openDlg(dlg);
  if (!ok) return;
  structural(() => {
    let pre = S.doc.pre;
    const vals = {}; $$('input', dlg).forEach(i => { vals[i.dataset.k] = i.value; });
    for (const [k] of keys.slice().reverse()) {
      const f = TM.preambleField(pre, k), v = vals[k];
      if (f) { if (v !== f.value) pre = pre.slice(0, f.a) + v + pre.slice(f.b); }
      else if (v.trim()) { const at = TM.indexOfCode(pre, '\\begin{document}'); pre = pre.slice(0, at) + '\\' + k + '{' + v + '}\n' + pre.slice(at); }
    }
    S.doc.pre = pre;
  });
  S.framePdf.clear(); scheduleFrame(0);
}

/* ---------- small dialogs ---------- */
function openDlg(dlg) {
  return new Promise(res => {
    const ov = $('#overlay'); ov.hidden = false;
    const first = dlg.querySelector('input,textarea'); if (first) setTimeout(() => { first.focus(); if (first.select && first.tagName === 'INPUT') first.select(); }, 0);
    const done = v => { ov.hidden = true; dlg.onclick = null; dlg.onkeydown = null; res(v); };
    dlg.onclick = e => { const b = e.target.closest('[data-r]'); if (b) done(b.dataset.r === '1'); };
    dlg.onkeydown = e => { if (e.key === 'Escape') { e.preventDefault(); done(false); } if (e.key === 'Enter' && (e.target.tagName === 'INPUT' || e.metaKey)) { e.preventDefault(); done(true); } };
  });
}
async function ask(title, label, value, mono, multi) {
  const dlg = $('#dlg');
  dlg.innerHTML = '<h3>' + esc(title) + '</h3><p class="muted">' + esc(label) + '</p>' + (multi ? '<textarea class="mono" rows="8" spellcheck="false"></textarea>' : '<input class="' + (mono ? 'mono' : '') + '" spellcheck="false">') +
    '<div class="btns"><button class="ghost" data-r="0">Cancel</button><button class="pri" data-r="1">OK</button></div>';
  const f = dlg.querySelector('input,textarea'); f.value = value || '';
  return (await openDlg(dlg)) ? f.value : null;
}
async function confirmDlg(title, detail) {
  const dlg = $('#dlg');
  dlg.innerHTML = '<h3>' + esc(title) + '</h3><p class="muted">' + esc(detail || '') + '</p><div class="btns"><button class="ghost" data-r="0">Cancel</button><button class="pri" data-r="1">OK</button></div>';
  return openDlg(dlg);
}
function menu(x, y, items) {
  const m = $('#menu'); m.innerHTML = '';
  for (const it of items) { if (!it) { m.append(document.createElement('hr')); continue; } const b = document.createElement('button'); b.textContent = it[0]; b.onclick = () => { m.hidden = true; it[1](); }; m.append(b); }
  m.hidden = false; m.style.left = Math.min(x, innerWidth - 200) + 'px'; m.style.top = Math.min(y, innerHeight - m.offsetHeight - 8) + 'px';
  setTimeout(() => document.addEventListener('mousedown', function off(e) { if (!m.contains(e.target)) { m.hidden = true; document.removeEventListener('mousedown', off); } }), 0);
}

/* ---------- files ---------- */
async function save(as) {
  flushEdit();
  const t = text();
  let r;
  if (!S.path || as) {
    r = await H.saveAs(t, S.path ? S.name : 'slides.tex');
    if (!r) return false;
    S.path = r.path; S.name = r.name; ED.ctx.docPath = S.path; ED.figCache.clear();
    $('#docname').textContent = S.name; $('#docname').title = S.path;
    if (slideEl) select(S.cur);
  } else r = await H.save(S.path, t);
  S.saved = t; setDirty(false);
  if (r && r.copied && r.copied.length) toast('Saved. Copied ' + r.copied.join(', ') + ' next to the file so it typesets anywhere.', 4000);
  else toast('Saved', 1200);
  return true;
}
async function openFile(p) {
  if (S.dirty) { const a = await H.askSave(S.name); if (a === 'cancel') return; if (a === 'save' && !(await save())) return; }
  const r = p ? await H.read(p) : await H.openDialog();
  if (!r) return;
  past.length = 0; future.length = 0; lastSnap = null;
  S.saved = r.text;
  load(r.text, r.path, r.name);
  snap();
}
async function closeRequest() {
  const a = await H.askSave(S.name);
  if (a === 'cancel') return;
  if (a === 'save' && !(await save())) return;
  H.closeNow();
}

/* ---------- commands ---------- */
function inField() { const a = document.activeElement; return a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.closest('.CodeMirror')); }
let lastCmd = { k: '', t: 0 };
async function cmd(c, arg) {
  const key = c + '|' + (arg == null ? '' : arg), now = Date.now();
  if (key === lastCmd.k && now - lastCmd.t < 350) return;
  lastCmd = { k: key, t: now };
  if (S.doc && $('#app').classList.contains('nodoc') && !['save', 'save-as', 'open-path', 'tab', 'close-request', 'typeset', 'undo', 'redo', 'toggle-side'].includes(c)) return;
  switch (c) {
    case 'save': return save();
    case 'save-as': return save(true);
    case 'open-path': return openFile(arg);
    case 'close-request': return closeRequest();
    case 'export': { if (!S.deck || S.deckText !== text()) { const r = await typeset(); if (!r || !r.pdf) return; } const p = await H.exportPdf(); if (p) toast('Exported ' + p.split('/').pop()); return; }
    case 'reveal': if (S.path) H.reveal(S.path); return;
    case 'undo': if (inField()) return H.native('undo'); return undo();
    case 'redo': if (inField()) return H.native('redo'); return redo();
    case 'new-slide': return newSlide();
    case 'dup-slide': return dupSlide();
    case 'title-slide': return newTitleSlide();
    case 'del-slide': return delSlide();
    case 'move-up': return moveSlide(-1);
    case 'move-down': return moveSlide(1);
    case 'new-section': return newSection();
    case 'prev-slide': case 'next-slide': { const f = frameIdx(), k = f.indexOf(S.cur) + (c === 'next-slide' ? 1 : -1); if (f[k] != null) select(f[k]); return; }
    case 'typeset': return typeset();
    case 'present': return present();
    case 'tab': return setSide(arg);
    case 'toggle-side': $('#app').classList.toggle('noside'); setTimeout(fit, 0); return;
    case 'zoom': { const z = slideEl ? parseFloat(slideEl.style.zoom) || 1 : 1; S.zoom = arg === 0 ? 0 : Math.max(0.3, Math.min(4, z * (arg > 0 ? 1.15 : 1 / 1.15))); fit(); return; }
    case 'title-info': return titleInfo();
    case 'indent': return ED.indent();
    case 'pdf-zoom': { const pane = S.side === 'deck' ? 'deck' : 'slide'; if (S.side !== pane) setSide(pane); paneZoom(pane, +arg === 0 ? 0 : +arg > 0 ? 1.2 : 1 / 1.2); return; }
    case 'aspect': { const pre = TM.setAspect(S.doc.pre, arg || null); if (pre === S.doc.pre) return; structural(() => { S.doc.pre = pre; }); toast('Slide size: ' + aspectName(TM.look(pre).aspect)); return; }
    case 'outdent': return ED.outdent();
  }
  if (!slideEl) { toast('Add a slide first.'); return; }
  if (c.startsWith('fmt-')) { ED.fmt(c.slice(4)); return; }
  switch (c) {
    case 'ins-math': if (!ED.openLatexWindow('$$', 1)) toast('Click in some text first.'); return;
    case 'ins-itemize': case 'ins-enumerate': { const env = c.slice(4); ED.insertBlock('\\begin{' + env + '}\n  \\item\n\\end{' + env + '}'); return; }
    case 'ins-eq': { if (!ED.openLatexWindow('\\begin{equation}\n  \n  \\label{eq:}\n\\end{equation}', 19)) { const b = ED.insertBlock('\\begin{equation}\n  \n\\end{equation}', false); if (b) ED.openBlockMath(b); } return; }
    /* theorem-like blocks: beamer defines theorem, lemma, corollary, definition, example, proof */
    case 'ins-env': { const b = ED.insertBlock('\\begin{' + arg + '}\n\\end{' + arg + '}', false); if (b) { const t = b.querySelector('.kids .tx:not(.code)'); if (t) ED.caretTo(t); } return; }
    case 'ins-columns': ED.insertBlock('\\begin{columns}[T]\n  \\begin{column}{0.48\\textwidth}\n  \\end{column}\n  \\begin{column}{0.48\\textwidth}\n  \\end{column}\n\\end{columns}'); return;
    case 'ins-block': case 'ins-alertblock': case 'ins-exampleblock': { const env = c.slice(4); const b = ED.insertBlock('\\begin{' + env + '}{Title}\n\\end{' + env + '}', false); if (b && b._ttl) { b._ttl.focus(); const r = document.createRange(); r.selectNodeContents(b._ttl); const s = getSelection(); s.removeAllRanges(); s.addRange(r); } return; }
    case 'ins-figure': { const f = await H.pickFigure(); if (!f) return; ED.insertBlock('\\begin{center}\n  \\includegraphics[width=0.8\\textwidth]{' + f + '}\n\\end{center}', false); return; }
    case 'ins-pause': ED.insertBlock('\\pause', false); return;
    case 'ins-tex': ED.insertTexBox(); return;
  }
}

/* ---------- start ---------- */
function wire() {
  H.onMenu((c, a) => cmd(c, a));
  /* shortcuts handled in the page (the editor would otherwise eat ⌘B / ⌘I before the menu sees them) */
  const KEYS = { 'b': 'fmt-textbf', 'i': 'fmt-emph', '-': 'ins-itemize', '1': 'ins-enumerate' };
  document.addEventListener('keydown', e => {
    if (e.metaKey === e.ctrlKey || e.altKey || inField()) return;   /* ⌘ or ⌃ alone (⌃⌘1… are the side tabs) */
    const k = e.key.toLowerCase();
    if (e.shiftKey && k === 'a') { e.preventDefault(); cmd('fmt-alert'); return; }
    if (!e.shiftKey && KEYS[k]) { e.preventDefault(); e.stopPropagation(); cmd(KEYS[k]); }
  }, true);
  $('#bColor').addEventListener('mousedown', e => e.preventDefault());
  $('#bColor').onclick = () => colorMenu($('#bColor'));
  $$('#bar [data-cmd]').forEach(b => { b.addEventListener('mousedown', e => e.preventDefault()); b.onclick = () => cmd(b.dataset.cmd, b.dataset.arg); });
  $$('#side .tab').forEach(t => { t.onclick = () => setSide(t.dataset.tab); });
  $('#bExport').onclick = () => cmd('export');
  $('#bRawLog').onclick = () => { const r = $('#rawlog'); r.hidden = !r.hidden; };
  $$('.pz button').forEach(b => { b.onclick = () => { const v = +b.dataset.pz; paneZoom(b.closest('.pz').dataset.pane, v === 0 ? 0 : v > 0 ? 1.2 : 1 / 1.2); }; });
  /* pinch on the trackpad, or ⌘/ctrl + scroll, zooms the page under it */
  for (const [id, pane] of [['#slidePdf', 'slide'], ['#deckPages', 'deck']]) $(id).addEventListener('wheel', e => { if (!e.ctrlKey && !e.metaKey) return; e.preventDefault(); paneZoom(pane, Math.exp(-e.deltaY * 0.01)); }, { passive: false });
  $('#stage').addEventListener('mousedown', e => { if (e.target.id === 'stage' || e.target.id === 'stageInner') { ED.selectBlock(null); } });
  $('#sorter').addEventListener('keydown', e => {
    if (e.target !== $('#sorter')) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); cmd(e.key === 'ArrowDown' ? 'next-slide' : 'prev-slide'); }
    if (e.key === 'Backspace' || e.key === 'Delete') { e.preventDefault(); delSlide(); }
    /* ⏎: back into the slide */
    if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) { e.preventDefault(); const t = ED.editables(); if (t.length) ED.caretTo(t.find(x => !x.classList.contains('ttl') || !x.classList.contains('empty')) || t[0], true); }
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey) {
      const k = e.key.toLowerCase();
      if (k === 'c' || k === 'x') { e.preventDefault(); copySlide(k === 'x'); }
      if (k === 'v') { e.preventDefault(); pasteSlides(); }
    }
  });
  /* Edit ▸ Copy / Cut / Paste while the sidebar has the focus */
  for (const type of ['copy', 'cut', 'paste']) document.addEventListener(type, e => {
    if (document.activeElement !== $('#sorter')) return;
    e.preventDefault();
    if (Date.now() - slideClipAt < 400) return;   /* the keys already did it */
    if (type === 'paste') pasteSlides(e.clipboardData.getData('text/plain'));
    else { copySlide(type === 'cut'); e.clipboardData.setData('text/plain', slideClip); }
  });
  /* split drag */
  const split = $('#split');
  split.onmousedown = e => { e.preventDefault(); const sx = e.clientX, w0 = $('#side').offsetWidth; const mv = ev => { $('#side').style.width = Math.max(260, Math.min(innerWidth * 0.6, w0 - (ev.clientX - sx))) + 'px'; fit(); }; const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); if (S.cur >= 0) { const r = S.framePdf.get(frameDoc(S.cur).text); if (r) showFramePdf(r); } if (S.deck) showDeck(S.deck); }; addEventListener('mousemove', mv); addEventListener('mouseup', up); };
  new ResizeObserver(() => fit()).observe($('#stage'));
  initLatex();
}
async function start() {
  wire();
  const info = await H.texInfo().catch(() => ({}));
  $('#stTex').textContent = info.pdflatex ? info.version : 'TeX not found';
  if (!info.pdflatex) toast('No TeX installation found in /Library/TeX/texbin. The editor works; typesetting needs MacTeX.', 6000);
  const l = await H.launch();
  if (l && l.path) { const r = await H.read(l.path).catch(e => { toast('Could not open ' + l.path + ': ' + e.message); return null; }); if (r) { S.saved = r.text; load(r.text, r.path, r.name); snap(); return; } }
  S.saved = '';
  load(TEMPLATE, null, 'Untitled');
  S.saved = TEMPLATE; setDirty(false); snap();
  if (l && l.cmd) cmd(l.cmd, l.arg);
}
function whenMath(fn) { if (window.MathJax && MathJax.startup && MathJax.startup.promise) MathJax.startup.promise.then(fn); else setTimeout(() => whenMath(fn), 50); }
whenMath(() => { start().catch(e => { console.error(e); toast('Start failed: ' + e.message, 8000); }); });
