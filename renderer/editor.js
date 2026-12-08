/* AMLBeamer: the slide canvas. A frame's source → an editable slide; the slide → the frame's source.
   Leaves keep their source text (_src) and give it back unless edited; containers are written from their kept
   opening text, their children and their kept closing text. See DESIGN.md. */
'use strict';
/* globals TM, MathJax, pdfjsLib */
const ED = (() => {
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
const ctx = { prefixes: [], fields: {}, sections: [], indent: '  ', look: { bar: false, balls: false }, onChange: null, onSelectBlock: null };
const LISTS = new Set(['itemize', 'enumerate', 'description']);
const BOX = new Set(['block', 'alertblock', 'exampleblock']);
const ALIGN = { center: 'center', flushleft: 'left', flushright: 'right' };
const OVENV = new Set(['onlyenv', 'uncoverenv', 'visibleenv', 'invisibleenv', 'alertenv', 'actionenv', 'structureenv']);
const SELECTABLE = new Set(['box', 'thm', 'list', 'columns', 'fig', 'align', 'ov', 'other']);
/* the environments ⇧⏎ leaves (and ⏎ on an empty last line): blocks, theorem-likes and other boxes, not lists */
const LEAVABLE = new Set(['box', 'thm', 'fig', 'align', 'ov', 'other']);
const THMNAME = t => t === 'proof' ? 'Proof' : t[0].toUpperCase() + t.slice(1);

/* ---------- math ---------- */
const mathCache = new Map();
function mjPrep(t) {
  return t.replace(/\\(only|uncover|visible|invisible|onslide|alert|alt|temporal|pause)\s*<[^>]*>/g, '\\$1')
    .replace(/\\pause\b/g, '').replace(/\\alert(?![A-Za-z])/g, '\\color{red}').replace(/\\(only|uncover|visible|onslide)(?![A-Za-z])/g, '')
    .replace(/\\invisible\s*\{/g, '\\phantom{').replace(/\\label\{[^}]*\}/g, '').replace(/\\(nonumber|notag)\b/g, '\\notag');
}
function mathSVG(tex, display) {
  const key = (display ? 'D' : 'I') + tex;
  if (mathCache.has(key)) return mathCache.get(key);
  let html;
  try {
    if (!window.MathJax || !MathJax.tex2svg) return '<span class="mjwait">' + TM.esc(tex) + '</span>';
    const node = MathJax.tex2svg(mjPrep(tex) || '\\,', { display });
    const err = node.querySelector('[data-mjx-error]');
    html = err ? '<span class="merr" title="' + TM.esc(err.getAttribute('data-mjx-error')) + '">' + TM.esc(tex) + '</span>' : node.innerHTML;
  } catch (e) { html = '<span class="merr" title="' + TM.esc(String(e.message || e)) + '">' + TM.esc(tex) + '</span>'; }
  if (mathCache.size > 4000) mathCache.clear();
  mathCache.set(key, html);
  return html;
}
function eqBody(src, env) {
  if (env === '\\[') return { tex: src.slice(2, -2), display: true };
  if (env === '$$') return { tex: src.slice(2, -2), display: true };
  if (env === 'displaymath') return { tex: src.replace(/^\\begin\{displaymath\}|\\end\{displaymath\}$/g, ''), display: true };
  return { tex: src, display: true };
}
function renderMathIn(root) {
  for (const m of $$('span.m', root)) {
    const d = m.dataset.o === '$$' || m.dataset.o === '\\[';
    m.innerHTML = mathSVG(m.dataset.tex, d); m.classList.toggle('disp', d);
  }
}
function defineMacros(pre) {
  if (!window.MathJax || !MathJax.tex2svg) return;
  mathCache.clear();
  const defs = [], re = /\\(?:re|provide)?newcommand\*?|\\DeclareMathOperator\*?|\\def(?![A-Za-z])/g;
  const clean = pre.replace(/(^|[^\\])%.*$/gm, (x, a) => a + ' '.repeat(x.length - a.length));
  let m;
  while ((m = re.exec(clean))) {
    let i = m.index + m[0].length;
    while (/\s/.test(pre[i])) i++;
    if (pre[i] === '{') { const e = TM.readGroup(pre, i); if (e < 0) continue; i = e; } else { const n = /^\\[A-Za-z@]+/.exec(pre.slice(i)); if (!n) continue; i += n[0].length; }
    while (pre[i] === '[' || /[#\d ]/.test(pre[i])) { if (pre[i] === '[') { const e = TM.readBracket(pre, i); if (e < 0) break; i = e; } else i++; }
    while (/\s/.test(pre[i])) i++;
    if (pre[i] !== '{') continue;
    const e = TM.readGroup(pre, i); if (e < 0) continue;
    defs.push(pre.slice(m.index, e).replace(/\\providecommand/, '\\newcommand').replace(/^\\renewcommand/, '\\newcommand'));
    re.lastIndex = e;
  }
  for (const d of defs) { try { MathJax.texReset(); MathJax.tex2svg(d.startsWith('\\def') ? d : d.replace(/^\\newcommand/, '\\renewcommand'), { display: false }); } catch (e) { try { MathJax.tex2svg(d, { display: false }); } catch (x) { /* skip */ } } }
}

/* ---------- figures ---------- */
const figCache = new Map();
function figKey(f) { return f + '|' + ctx.docPath; }
async function figURL(file) {
  const k = figKey(file);
  if (figCache.has(k)) return figCache.get(k);
  const p = (async () => {
    const r = await window.host.readFigure(file, ctx.prefixes);
    if (!r || r.missing) return { missing: true, why: r && r.why };
    if (r.mime === 'application/pdf') {
      const doc = await pdfjsLib.getDocument({ data: r.data, isEvalSupported: false }).promise;
      const page = await doc.getPage(1);
      const vp1 = page.getViewport({ scale: 1 });
      const scale = Math.min(4, 1600 / vp1.width);
      const vp = page.getViewport({ scale });
      const c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height;
      await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
      return { url: c.toDataURL('image/png'), wpt: vp1.width, hpt: vp1.height };
    }
    const url = URL.createObjectURL(new Blob([r.data], { type: r.mime }));
    const im = new Image(); im.src = url; await im.decode().catch(() => {});
    return { url, wpt: im.naturalWidth * 0.75, hpt: im.naturalHeight * 0.75 };
  })();
  figCache.set(k, p);
  return p;
}
const PX_MM = 5;   /* CSS pixels per mm of slide at zoom 1 */
function lenPx(v) {
  const m = /^\s*([\d.]*)\s*(\\textwidth|\\linewidth|\\columnwidth|\\textheight|\\paperheight|\\paperwidth|cm|mm|in|pt|bp|em|ex)\s*$/.exec(v || '');
  if (!m) return null;
  const n = m[1] === '' ? 1 : parseFloat(m[1]);
  const u = m[2];
  if (u === '\\textwidth' || u === '\\linewidth' || u === '\\columnwidth') return { pct: n * 100 };
  if (u === '\\textheight') return { px: n * (ctx.aspect[1] - 25) * PX_MM };
  if (u === '\\paperheight') return { px: n * ctx.aspect[1] * PX_MM };
  if (u === '\\paperwidth') return { px: n * ctx.aspect[0] * PX_MM };
  const mm = { cm: 10, mm: 1, in: 25.4, pt: 0.3515, bp: 0.3528, em: 3.9, ex: 1.7 }[u];
  return { px: n * mm * PX_MM };
}
async function loadImg(chip) {
  const file = chip.dataset.file, opts = chip.dataset.opts || '';
  chip.classList.add('loading');
  let r;
  try { r = await figURL(file); } catch (e) { r = { missing: true, why: String(e.message || e) }; }
  chip.classList.remove('loading');
  if (!chip.isConnected) return;
  if (r.missing) { chip.classList.add('missing'); chip.innerHTML = '<span class="mi">▣ ' + TM.esc(file) + '</span>'; chip.title = r.why || ''; return; }
  const img = new Image(); img.src = r.url; img.draggable = false;
  const get = k => { const m = new RegExp('(?:^|,)\\s*' + k + '\\s*=\\s*([^,]+)').exec(opts); return m ? m[1].trim() : null; };
  const w = lenPx(get('width')), h = lenPx(get('height')), sc = get('scale');
  if (w && w.pct) img.style.width = w.pct + '%'; else if (w && w.px) img.style.width = w.px + 'px';
  else if (h && h.px) img.style.height = h.px + 'px';
  else if (sc) img.style.width = (parseFloat(sc) * r.wpt * 0.3528 * PX_MM) + 'px';
  else img.style.width = Math.min(r.wpt * 0.3528 * PX_MM, ctx.aspect[0] * PX_MM * 0.9) + 'px';
  if (w && w.pct) chip.style.width = '100%';
  chip.innerHTML = ''; chip.append(img);
}

/* ---------- rendering ---------- */
function setInline(tx, tex) {
  tx.innerHTML = TM.parseInline(tex || '');
  decorate(tx);
}
function decorate(root) {
  renderMathIn(root);
  for (const w of $$('span.w', root)) {
    if (w.firstChild && w.firstChild.classList && w.firstChild.classList.contains('badge')) continue;
    const ov = w.dataset.ov, col = w.dataset.color, cmd = (w.className.match(/w-(\w+)/) || [])[1];
    if (col) w.style.setProperty('--wc', cssColor(col));
    const tag = ov ? (['alert', 'structure'].includes(cmd) ? '' : cmd) + '⟨' + ov + '⟩' : (cmd === 'footnote' ? 'footnote' : cmd === 'href' || cmd === 'hyperlink' ? '🔗' : '');
    if (tag) { const b = el('span', 'badge', TM.esc(tag)); b.dataset.skip = '1'; b.contentEditable = 'false'; w.prepend(b); }
  }
  for (const c of $$('span.img', root)) loadImg(c);
  ensureGaps(root);
}
function ensureGaps(root) {
  for (const n of [...root.querySelectorAll('[contenteditable="false"]')]) {
    if (n.dataset.skip) continue;
    const nx = n.nextSibling;
    if (!nx || (nx.nodeType === 1 && nx.getAttribute('contenteditable') === 'false' && !nx.dataset.skip)) n.after(document.createTextNode('\u200b'));
  }
}
const COLORS = { red: '#d40000', blue: '#0000d4', green: '#008000', orange: '#ff8000', purple: '#800080', violet: '#800080', brown: '#996633', gray: '#808080', grey: '#808080', black: '#000', white: '#fff', cyan: '#00b0b0', magenta: '#d000d0', yellow: '#c8b400', teal: '#008080', olive: '#808000', lime: '#40b000', pink: '#ff7fbf', darkgray: '#404040', lightgray: '#bfbfbf' };
function cssColor(c) {
  c = c.trim(); const m = /^(\w+)!(\d+)(?:!(\w+))?$/.exec(c);
  const named = n => (ctx.colors && ctx.colors[n]) || COLORS[n] || n;
  if (m) { const a = named(m[1]); return `color-mix(in srgb, ${a} ${m[2]}%, ${m[3] ? named(m[3]) : 'white'})`; }
  return (ctx.colors && ctx.colors[c]) || COLORS[c] || 'var(--struct)';
}
function txEl(cls, tex, editable, ph) {
  const t = el('div', 'tx ' + cls);
  if (editable) { t.contentEditable = 'true'; t.spellcheck = true; }
  if (ph) t.dataset.ph = ph;
  t._orig = tex; t._dirty = false;
  setInline(t, tex);
  markEmpty(t);
  return t;
}
function markEmpty(t) { t.classList.toggle('empty', !t.querySelector('[contenteditable="false"]:not([data-skip]),img') && !t.textContent.replace(/\u200b/g, '').trim()); }

function renderSlide(src, editable) {
  const f = TM.parseFrame(src);
  const s = el('div', 'slide');
  s._f = f; s._editable = editable;
  const head = el('div', 'fhead');
  const t = txEl('ttl', f.title ? src.slice(f.title[0], f.title[1]) : null, editable, 'Slide title');
  const st = txEl('sub', f.sub ? src.slice(f.sub[0], f.sub[1]) : null, editable, 'Subtitle');
  head.append(t, st);
  s._t = t; s._st = st;
  if (!f.title && !editable) head.classList.add('none');
  if (!f.title) st.classList.add('hide');
  const body = el('div', 'fbody kids');
  body._tail = f.tail;
  for (const k of f.kids) body.append(renderBlock(k, editable));
  s._body = body;
  if (f.overlay) head.dataset.ov = f.overlay;
  s.append(head, body);
  if (editable) ensureText(body);
  decorateTheme(s, src);
  const tp = body.querySelector(':scope > .tp');
  if (tp && !f.title) s.classList.add('tpframe');
  if (/(^|,)\s*plain\s*(,|$)/.test(f.opts)) s.classList.add('plain');
  /* the frame's own t / c / b wins; otherwise the class option (\documentclass[t]{beamer}) */
  const va = /(^|,)\s*t\s*(,|$)/.test(f.opts) ? 't' : /(^|,)\s*b\s*(,|$)/.test(f.opts) ? 'b' : /(^|,)\s*c\s*(,|$)/.test(f.opts) ? 'c' : ctx.valign;
  if (va === 't') s.classList.add('valign-t');
  else if (va === 'b') s.classList.add('valign-b');
  renumber(s);
  return s;
}
/* header strip, footline and sidebar of the theme: drawn around the frame, never edited */
function inl(tex) { if (!tex) return ''; const d = el('span'); d.innerHTML = TM.parseInline(tex.replace(/\\\\(\[[^\]]*\])?/g, ' ').replace(/\\and\b/g, ', ').replace(/\\today\b/g, new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }))); renderMathIn(d); for (const r of $$('span.raw:not(.sym):not(.tie):not(.sp)', d)) r.remove(); return d.innerHTML; }
function decorateTheme(s, src) {
  const L = ctx.look; if (!L || !ctx.meta) return;
  const M = ctx.meta(src), F = ctx.fields || {};
  s.style.setProperty('--prog', M.total ? (M.n / M.total).toFixed(4) : '0');
  const fv = k => F[k] ? (F[k].short != null ? F[k].short : F[k].value) : '';
  if (L.head) {
    const h = el('div', 'hstrip');
    h.innerHTML = '<div class="hs1">' + (M.secs || []).map(t => '<span' + (t === M.sec ? ' class="on"' : '') + '>' + inl(t) + '</span>').join('') + '</div><div class="hs2">' + inl(M.sub) + '</div>';
    s.prepend(h);
  }
  if (L.foot) {
    const f = el('div', 'footl');
    const inst = fv('institute');
    if (L.foot === 'info') f.innerHTML = '<span class="f1">' + inl(fv('author')) + (inst ? ' (' + inl(inst) + ')' : '') + '</span><span class="f2">' + inl(fv('title')) + '</span><span class="f3"><span>' + inl(fv('date')) + '</span><span>' + M.n + ' / ' + M.total + '</span></span>';
    else f.innerHTML = '<span class="f1">' + inl(fv('author')) + '</span><span class="f2">' + inl(fv('title')) + '</span>';
    s.append(f);
  }
  /* metropolis: the frame number at the bottom right */
  if (L.mm && M.n) { const f = el('div', 'mmnum', String(M.n)); f.contentEditable = 'false'; s.append(f); }
  if (L.side) {
    const d = el('div', 'sidebar');
    d.innerHTML = '<div class="sbt">' + inl(fv('title')) + '</div><div class="sba">' + inl(fv('author')) + '</div>' + (M.secs || []).map(t => '<div class="sbs' + (t === M.sec ? ' on' : '') + '">' + inl(t) + '</div>').join('');
    s.append(d);
  }
}
function renderBlock(b, ed) {
  let d;
  if (b.k === 'para') {
    d = el('div', 'blk para');
    d.append(txEl('', b.src, ed));
  } else if (b.k === 'eq') {
    d = el('div', 'blk eq');
    const { tex } = eqBody(b.src, b.env);
    d.innerHTML = mathSVG(tex, true);
    if (ed) d.tabIndex = -1;
  } else if (b.k === 'pause') {
    d = el('div', 'blk pause', '<span>pause' + TM.esc(b.src.slice(6)) + '</span>');
    if (ed) d.tabIndex = -1;
  } else if (b.k === 'tp') {
    d = el('div', 'blk tp'); d.innerHTML = titlePageHTML(); renderMathIn(d);
    if (ed) d.tabIndex = -1;
  } else if (b.k === 'toc') {
    d = el('div', 'blk toc', '<ol>' + ctx.sections.filter(x => x.level === 'section').map(x => '<li>' + TM.parseInline(x.title) + '</li>').join('') + '</ol>');
    renderMathIn(d);
    if (ed) d.tabIndex = -1;
  } else if (b.k === 'tex') {
    d = el('div', 'blk tex' + (b.comment ? ' cmt' : '') + (b.cmd ? ' small' : ''));
    if (b.env) d.dataset.env = b.env; else if (b.cmd) d.dataset.env = '\\' + b.cmd;
    const pre = el('pre', 'tx code'); pre.textContent = b.src;
    if (ed) { try { pre.contentEditable = 'plaintext-only'; } catch (e) { pre.contentEditable = 'true'; } pre.spellcheck = false; }
    pre._orig = b.src;
    d.append(pre);
  } else {
    d = renderCont(b, ed);
  }
  d._k = b.k; d._lead = b.lead; d._src = b.src;
  return d;
}
function renderCont(b, ed) {
  const env = b.env;
  const kind = env === 'item' ? 'item' : LISTS.has(env) ? 'list' : env === 'columns' ? 'columns' : env === 'column' || env === 'minipage' ? 'column'
    : BOX.has(env) ? 'box' : TM.THMS.includes(env) ? 'thm' : ALIGN[env] ? 'align' : /^figure/.test(env) ? 'fig' : OVENV.has(env) ? 'ov' : 'other';
  const d = el('div', 'blk cont ' + kind + ' env-' + env.replace('*', 's'));
  d.dataset.env = env;
  d._headPre = b.headPre; d._headPost = b.headPost; d._foot = b.foot; d._kind = kind;
  if (kind === 'list') { d.dataset.list = env; if (b.opt) d.dataset.opt = b.opt; }
  if (kind === 'item') {
    const mk = el('span', 'mk'); mk.contentEditable = 'false'; d.append(mk);
    if (b.label != null) { const lb = el('span', 'dlabel', TM.parseInline(b.label)); renderMathIn(lb); mk.append(lb); }
    if (b.ov) { const o = el('span', 'ovb', '⟨' + TM.esc(b.ov) + '⟩'); d.append(o); }
  }
  if (kind === 'box' || kind === 'thm') {
    const bt = el('div', 'btitle');
    if (kind === 'thm') bt.append(el('span', 'thmname', THMNAME(env) + (b.title != null ? ' ' : '')));
    if (b.title != null) { const t = txEl('bt', b.title, ed, 'Title'); d._ttl = t; if (kind === 'thm') { bt.append('('); bt.append(t); bt.append(')'); } else bt.append(t); }
    d.append(bt);
  }
  if (b.ov && kind !== 'item') d.dataset.ov = b.ov;
  if (kind === 'ov') { const o = el('span', 'ovtag', TM.esc(env.replace('env', '')) + '⟨' + TM.esc(b.ov || '') + '⟩'); d.append(o); }
  if (kind === 'column') { const fr = TM.widthFrac(b.width); if (fr) d.style.flex = '0 0 ' + (fr * 100) + '%'; }
  if (kind === 'columns') { const o = (b.headPre.match(/\[([^\]]*)\]/) || [])[1] || ''; d.dataset.align = /(^|,)\s*[tT]\s*(,|$)/.test(o) ? 't' : /(^|,)\s*b\s*(,|$)/.test(o) ? 'b' : 'c'; }
  if (kind === 'align') d.style.textAlign = ALIGN[env];
  if (kind === 'other' || kind === 'fig') d.dataset.envname = env;
  const kids = el('div', 'kids');
  kids._tail = b.tail;
  for (const k of b.kids) kids.append(renderBlock(k, ed));
  d._kids = kids;
  d.append(kids);
  if (ed && kind === 'item') { const f = kids.firstElementChild; if (!f || f._k !== 'para') kids.prepend(newPara(' ', ed)); }
  if (ed && (kind === 'box' || kind === 'thm' || kind === 'column' || kind === 'align' || kind === 'ov' || kind === 'fig' || kind === 'other')) ensureText(kids);
  /* a whole environment can be selected (click its title or edge, or Esc inside it) to copy, cut, delete or move past it */
  if (ed && SELECTABLE.has(kind)) d.tabIndex = -1;
  return d;
}
function ensureText(kids) { if (!kids.children.length) kids.append(newPara(leadFor(kids, null, 'para'), true)); }
function newPara(lead, ed, tex) { const d = renderBlock({ k: 'para', src: tex || '' }, ed); d._lead = lead; d._new = true; d._src = ''; d.firstChild._dirty = true; return d; }
function titlePageHTML() {
  const F = ctx.fields, row = (k, cls) => F[k] ? '<div class="' + cls + '">' + TM.parseInline(F[k].value).replace(/data-tex="\\today"[^>]*>today/, m => m.replace(/>today$/, '>' + new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }))) + '</div>' : '';
  const title = F.title ? '<div class="tpbox">' + row('title', 'tpt') + row('subtitle', 'tps') + '</div>' : '<div class="tpbox empty">Title page — set the title with Format ▸ Title Page Details</div>';
  return title + row('author', 'tpa') + row('institute', 'tpi') + row('date', 'tpd') + (F.titlegraphic ? row('titlegraphic', 'tpg') : '');
}
/* numbers for enumerate items and nesting depth for bullets */
function renumber(root) {
  for (const l of $$('.cont.list', root)) {
    let n = 0; const depth = $$('.cont.list', root).filter(x => x.contains(l) && x !== l).length;
    l.dataset.depth = depth;
    for (const it of l._kids.children) {
      if (it._kind !== 'item') continue;
      n++;
      const mk = it.querySelector(':scope > .mk'); if (!mk || mk.querySelector('.dlabel')) continue;
      if (l.dataset.list === 'enumerate') { const st = depth === 0 ? n + '.' : depth === 1 ? String.fromCharCode(96 + n) + ')' : romanLower(n) + '.'; mk.textContent = st; mk.classList.add('num'); }
      else { mk.textContent = ctx.look.mm ? '•' : ctx.look.balls ? '●' : depth === 0 ? '▶' : depth === 1 ? '▸' : '▹'; mk.classList.remove('num'); mk.classList.toggle('ball', !!ctx.look.balls); }
    }
  }
}
function romanLower(n) { const v = [[10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']]; let s = ''; for (const [a, r] of v) while (n >= a) { s += r; n -= a; } return s; }

/* ---------- writing LaTeX ---------- */
function inlineTex(node) {
  let o = '';
  for (const c of node.childNodes) {
    if (c.nodeType === 3) { o += TM.escText(c.data); continue; }
    if (c.nodeType !== 1) continue;
    const d = c.dataset;
    if (d.skip) continue;
    if (c.classList.contains('m')) { o += d.o + d.tex + d.c; continue; }
    if (d.tex != null) { o += d.tex; continue; }
    if (d.open != null) { o += d.open + inlineTex(c) + (d.close || '}'); continue; }
    if (c.tagName === 'BR') { if (c.nextSibling && !(c.nextSibling.nodeType === 3 && !c.nextSibling.data.replace(/\u200b/g, ''))) o += '\\\\ '; continue; }
    if (c.tagName === 'B' || c.tagName === 'STRONG') { o += '\\textbf{' + inlineTex(c) + '}'; continue; }
    if (c.tagName === 'I' || c.tagName === 'EM') { o += '\\emph{' + inlineTex(c) + '}'; continue; }
    if (c.tagName === 'DIV' || c.tagName === 'P') { if (o && !/\s$/.test(o)) o += ' '; o += inlineTex(c); continue; }
    o += inlineTex(c);
  }
  return o;
}
function plainOf(n) {
  let s = '';
  (function w(x) { for (const c of x.childNodes) { if (c.nodeType === 3) s += c.data; else if (c.tagName === 'BR') s += '\n'; else { if (/^(DIV|P)$/.test(c.tagName) && s && !s.endsWith('\n')) s += '\n'; w(c); } } })(n);
  return s.replace(/\u200b/g, '').replace(/\n+$/, '');
}
const txTex = t => t._dirty ? inlineTex(t).replace(/^\s+|\s+$/g, '') : (t._orig || '');
function blockTex(b) {
  switch (b._k) {
    case 'para': { const t = b.firstChild; return (t._dirty || b._new) ? txTex(t) : b._src; }
    case 'tex': { const p = b.firstChild; return p._dirty ? plainOf(p) : b._src; }
    case 'cont': return b._headPre + (b._ttl ? txTex(b._ttl) : '') + b._headPost + kidsTex(b._kids) + b._kids._tail + b._foot;
    default: return b._src;
  }
}
function kidsTex(kids) {
  let o = '';
  for (const c of kids.children) { if (c._k == null) continue; const t = blockTex(c); if (!t && (c._k === 'para' || c._k === 'tex')) continue; o += c._lead + t; }
  return o;
}
function frameTex(s) {
  const f = s._f, src = f.src;
  /* a bare \maketitle slide stays as it is until something is added; then it becomes a real frame */
  if (f.form === 'bare') {
    const body = kidsTex(s._body) + s._body._tail;
    const nt = s._t._dirty ? txTex(s._t) : '';
    if (body === src && !nt) return src;
    return '\\begin{frame}' + (nt ? '{' + nt + '}' : '') + '\n' + ctx.indent + body.replace(/^\s+/, '').replace(/\s+$/, '') + '\n\\end{frame}';
  }
  let head = src.slice(0, f.blocksStart);
  const T = s._t, S = s._st;
  const nt = T._dirty ? txTex(T) : null, ns = S._dirty ? txTex(S) : null;
  if (f.sub && ns != null) head = head.slice(0, f.sub[0]) + ns + head.slice(f.sub[1]);
  else if (!f.sub && ns && f.title) { const at = f.title[1] + 1; head = head.slice(0, at) + (f.titleKind === 'cmd' ? '\n' + ctx.indent + '\\framesubtitle{' + ns + '}' : '{' + ns + '}') + head.slice(at); }
  if (f.title && nt != null) head = head.slice(0, f.title[0]) + nt + head.slice(f.title[1]);
  else if (!f.title && nt) {
    const sub = ns ? (f.form === 'env' ? '{' + ns + '}' : '\n' + ctx.indent + '\\framesubtitle{' + ns + '}') : '';
    if (f.form === 'env') head = head.slice(0, f.insertAt) + '{' + nt + '}' + sub + head.slice(f.insertAt);
    else head = head + '\n' + ctx.indent + '\\frametitle{' + nt + '}' + sub;
  }
  return head + kidsTex(s._body) + s._body._tail + src.slice(f.blocksEnd);
}

/* ---------- leads and indentation for new blocks ---------- */
function indentOf(lead) { if (lead == null) return null; const i = lead.lastIndexOf('\n'); if (i < 0) return null; const r = lead.slice(i + 1); return /^[ \t]*$/.test(r) ? r : null; }
function ownIndent(blk) {
  for (let b = blk; b; b = parentBlk(b)) { const i = indentOf(b._lead); if (i != null) return i; if (b._kids && b._kids._tail != null && indentOf(b._kids._tail) != null && b !== blk) return indentOf(b._kids._tail); }
  return '';
}
function parentBlk(b) { const k = b.parentElement; return k && k.parentElement && k.parentElement.classList.contains('blk') ? k.parentElement : null; }
function childIndent(kids) {
  for (const c of kids.children) { const i = indentOf(c._lead); if (i != null) return i; }
  const owner = kids.parentElement;
  if (owner && owner.classList.contains('slide')) return ctx.indent;
  if (owner && owner.classList.contains('blk')) { const base = indentOf(kids._tail); return (base != null ? base : ownIndent(owner)) + '  '; }
  return ctx.indent;
}
function leadFor(kids, prev, kind) {
  const ind = childIndent(kids);
  if (kids.parentElement && kids.parentElement._kind === 'item' && !prev) return ' ';
  if (!prev) return '\n' + ind;
  return (prev._k === 'para' && kind === 'para' ? '\n\n' : '\n') + ind;
}
/* a block from LaTeX source, indented to sit at indent ind */
function blockFromTex(tex, lead) {
  const r = TM.parseBlocks(tex, 0, tex.length, 'frame');
  const b = r.kids[0]; b.lead = lead;
  const d = renderBlock(b, true); d._new = true;
  return d;
}
function newItem(lead, list, textFrag) {
  let head = '\\item';
  const prev = [...list._kids.children].reverse().find(x => x._kind === 'item');
  const pm = prev && /^\\item\s*(<[^>]*\+[^>]*>)/.exec(prev._headPre);
  if (pm) head += pm[1];
  if (list.dataset.list === 'description') head += '[]';
  const d = renderCont({ k: 'cont', env: 'item', headPre: head, headPost: '', foot: '', title: null, kids: [], tail: '', ov: pm ? pm[1].slice(1, -1) : '' }, true);
  d._k = 'cont'; d._lead = lead; d._new = true;
  const p = d._kids.firstElementChild;
  if (textFrag) { p.firstChild.append(textFrag); }
  decorate(p.firstChild); markEmpty(p.firstChild);
  return d;
}

/* ---------- editing ---------- */
let root = null;   /* the editable slide */
function changed(t, struct) { if (t) { t._dirty = true; markEmpty(t); } if (root) renumber(root); if (ctx.onChange) ctx.onChange(struct); }
/* a structural step (new item, indent, bold, insert…) is its own undo step: record the typing before it */
function before() { if (ctx.onBefore) ctx.onBefore(); }
const txOf = n => n && (n.nodeType === 1 ? n : n.parentElement).closest('.tx');
function blkOf(n) { return n && (n.nodeType === 1 ? n : n.parentElement).closest('.blk'); }
function editables() { return root ? $$('.tx', root).filter(t => t.isContentEditable && !t.classList.contains('hide') && t.offsetParent) : []; }
function caretTo(t, atEnd) {
  if (!t) return;
  t.focus({ preventScroll: true });
  const r = document.createRange();
  r.selectNodeContents(t); r.collapse(!atEnd);
  const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  t.scrollIntoView({ block: 'nearest' });
}
function caretInfo(t) {
  const s = getSelection(); if (!s.rangeCount) return null;
  const r = s.getRangeAt(0);
  if (!t.contains(r.startContainer)) return null;
  const pre = document.createRange(); pre.selectNodeContents(t); pre.setEnd(r.startContainer, r.startOffset);
  const post = document.createRange(); post.selectNodeContents(t); post.setStart(r.endContainer, r.endOffset);
  const txt = x => { const d = document.createElement('div'); d.append(x.cloneContents()); return d.textContent.replace(/\u200b/g, '') + (d.querySelector('[contenteditable="false"]:not([data-skip])') ? 'x' : ''); };
  return { r, collapsed: r.collapsed, atStart: r.collapsed && !txt(pre), atEnd: r.collapsed && !txt(post), pre, post };
}
function lineEdge(t, up) {
  const s = getSelection(); if (!s.rangeCount) return true;
  const r = s.getRangeAt(0).cloneRange(); r.collapse(true);
  let rc = r.getClientRects()[0];
  if (!rc) { const sp = document.createElement('span'); sp.textContent = '\u200b'; r.insertNode(sp); rc = sp.getBoundingClientRect(); sp.remove(); t.normalize(); }
  const tr = t.getBoundingClientRect(), lh = parseFloat(getComputedStyle(t).lineHeight) || 24;
  return up ? rc.top - tr.top < lh * 0.8 : tr.bottom - rc.bottom < lh * 0.8;
}
function moveTo(t, dir, x) {
  const list = editables(), i = list.indexOf(t);
  const nx = list[i + dir];
  if (!nx) return false;
  if (x != null && document.caretRangeFromPoint) {
    const rc = nx.getBoundingClientRect(), lh = parseFloat(getComputedStyle(nx).lineHeight) || 24;
    const y = dir < 0 ? rc.bottom - lh / 2 : rc.top + lh / 2;
    nx.focus({ preventScroll: true });
    const r = document.caretRangeFromPoint(Math.min(Math.max(x, rc.left + 1), rc.right - 1), y);
    if (r && nx.contains(r.startContainer)) { const s = getSelection(); s.removeAllRanges(); s.addRange(r); nx.scrollIntoView({ block: 'nearest' }); return true; }
  }
  caretTo(nx, dir < 0);
  return true;
}
function splitAtCaret(t) {
  const ci = caretInfo(t); if (!ci) return null;
  if (!ci.collapsed) { ci.r.deleteContents(); }
  const post = document.createRange(); post.selectNodeContents(t);
  const s = getSelection().getRangeAt(0); post.setStart(s.endContainer, s.endOffset);
  const frag = post.extractContents();
  return frag;
}
function cleanFrag(frag) { const d = document.createElement('div'); d.append(frag); for (const b of $$('[data-skip]', d)) if (!b.classList.contains('badge')) b.remove(); for (const w of $$('span.w', d)) if (!w.textContent.replace(/\u200b/g, '') && !w.querySelector('[contenteditable="false"]:not([data-skip])')) w.remove(); const f = document.createDocumentFragment(); f.append(...d.childNodes); return f; }

function onKey(e) {
  const t = txOf(e.target);
  if (!t) return blockKey(e);
  const blk = blkOf(t), isCode = t.classList.contains('code');
  const mod = e.metaKey || e.ctrlKey;
  if (isCode) {
    if (e.key === 'Escape') { t.blur(); return; }
    if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.shiftKey && lineEdge(t, e.key === 'ArrowUp')) { if (moveTo(t, e.key === 'ArrowUp' ? -1 : 1)) e.preventDefault(); }
    return;
  }
  /* $ and \ open the math / LaTeX window: $…$ inline, $$…$$ display, \begin{equation|align…} a display block, \cmd a chip */
  if (e.key === '$' && !mod && !e.altKey) { e.preventDefault(); openLatexWindow('$$', 1); return; }
  if (e.key === '\\' && !mod && !e.altKey) { e.preventDefault(); openLatexWindow('\\', 1); return; }
  /* Esc: select the block around the text; outside any block, go to the slide sidebar */
  if (e.key === 'Escape') { const c = enclosing(blk, SELECTABLE); e.preventDefault(); if (c) selectBlock(c); else if (ctx.onEscape) ctx.onEscape(); return; }
  if (e.key === 'Enter' && !mod && !e.altKey) {
    e.preventDefault();
    const box = enclosing(blk, LEAVABLE);
    /* ⇧⏎ inside a theorem, block, …: leave it and type below it */
    if (e.shiftKey && box) { leaveBlock(box, blk, t); return; }
    if (e.shiftKey) { lineBreak(t, blk); return; }
    /* ⏎ on an empty last line of a theorem, block, …: leave it too */
    if (box && blk && blk._k === 'para' && blk.parentElement === box._kids && !blk.nextElementSibling && blk.previousElementSibling && t.classList.contains('empty')) { leaveBlock(box, blk, t); return; }
    if (t.classList.contains('ttl') || t.classList.contains('sub') || t.classList.contains('bt')) { const nx = editables()[editables().indexOf(t) + 1]; if (t.classList.contains('ttl') && root._st.classList.contains('hide')) { root._st.classList.remove('hide'); caretTo(root._st); return; } caretTo(nx); return; }
    enter(t, blk); return;
  }
  if (e.key === 'Tab' && !mod) { const it = blk && parentBlk(blk); if (it && it._kind === 'item') { e.preventDefault(); e.shiftKey ? outdent(it) : indent(it); } return; }
  if (e.key === 'Backspace' && !mod && !e.altKey) { const ci = caretInfo(t); if (ci && ci.atStart && ci.collapsed) { e.preventDefault(); backspace(t, blk); } return; }
  if (e.key === 'Delete' && !mod) { const ci = caretInfo(t); if (ci && ci.atEnd && ci.collapsed) { e.preventDefault(); del(t, blk); } return; }
  /* ⇧ + arrow at the edge of the text: select the equation or block next to it (or the one around it) */
  if (e.shiftKey && !mod && !e.altKey && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
    const ci = caretInfo(t), back = e.key === 'ArrowLeft' || e.key === 'ArrowUp';
    const edge = ci && ci.collapsed && (e.key === 'ArrowLeft' ? ci.atStart : e.key === 'ArrowRight' ? ci.atEnd : lineEdge(t, back));
    if (edge) { const nb = shiftNeighbour(blk, back ? -1 : 1, t); if (nb) { e.preventDefault(); selectBlock(nb); return; } }
    return;
  }
  if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.shiftKey && !mod) {
    if (lineEdge(t, e.key === 'ArrowUp')) {
      const s = getSelection(); const r = s.rangeCount && s.getRangeAt(0).getClientRects()[0];
      const nb = neighbourBlock(blk, e.key === 'ArrowUp' ? -1 : 1, t);
      if (nb) { e.preventDefault(); selectBlock(nb); return; }
      if (moveTo(t, e.key === 'ArrowUp' ? -1 : 1, r ? r.left : null)) e.preventDefault();
    }
    return;
  }
  if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !e.shiftKey && !mod && !e.altKey) {
    const ci = caretInfo(t); if (!ci || !ci.collapsed) return;
    if (e.key === 'ArrowLeft' && ci.atStart) { const nb = neighbourBlock(blk, -1, t); if (nb) { e.preventDefault(); selectBlock(nb); } else if (moveTo(t, -1)) e.preventDefault(); }
    if (e.key === 'ArrowRight' && ci.atEnd) { const nb = neighbourBlock(blk, 1, t); if (nb) { e.preventDefault(); selectBlock(nb); } else if (moveTo(t, 1)) e.preventDefault(); }
  }
}
/* a non-text block (equation, pause, title page) directly before / after the text block, to select it */
function neighbourBlock(blk, dir, t) {
  if (!blk || !t || t.classList.contains('ttl') || t.classList.contains('sub') || t.classList.contains('bt')) return null;
  if (blk._k !== 'para') return null;
  let n = dir < 0 ? blk.previousElementSibling : blk.nextElementSibling;
  if (n && n.tabIndex === -1 && !n.querySelector('.tx')) return n;
  return null;
}
/* the block ⇧+arrow selects from text: a selectable sibling in that direction, else the environment around the text */
function shiftNeighbour(blk, dir, t) {
  if (!blk || !t || t.classList.contains('ttl') || t.classList.contains('sub')) return null;
  if (t.classList.contains('bt')) return enclosing(blk, SELECTABLE);
  let b = blk;
  /* the first text of an item stands for the item */
  if (parentBlk(b) && parentBlk(b)._kind === 'item' && !(dir < 0 ? b.previousElementSibling : b.nextElementSibling)) b = parentBlk(b);
  const n = dir < 0 ? b.previousElementSibling : b.nextElementSibling;
  if (n && n.tabIndex === -1) return n;
  if (!n) return enclosing(parentBlk(b), SELECTABLE);
  return null;
}
let selBlk = null;
function selectBlock(b) {
  if (selBlk) selBlk.classList.remove('sel');
  selBlk = b;
  if (b) { b.classList.add('sel'); getSelection().removeAllRanges(); b.focus({ preventScroll: true }); b.scrollIntoView({ block: 'nearest' }); }
  if (ctx.onSelectBlock) ctx.onSelectBlock(b);
}
function blockKey(e) {
  const b = e.target.closest && e.target.closest('.blk.sel');
  if (!b) return;
  const mod = e.metaKey || e.ctrlKey;
  /* ⌘C ⌘X ⌘V on a selected block: its LaTeX through the system clipboard */
  if (mod && !e.altKey && !e.shiftKey && ['c', 'x', 'v'].includes(e.key.toLowerCase())) { e.preventDefault(); blockClip(b, e.key.toLowerCase()); return; }
  if (e.key === 'Backspace' || e.key === 'Delete') { e.preventDefault(); removeBlock(b, e.key === 'Backspace' ? -1 : 1); return; }
  if (e.key === 'Escape') { e.preventDefault(); const c = enclosing(parentBlk(b), SELECTABLE); if (c) selectBlock(c); else if (ctx.onEscape) ctx.onEscape(); return; }
  /* ⇧⏎: a new paragraph below the block (for an equation ⏎ edits it; for anything else ⏎ does the same) */
  if (e.key === 'Enter' && !mod && e.shiftKey) { e.preventDefault(); insertParaAfter(b); return; }
  if (e.key === 'Enter' && !mod) { e.preventDefault(); if (b._k === 'eq') openBlockMath(b); else if (b._k === 'tp' && ctx.onTitleInfo) ctx.onTitleInfo(); else insertParaAfter(b); return; }
  if (e.key === 'ArrowUp' || e.key === 'ArrowLeft' || e.key === 'ArrowDown' || e.key === 'ArrowRight') {
    e.preventDefault();
    const dir = e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 1;
    const n = dir < 0 ? b.previousElementSibling : b.nextElementSibling;
    if (n && n.tabIndex === -1 && (e.shiftKey || !n.querySelector('.tx'))) { selectBlock(n); return; }
    const list = editables(); let target = null;
    if (dir < 0) { for (const t of list) if (t.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) target = t; }
    else target = list.find(t => !b.contains(t) && (b.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_FOLLOWING));
    /* nothing to type in below the last block: make a paragraph there */
    if (!target && dir > 0) { insertParaAfter(b); return; }
    selectBlock(null);
    if (target) caretTo(target, dir < 0);
  }
}
let clipAt = 0;   /* when the keys last did a block copy / cut / paste: the menu's copy event right after is ignored */
async function blockClip(b, k) {
  clipAt = Date.now();
  const H = window.host;
  if (k === 'c' || k === 'x') { const tex = selectedTex(b); if (H && H.clip) H.clip(tex); lastBlockClip = tex; if (k === 'x') removeBlock(b, 1); else if (ctx.toast) ctx.toast('Copied ' + blockName(b), 1200); return; }
  const txt = H && H.clipRead ? await H.clipRead() : lastBlockClip;
  if (txt && txt.trim() && root && root.contains(b)) pasteBlocks(txt, null, b);
}
let lastBlockClip = '';
const blockName = b => b._k === 'eq' ? 'equation' : b._k === 'cont' ? (b.dataset.env || 'block') : 'block';
function removeBlock(b, dir) { before();
  const kids = b.parentElement, nx = b.nextElementSibling, pv = b.previousElementSibling;
  b.remove(); selBlk = null;
  if (kids.classList.contains('kids') && !kids.children.length) ensureText(kids);
  changed();
  const list = editables();
  const near = (dir < 0 ? pv : nx) || nx || pv;
  if (near && near.tabIndex === -1 && !near.querySelector('.tx')) { selectBlock(near); return; }
  const t = near && near.querySelector('.tx');
  caretTo(t || list[list.length - 1], dir < 0);
}
/* the nearest environment around blk (or blk itself) whose kind is in kinds */
function enclosing(blk, kinds) {
  for (let b = blk; b; b = parentBlk(b)) if (b._k === 'cont' && kinds.has(b._kind)) return b;
  return null;
}
/* a new paragraph after box, the caret in it; an empty last line typed in the box goes away */
function leaveBlock(box, blk, t) { before();
  if (blk && blk._k === 'para' && blk.parentElement === box._kids && !blk.nextElementSibling && blk.previousElementSibling && t && t.classList.contains('empty')) blk.remove();
  const nx = box.nextElementSibling;
  if (nx && nx._k === 'para' && nx.firstChild.classList.contains('empty')) { changed(); caretTo(nx.firstChild); return; }
  const p = newPara(leadFor(box.parentElement, box, 'para'), true);
  box.after(p); selectBlock(null); changed(); caretTo(p.firstChild);
}
function insertParaAfter(b) {
  const p = newPara(leadFor(b.parentElement, b, 'para'), true);
  b.after(p); selectBlock(null); caretTo(p.firstChild);
}
function lineBreak(t, blk) { before();
  const ind = blk ? ownIndent(blk) : '';
  const ch = el('span', 'raw br', '↵'); ch.dataset.tex = '\\\\\n' + ind; ch.contentEditable = 'false';
  const br = document.createElement('br'); br.dataset.skip = '1';
  insertNodes(t, [ch, br, document.createTextNode('\u200b')]);
  changed(t);
}
function insertNodes(t, nodes) {
  const s = getSelection(); if (!s.rangeCount) return;
  const r = s.getRangeAt(0); r.deleteContents();
  const f = document.createDocumentFragment(); nodes.forEach(n => f.append(n));
  const last = nodes[nodes.length - 1];
  r.insertNode(f);
  const r2 = document.createRange(); r2.setStartAfter(last); r2.collapse(true); s.removeAllRanges(); s.addRange(r2);
}
function enter(t, blk) { before();
  const it = parentBlk(blk);
  if (it && it._kind === 'item' && it._kids.firstElementChild === blk) {
    const empty = !t.textContent.replace(/\u200b/g, '').trim() && !t.querySelector('[contenteditable="false"]:not([data-skip])');
    if (empty && it._kids.children.length === 1) { outdent(it); return; }
    const list = parentBlk(it);
    const frag = cleanFrag(splitAtCaret(t));
    const lead = it._lead && it._lead.includes('\n') ? '\n' + (indentOf(it._lead) || '') : '\n' + childIndent(list._kids);
    const ni = newItem(lead, list, frag);
    it.after(ni);
    changed(t); changed(ni._kids.firstElementChild.firstChild);
    caretTo(ni._kids.firstElementChild.firstChild, false);
    return;
  }
  const frag = cleanFrag(splitAtCaret(t));
  const p = newPara(leadFor(blk.parentElement, blk, 'para'), true);
  p.firstChild.append(frag); decorate(p.firstChild);
  blk.after(p);
  changed(t); changed(p.firstChild);
  caretTo(p.firstChild, false);
}
function backspace(t, blk) { before();
  if (t.classList.contains('ttl') || t.classList.contains('bt')) return;
  if (t.classList.contains('sub')) { if (t.classList.contains('empty')) { caretTo(root._t, true); } return; }
  const it = parentBlk(blk);
  if (it && it._kind === 'item' && it._kids.firstElementChild === blk) {
    const empty = t.classList.contains('empty');
    const prev = it.previousElementSibling;
    if (empty && it._kids.children.length === 1) {
      const list = parentBlk(it);
      it.remove();
      if (!list._kids.querySelector(':scope > .item')) { const p = newPara(list._lead, true); list.replaceWith(p); changed(); caretTo(p.firstChild); return; }
      changed(); moveToPrevOf(list, prev); return;
    }
    if (prev && prev._kind === 'item' && prev._kids.children.length === 1 && it._kids.children.length === 1) { mergeText(prev._kids.firstElementChild.firstChild, t); it.remove(); changed(prev._kids.firstElementChild.firstChild); return; }
    if (parentBlk(parentBlk(it)) && parentBlk(parentBlk(it))._kind === 'item') { outdent(it); return; }
    return;
  }
  const prev = blk.previousElementSibling;
  if (prev && prev._k === 'para') { mergeText(prev.firstChild, t); blk.remove(); changed(prev.firstChild); return; }
  if (t.classList.contains('empty')) {
    const kids = blk.parentElement;
    if (prev && prev.tabIndex === -1) { blk.remove(); if (!kids.children.length) ensureText(kids); changed(); selectBlock(prev); return; }
    if (kids.children.length > 1 || prev) { const list = editables(), i = list.indexOf(t); blk.remove(); changed(); caretTo(list[i - 1] || list[i + 1], true); return; }
    return;
  }
  if (prev && prev.tabIndex === -1) selectBlock(prev);
  else moveTo(t, -1);
}
function moveToPrevOf(node, prev) { const list = editables(); const p = prev && prev.querySelector('.tx'); if (p) { const all = $$('.tx', prev).filter(x => list.includes(x)); caretTo(all[all.length - 1] || p, true); return; } let target = null; for (const x of list) if (x.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) target = x; caretTo(target || list[0], true); }
function del(t, blk) { before();
  const nx = blk && blk.nextElementSibling;
  if (blk && blk._k === 'para' && nx && nx._k === 'para') { const n = caretInfo(t); mergeText(t, nx.firstChild); nx.remove(); changed(t); return; }
  if (nx && nx.tabIndex === -1 && t.classList.contains('empty')) { blk.remove(); changed(); selectBlock(nx); }
}
function mergeText(into, from) {
  const r = document.createRange(); r.selectNodeContents(into); r.collapse(false);
  const mark = document.createTextNode('');
  into.append(mark);
  const needSpace = into.textContent.replace(/\u200b/g, '').length && !/\s$/.test(into.textContent) && from.textContent.trim();
  if (needSpace) into.append(' ');
  while (from.firstChild) into.append(from.firstChild);
  into.normalize();
  caretTo(into, true);
  const s = getSelection(); const rr = document.createRange();
  try { rr.setStartAfter(mark.isConnected ? mark : into.lastChild); } catch (e) { rr.selectNodeContents(into); rr.collapse(false); }
  rr.collapse(true); s.removeAllRanges(); s.addRange(rr);
  into._dirty = true;
}
function indent(it) { before();
  const prev = it.previousElementSibling;
  if (!prev || prev._kind !== 'item') return;
  const list = parentBlk(it);
  const keep = saveCaret();
  let sub = [...prev._kids.children].reverse().find(c => c._kind === 'list');
  if (!sub || prev._kids.lastElementChild !== sub) {
    const ind = (indentOf(prev._lead) || childIndent(list._kids)) + '  ';
    sub = blockFromTex('\\begin{' + list.dataset.list + '}\n' + ind + '\\end{' + list.dataset.list + '}', '\n' + ind);
    prev._kids.append(sub);
  }
  it._lead = '\n' + childIndent(sub._kids);
  if (!sub._kids.querySelector(':scope > .item')) it._lead = '\n' + (indentOf(sub._lead) || '') + '  ';
  sub._kids.append(it);
  changed(); restoreCaret(keep);
}
function outdent(it) { before();
  const list = parentBlk(it), host = list && parentBlk(list);
  const keep = saveCaret();
  if (host && host._kind === 'item') {
    const after = []; for (let n = it.nextElementSibling; n; n = n.nextElementSibling) after.push(n);
    if (after.length) {
      const ind = (indentOf(it._lead) || '') ;
      const sub = blockFromTex('\\begin{' + list.dataset.list + '}\n' + ind + '\\end{' + list.dataset.list + '}', '\n' + ind);
      after.forEach(n => sub._kids.append(n));
      it._kids.append(sub);
    }
    it._lead = host._lead && host._lead.includes('\n') ? '\n' + (indentOf(host._lead) || '') : host._lead;
    host.after(it);
    if (!list._kids.querySelector(':scope > .item')) list.remove();
    changed(); restoreCaret(keep);
    return;
  }
  /* a top-level item: the last one becomes a paragraph after the list */
  if (list && !it.nextElementSibling) {
    const p = newPara(leadFor(list.parentElement, list, 'para'), true);
    const t = it._kids.firstElementChild.firstChild;
    while (t.firstChild) p.firstChild.append(t.firstChild);
    const rest = [...it._kids.children].slice(1);
    it.remove();
    list.after(p);
    let at = p; for (const r of rest) { at.after(r); at = r; }
    if (!list._kids.querySelector(':scope > .item')) list.remove();
    changed(p.firstChild); caretTo(p.firstChild, false);
  }
}
/* the caret as a node and offset (not a live Range, which collapses when its block is moved) */
function saveCaret() { const s = getSelection(); if (!s.rangeCount) return null; const r = s.getRangeAt(0); return { n: r.startContainer, o: r.startOffset, t: txOf(r.startContainer) }; }
function restoreCaret(c) {
  if (!c || !c.t) return;
  c.t.focus({ preventScroll: true });
  const s = getSelection(), r = document.createRange();
  try { if (c.t.contains(c.n)) r.setStart(c.n, Math.min(c.o, c.n.nodeType === 3 ? c.n.length : c.n.childNodes.length)); else { r.selectNodeContents(c.t); r.collapse(false); } } catch (e) { r.selectNodeContents(c.t); r.collapse(false); }
  r.collapse(true); s.removeAllRanges(); s.addRange(r);
}

/* ---------- inline formatting, math and chips ---------- */
function fmt(cmd) { before();
  const s = getSelection(); if (!s.rangeCount) return;
  const r = s.getRangeAt(0), t = txOf(r.startContainer);
  if (!t || !t.isContentEditable || t.classList.contains('code')) return;
  const inside = (r.commonAncestorContainer.nodeType === 1 ? r.commonAncestorContainer : r.commonAncestorContainer.parentElement).closest('span.w-' + cmd);
  if (inside && t.contains(inside)) { const p = inside.parentNode; for (const b of $$(':scope > .badge', inside)) b.remove(); while (inside.firstChild) p.insertBefore(inside.firstChild, inside); inside.remove(); changed(t); return; }
  const w = el('span', 'w w-' + cmd); w.dataset.open = '\\' + cmd + '{';
  if (r.collapsed) { w.textContent = '\u200b'; r.insertNode(w); const r2 = document.createRange(); r2.setStart(w.firstChild, 1); r2.collapse(true); s.removeAllRanges(); s.addRange(r2); }
  else { w.append(r.extractContents()); r.insertNode(w); const r2 = document.createRange(); r2.selectNodeContents(w); s.removeAllRanges(); s.addRange(r2); }
  decorate(w.parentNode === t ? t : w.parentNode);
  changed(t);
}
/* \textcolor{color}{…} around the selected text; color null takes the colour off. Inside coloured text: recolour it. */
function fmtColor(color) {
  const s = getSelection(); if (!s.rangeCount) return false;
  const r = s.getRangeAt(0), t = txOf(r.startContainer);
  if (!t || !t.isContentEditable || t.classList.contains('code') || !t.contains(r.endContainer)) return false;
  before();
  const anc = (r.commonAncestorContainer.nodeType === 1 ? r.commonAncestorContainer : r.commonAncestorContainer.parentElement).closest('span.w-textcolor');
  const inside = anc && t.contains(anc) ? anc : null;
  if (inside && (r.collapsed || r.toString().replace(/\u200b/g, '') === inside.textContent.replace(/\u200b/g, '') || !color)) {
    if (!color) { const p = inside.parentNode; for (const b of $$(':scope > .badge', inside)) b.remove(); while (inside.firstChild) p.insertBefore(inside.firstChild, inside); inside.remove(); }
    else { inside.dataset.open = '\\textcolor{' + color + '}{'; inside.dataset.color = color; inside.style.setProperty('--wc', cssColor(color)); }
    changed(t); return true;
  }
  if (!color || r.collapsed) { changed(t); return !!color; }
  const w = el('span', 'w w-textcolor'); w.dataset.open = '\\textcolor{' + color + '}{'; w.dataset.color = color;
  w.append(r.extractContents());
  /* colour already inside the selection is replaced, not nested */
  for (const x of $$('span.w-textcolor', w)) { while (x.firstChild) x.before(x.firstChild); x.remove(); }
  r.insertNode(w);
  const r2 = document.createRange(); r2.selectNodeContents(w); s.removeAllRanges(); s.addRange(r2);
  decorate(w.parentNode === t ? t : w.parentNode);
  changed(t);
  return true;
}
function currentTx() { const s = getSelection(); const t = s.rangeCount ? txOf(s.getRangeAt(0).startContainer) : null; return t && root && root.contains(t) && t.isContentEditable && !t.classList.contains('code') ? t : null; }
function insertMath() {
  const t = currentTx(); if (!t) return false;
  const m = el('span', 'm'); m.dataset.o = '$'; m.dataset.c = '$'; m.dataset.tex = ''; m.contentEditable = 'false';
  insertNodes(t, [m, document.createTextNode('\u200b')]);
  openChip(m, true);
  return true;
}
function insertTex(tex) {
  const t = currentTx(); if (!t) return false;
  const d = el('span'); d.innerHTML = TM.parseInline(tex); decorate(d);
  insertNodes(t, [...d.childNodes]);
  changed(t);
  return true;
}
const MULTIROW = new Set(['align', 'gather', 'multline', 'flalign', 'alignat', 'eqnarray', 'split', 'aligned', 'gathered', 'cases', 'matrix', 'pmatrix', 'bmatrix', 'array']);
/* the popover for editing a piece of TeX: inline math, a TeX chip, an equation */
const pop = () => $('#pop');
let popCtx = null;
function openPop(anchor, value, o) {
  if (popCtx) { const c = popCtx; popCtx = null; c.o.done(null, true); }
  const p = pop();
  p.innerHTML = '';
  const ta = el('textarea', 'popta'); ta.value = value; ta.spellcheck = false; ta.rows = o.rows || Math.min(12, Math.max(1, value.split('\n').length));
  const prev = el('div', 'popprev');
  const hint = el('div', 'pophint', o.hint || '');
  p.append(el('div', 'poptitle', TM.esc(o.title || 'TeX')), ta);
  if (o.preview) p.append(prev);
  if (o.extra) p.append(o.extra);
  p.append(hint);
  p.hidden = false;
  const upd = () => { if (o.preview) prev.innerHTML = o.preview(ta.value); ta.rows = Math.min(14, Math.max(o.rows || 1, ta.value.split('\n').length)); place(); };
  const place = () => { const a = anchor.getBoundingClientRect(); const w = p.offsetWidth, h = p.offsetHeight; let x = Math.min(Math.max(8, a.left), innerWidth - w - 8), y = a.bottom + 8; if (y + h > innerHeight - 8) y = Math.max(8, a.top - h - 8); p.style.left = x + 'px'; p.style.top = y + 'px'; };
  ta.addEventListener('input', upd);
  ta.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); closePop(false); return; }
    if (o.onKey && o.onKey(e, ta)) { e.preventDefault(); upd(); return; }
    /* math windows: ⏎ is a new line, ⇧⏎ (or ⌘⏎) is done */
    if (o.enterNewline) {
      if (e.key === 'Enter' && (e.shiftKey || e.metaKey || e.ctrlKey)) { e.preventDefault(); closePop(true); }
      else if (e.key === 'Enter' && !e.altKey) {   /* a new line keeps the indentation of the current one */
        e.preventDefault(); const a = ta.selectionStart, ls = ta.value.lastIndexOf('\n', a - 1) + 1;
        const line = ta.value.slice(ls, a);
        /* in align, gather, multline…: a new line is a new row, so end this one with \\ */
        const env = /\\begin\s*\{([A-Za-z]+)\*?\}/.exec(ta.value.slice(0, a)), rows = env && MULTIROW.has(env[1]) && !/\\end\s*\{/.test(ta.value.slice(env.index, ls));
        const br = rows && line.trim() && !/\\\\\s*$/.test(line) && !/\\begin\s*\{/.test(line) ? ' \\\\' : '';
        ta.setRangeText(br + '\n' + /^[ \t]*/.exec(ta.value.slice(ls))[0], a, ta.selectionEnd, 'end'); upd();
      }
      else if (e.key === 'Tab' && e.shiftKey) {   /* ⇧⇥: take up to two spaces (or a tab) off the start of each selected line */
        e.preventDefault();
        const v = ta.value, a = v.lastIndexOf('\n', ta.selectionStart - 1) + 1, zi = v.indexOf('\n', Math.max(ta.selectionEnd - (ta.selectionEnd > ta.selectionStart ? 1 : 0), a)), z = zi < 0 ? v.length : zi;
        let s0 = ta.selectionStart, s1 = ta.selectionEnd, removedBefore = 0;
        const lines = v.slice(a, z).split('\n').map((l, i) => { const m = /^( {1,2}|\t)/.exec(l); const n = m ? m[0].length : 0; if (i === 0) removedBefore = Math.min(n, s0 - a); s1 -= n; return l.slice(n); });
        ta.value = v.slice(0, a) + lines.join('\n') + v.slice(z);
        s0 = Math.max(a, s0 - removedBefore); ta.setSelectionRange(s0, Math.max(s0, s1)); upd();
      }
      else if (e.key === 'Tab') { e.preventDefault(); ta.setRangeText('  ', ta.selectionStart, ta.selectionEnd, 'end'); upd(); }
      return;
    }
    if (e.key === 'Enter' && (o.multiline ? (e.metaKey || e.ctrlKey) : !e.shiftKey)) { e.preventDefault(); closePop(true); }
    if (e.key === 'Tab' && !o.multiline) { e.preventDefault(); closePop(true); }
  });
  popCtx = { anchor, ta, o, upd };
  upd();
  /* focus now, so fast typing ($$, \alpha) lands in the window and not in the slide */
  const focus = () => { ta.focus(); if (o.selectAll) ta.select(); else if (o.caret != null) ta.setSelectionRange(o.caret, o.caret); };
  focus(); setTimeout(() => { if (document.activeElement !== ta && popCtx && popCtx.ta === ta) focus(); }, 0);
}
function closePop(commit) {
  const c = popCtx; popCtx = null;
  const p = pop(); if (p) p.hidden = true;
  if (!c) return;
  c.o.done(commit ? c.ta.value : null);
}
function openChip(chip, isNew) {
  const t = txOf(chip);
  const after = v => { if (t) { t.focus({ preventScroll: true }); const s = getSelection(), r = document.createRange(); if (chip.isConnected) r.setStartAfter(chip); else r.selectNodeContents(t); r.collapse(!chip.isConnected ? false : true); s.removeAllRanges(); s.addRange(r); } };
  if (chip.classList.contains('m')) {
    const disp = chip.dataset.o === '$$' || chip.dataset.o === '\\[';
    openPop(chip, chip.dataset.tex, { title: isNew ? 'Inline math' : 'Math', preview: v => mathSVG(v, disp), hint: '⏎ new line · ⇧⏎ done · esc cancel', selectAll: false, enterNewline: true,
      done: (v, quiet) => {
        if (v == null) { if (isNew) { chip.remove(); } if (!quiet) after(); return; }
        if (!v.trim()) { chip.remove(); changed(t); after(); return; }
        chip.dataset.tex = v; chip.innerHTML = mathSVG(v, disp); changed(t); after();
      } });
    return;
  }
  const isImg = chip.classList.contains('img');
  let extra = null;
  if (isImg) { extra = el('div', 'popx'); const b = el('button', 'ghost sm', 'Choose file…'); b.onclick = async () => { const f = await window.host.pickFigure(); if (f) popCtx.ta.value = popCtx.ta.value.replace(/\{[^}]*\}\s*$/, '{' + f + '}'); }; extra.append(b); }
  openPop(chip, chip.dataset.tex, { title: isImg ? 'Figure' : 'TeX', multiline: /\n/.test(chip.dataset.tex), extra, hint: '⏎ done · esc cancel', selectAll: false,
    done: (v, quiet) => {
      if (v == null || v === chip.dataset.tex) { if (!quiet) after(); return; }
      const d = el('span'); d.innerHTML = TM.parseInline(v); decorate(d);
      const nodes = [...d.childNodes];
      chip.replaceWith(...nodes);
      changed(t);
      if (t) { t.focus({ preventScroll: true }); const s = getSelection(), r = document.createRange(); const last = nodes[nodes.length - 1]; if (last && last.isConnected) r.setStartAfter(last); else r.selectNodeContents(t); r.collapse(true); s.removeAllRanges(); s.addRange(r); }
    } });
}
/* ---------- the math / LaTeX window ($ or \ in text) ----------
   One place to decide what is inserted: the mode follows the text, and the bar switches it.
     $…$ inline math · $$…$$ or \[…\] display math · \begin{equation|align|…} a display block · \cmd… a TeX chip */
const LW_MODES = [['inline', '$ inline'], ['display', '$$ display'], ['equation', 'equation'], ['align', 'align'], ['command', '\\ command']];
function lwMode(v) {
  const s = v.trim();
  if (s === '$$' || /^\$(?!\$)[\s\S]*\$$/.test(s)) return 'inline';
  if (s.length >= 4 && /^\$\$[\s\S]*\$\$$/.test(s)) return 'display';
  if (/^\\\[[\s\S]*\\\]$/.test(s)) return 'display';
  const m = /^\\begin\s*\{([A-Za-z]+\*?)\}/.exec(s);
  if (m && TM.MATH.has(m[1])) return m[1];
  if (/^\\/.test(s)) return 'command';
  return s ? 'text' : 'empty';
}
function lwBody(v, mode) {
  const s = v.trim();
  if (mode === 'inline') return s.slice(1, -1);
  if (mode === 'display') return s.slice(2, -2);   /* $$…$$ and \[…\] */
  const m = /^\\begin\s*\{([A-Za-z]+\*?)\}([\s\S]*?)\\end\s*\{\1\}$/.exec(s);
  if (m) return m[2];
  if (mode === 'command') return s.replace(/^\\$/, '');
  return s;
}
const lwIsDisplay = mode => mode === 'display' || TM.MATH.has(mode);
function lwWrap(mode, body) {
  let b = body.replace(/^\s*\n|\n\s*$/g, '').replace(/^[ \t]+/, '');
  /* labels belong to numbered environments only */
  if (mode === 'inline' || mode === 'display') b = b.replace(/\s*\\label\s*\{[^}]*\}/g, '');
  /* equation comes with its label: \label{eq:} on its own line, named on insert if left empty */
  if (mode === 'equation') {
    const open = '\\begin{equation}\n  ', has = /\\label\s*\{/.test(b);
    return { v: open + b.replace(/\n/g, '\n  ') + (has ? '' : '\n  \\label{eq:}') + '\n\\end{equation}', caret: open.length + b.length };
  }
  if (mode === 'inline') { const i = b.replace(/\s*\n\s*/g, ' '); return { v: '$' + i + '$', caret: 1 + i.length }; }
  if (mode === 'display') return { v: '$$' + b + '$$', caret: 2 + b.length };
  if (mode === 'command') return { v: '\\', caret: 1 };
  const open = '\\begin{' + mode + '}\n  ';
  return { v: open + b.replace(/\n/g, '\n  ') + '\n\\end{' + mode + '}', caret: open.length + b.length };
}
function lwPreview(v) {
  const mode = lwMode(v);
  if (mode === 'empty' || v.trim() === '\\') return '<span class="pophint">$x^2$ inline · $$x^2$$ display · \\begin{align} … · or a command such as \\cite{…}</span>';
  if (mode === 'inline') return mathSVG(lwBody(v, mode), false);
  if (mode === 'display') return mathSVG(lwBody(v, mode), true);
  if (TM.MATH.has(mode)) return mathSVG(v.trim(), true);
  const d = el('span'); d.innerHTML = TM.parseInline(v); renderMathIn(d); return d.innerHTML;
}
function openLatexWindow(init, caret) {
  const t = currentTx(); if (!t) return false;
  const sel = getSelection(), saved = sel.getRangeAt(0).cloneRange();
  const rc = (() => { const r = saved.cloneRange(); r.collapse(true); const c = r.getClientRects()[0]; return c && c.height ? c : t.getBoundingClientRect(); })();
  const anchor = { getBoundingClientRect: () => rc };
  const bar = el('div', 'lwbar');
  for (const [m, label] of LW_MODES) { const b = el('button', 'lwm'); b.type = 'button'; b.textContent = label; b.dataset.m = m; b.addEventListener('mousedown', e => e.preventDefault()); bar.append(b); }
  const sync = v => { const mode = lwMode(v).replace(/\*$/, ''); for (const b of bar.children) b.classList.toggle('on', b.dataset.m === mode); };
  bar.addEventListener('click', e => {
    const b = e.target.closest('.lwm'); if (!b || !popCtx) return;
    const ta = popCtx.ta, cur = lwMode(ta.value);
    /* keep what was typed: \alpha → $\alpha$, $x$ → \begin{align} x \end{align} */
    const body = cur === 'empty' || ta.value.trim() === '\\' ? '' : cur === 'command' || cur === 'text' ? ta.value.trim() : lwBody(ta.value, cur);
    const w = lwWrap(b.dataset.m, body);
    ta.value = w.v; ta.focus(); ta.setSelectionRange(w.caret, w.caret); popCtx.upd();
  });
  const restore = () => { t.focus({ preventScroll: true }); const s = getSelection(); s.removeAllRanges(); s.addRange(saved); };
  openPop(anchor, init, { title: 'Math / LaTeX', extra: bar, rows: 2, caret, enterNewline: true, selectAll: false,
    preview: v => { sync(v); return lwPreview(v); },
    hint: '⏎ new line · ⇧⏎ insert · ⇥ to the label · esc cancel',
    /* a second $ straight after the first turns inline into display: $¦$ → $$¦$$ */
    onKey: (e, ta) => {
      /* Tab jumps to the label's name (and back out of it to the end of the math) */
      if (e.key === 'Tab' && !e.shiftKey) {
        const m = /\\label\s*\{([^}]*)\}/.exec(ta.value);
        if (m) {
          const a = m.index + m[0].indexOf('{') + 1, z = a + m[1].length;
          if (ta.selectionStart < a || ta.selectionStart > z) { const s0 = m[1].startsWith('eq:') ? a + 3 : a; ta.setSelectionRange(s0, z); }
          else { const bodyEnd = ta.value.lastIndexOf('\n', m.index); ta.setSelectionRange(bodyEnd, bodyEnd); }
          return true;
        }
      }
      if (e.key === '$' && ta.value === '$$' && ta.selectionStart === 1) { ta.value = '$$$$'; ta.setSelectionRange(2, 2); return true; }
      return false;
    },
    done: v => {
      restore();
      if (v == null) return;
      const mode = lwMode(v);
      if (mode === 'empty' || ['$$', '$$$$', '\\', '\\[\\]'].includes(v.trim())) return;
      if (lwIsDisplay(mode)) { insertDisplay(t, nameLabels(v.trim())); return; }
      before(); insertTex(mode === 'inline' ? '$' + lwBody(v, mode).replace(/\s*\n\s*/g, ' ') + '$' : mode === 'text' ? v : v.trim());
    } });
  return true;
}
/* the LaTeX of a selected block, without the indentation it has on the slide, ready to paste elsewhere */
function selectedTex(b) {
  const ind = indentOf(b._lead) || '';
  const tex = blockTex(b);
  return ind ? tex.split('\n').map((l, i) => i && l.startsWith(ind) ? l.slice(ind.length) : l).join('\n') : tex;
}
/* pasted text that is blocks rather than words: an environment, display math, \item lines, a \pause */
function isBlockTex(txt) {
  const s = txt.trim();
  return /^\\begin\s*\{/.test(s) || /^\\\[/.test(s) || /^\$\$/.test(s) || /^\\item\b/.test(s) || /^\\pause\s*$/.test(s) ||
    /\n\s*\\begin\s*\{[A-Za-z*]+\}/.test(s) && /\\end\s*\{[A-Za-z*]+\}\s*$/.test(s);
}
/* LaTeX blocks into the slide: at the caret in t (splitting its paragraph), or after the block after */
function pasteBlocks(txt, t, after) {
  let tex = txt.replace(/\r\n?/g, '\n').replace(/^\s*\n|\s+$/g, '');
  if (/^\\item\b/.test(tex.trim())) tex = '\\begin{itemize}\n' + tex.replace(/^/gm, '  ') + '\n\\end{itemize}';
  if (t) { insertDisplay(t, tex); return; }
  before();
  const kids = after.parentElement, ind = childIndent(kids);
  const nodes = parseNodes(tex, ind, '\n' + ind);
  if (!nodes.length) return;
  after.after(...nodes); changed();
  const last = nodes[nodes.length - 1];
  if (last.tabIndex === -1) selectBlock(last); else { selectBlock(null); const lt = $$('.tx', last).pop(); if (lt) caretTo(lt, true); }
}
/* rendered blocks from LaTeX, indented by ind, the first one led by lead */
function parseNodes(tex, ind, lead) {
  const src = tex.replace(/\n/g, '\n' + ind);
  const r = TM.parseBlocks(src, 0, src.length, 'frame');
  return r.kids.map((k, i) => { if (i === 0) k.lead = lead; const d = renderBlock(k, true); d._new = true; return d; });
}
/* \label{eq:} left without a name gets the next free eq:N of the document */
function nameLabels(tex) {
  if (!/\\label\s*\{eq:\s*\}/.test(tex)) return tex;
  const all = (ctx.allTex ? ctx.allTex() : '') + '\n' + tex;
  let n = 1;
  return tex.replace(/\\label\s*\{eq:\s*\}/g, () => { while (all.includes('{eq:' + n + '}')) n++; return '\\label{eq:' + n++ + '}'; });
}
/* display math or other blocks at the caret: the paragraph is split there and the blocks go between the halves */
function insertDisplay(t, tex) {
  const blk = blkOf(t);
  if (!blk || blk._k !== 'para' || t.classList.contains('ttl') || t.classList.contains('sub') || t.classList.contains('bt')) {
    if (ctx.toast) ctx.toast('Display math goes in the slide body; inserted inline instead.');
    before(); insertTex('$' + lwBody(tex, lwMode(tex)).replace(/\s*\n\s*/g, ' ').trim() + '$'); return;
  }
  before();
  const kids = blk.parentElement, ind = childIndent(kids);
  const frag = cleanFrag(splitAtCaret(t));
  const restText = (() => { const d = document.createElement('div'); d.append(frag.cloneNode(true)); return d.textContent.replace(/\u200b/g, '').trim() || d.querySelector('[contenteditable="false"]:not([data-skip])'); })();
  const emptyBefore = !t.textContent.replace(/\u200b/g, '').trim() && !t.querySelector('[contenteditable="false"]:not([data-skip])');
  const nodes = parseNodes(tex, ind, emptyBefore ? (blk._lead != null ? blk._lead : leadFor(kids, blk.previousElementSibling, 'block')) : '\n' + ind);
  if (!nodes.length) return;
  if (emptyBefore) blk.replaceWith(...nodes); else { blk.after(...nodes); changed(t); }
  const last = nodes[nodes.length - 1];
  let p = null;
  if (restText) { p = newPara('\n' + ind, true); p.firstChild.append(frag); decorate(p.firstChild); last.after(p); changed(p.firstChild); }
  changed();
  if (p) caretTo(p.firstChild, false); else if (last.tabIndex === -1) selectBlock(last); else { const lt = $$('.tx', last).pop(); if (lt) caretTo(lt, true); }
}
function openWrapper(w) {
  const t = txOf(w);
  openPop(w, w.dataset.open, { title: 'Command around the text', hint: 'The text inside stays as you typed it. ⏎ done · esc cancel',
    done: v => {
      if (v == null) return;
      if (!v.trim()) { for (const b of $$(':scope > .badge', w)) b.remove(); while (w.firstChild) w.before(w.firstChild); w.remove(); changed(t); return; }
      const inner = inlineTex(w);
      const d = el('span'); d.innerHTML = TM.parseInline(v + inner + '}'); decorate(d);
      w.replaceWith(...d.childNodes); changed(t);
    } });
}
function openBlockMath(b) {
  openPop(b, b._src, { title: 'Equation', multiline: true, rows: 4, enterNewline: true, preview: v => { const env = /^\\\[/.test(v) ? '\\[' : /^\$\$/.test(v) ? '$$' : 'env'; return mathSVG(eqBody(v, env).tex, true); }, hint: '⏎ new line · ⇧⏎ done · esc cancel',
    done: (v, quiet) => {
      if (v == null) { if (!quiet) selectBlock(b); return; }
      if (!v.trim()) { removeBlock(b, -1); return; }
      const nb = blockFromTex(v, b._lead);
      nb._new = false;
      b.replaceWith(nb); changed(); selectBlock(nb);
    } });
}

/* ---------- inserting blocks ---------- */
function anchorBlock() {
  if (selBlk && root && root.contains(selBlk)) return selBlk;
  const t = currentTx();
  if (t && (t.classList.contains('ttl') || t.classList.contains('sub'))) return null;
  return t ? blkOf(t) : null;
}
function insertBlock(tex, focus) { before();
  if (!root) return null;
  let at = anchorBlock();
  let kids = at ? at.parentElement : root._body;
  /* inside a list item's text: put the new block after the whole list */
  if (at && parentBlk(at) && parentBlk(at)._kind === 'item' && !/^\\begin\{(itemize|enumerate)\}/.test(tex)) { let l = parentBlk(at); while (parentBlk(l) && (parentBlk(l)._kind === 'item' || parentBlk(l)._kind === 'list')) l = parentBlk(l); at = l; kids = at.parentElement; }
  if (!at) at = kids.lastElementChild;
  const replace = at && at._k === 'para' && at.firstChild.classList.contains('empty');
  const ind = childIndent(kids);
  const indented = tex.replace(/\n/g, '\n' + ind);
  const lead = replace ? (at._lead || '\n' + ind) : leadFor(kids, at, 'block');
  const b = blockFromTex(indented, lead);
  if (replace) at.replaceWith(b); else if (at) at.after(b); else kids.append(b);
  selectBlock(null);
  changed();
  if (focus !== false) { const t = b.querySelector('.tx:not(.code)') || b.querySelector('.tx'); if (t && b._k !== 'eq') caretTo(t, true); else if (b.tabIndex === -1) selectBlock(b); }
  return b;
}

function insertTexBox() { before();
  if (!root) return;
  let at = anchorBlock(); const kids = at ? at.parentElement : root._body; if (!at) at = kids.lastElementChild;
  const replace = at && at._k === 'para' && at.firstChild.classList.contains('empty');
  const d = renderBlock({ k: 'tex', src: '' }, true); d._lead = replace ? at._lead : leadFor(kids, at, 'block'); d._new = true; d.firstChild._dirty = true;
  if (replace) at.replaceWith(d); else if (at) at.after(d); else kids.append(d);
  changed(); caretTo(d.firstChild);
}

document.addEventListener('mousedown', e => { if (popCtx && !e.target.closest('#pop')) closePop(true); }, true);
/* chips (inline math, TeX, figures) inside the text selection get the selection colour */
document.addEventListener('selectionchange', () => {
  for (const c of $$('.slide .insel')) c.classList.remove('insel');
  const s = getSelection(); if (!s.rangeCount || s.isCollapsed || !root) return;
  const r = s.getRangeAt(0); if (!root.contains(r.commonAncestorContainer)) return;
  for (const c of $$('span.m, span.raw, span.img', root)) if (r.intersectsNode(c)) c.classList.add('insel');
});
/* Edit ▸ Copy / Cut / Paste with a block selected: the event goes to the document, not to any text */
for (const type of ['copy', 'cut', 'paste']) document.addEventListener(type, e => {
  if (!selBlk || !root || !root.contains(selBlk) || document.activeElement !== selBlk) return;
  e.preventDefault(); e.stopPropagation();
  if (Date.now() - clipAt < 400) return;   /* the keys already did it */
  clipAt = Date.now();
  if (type === 'paste') { const txt = e.clipboardData.getData('text/plain'); if (txt && txt.trim()) pasteBlocks(txt, null, selBlk); return; }
  const tex = selectedTex(selBlk); e.clipboardData.setData('text/plain', tex); lastBlockClip = tex;
  if (type === 'cut') removeBlock(selBlk, 1);
}, true);

/* ---------- events ---------- */
function attach(slide) {
  root = slide; selBlk = null;
  slide.addEventListener('keydown', onKey);
  slide.addEventListener('input', e => { const t = txOf(e.target); if (t) changed(t); });
  slide.addEventListener('beforeinput', e => { if (e.inputType === 'formatBold' || e.inputType === 'formatItalic' || e.inputType === 'formatUnderline') e.preventDefault(); });
  slide.addEventListener('mousedown', e => {
    const chip = e.target.closest('span.m, span.raw:not(.nl):not(.tie):not(.br), span.img, span.lig');
    const badge = e.target.closest('.badge');
    if (badge && badge.parentElement.closest('.tx') && badge.parentElement.closest('.tx').isContentEditable) { e.preventDefault(); openWrapper(badge.parentElement); return; }
    if (chip && chip.closest('.tx') && chip.closest('.tx').isContentEditable && !chip.classList.contains('lig') && !chip.classList.contains('sym')) { e.preventDefault(); openChip(chip); return; }
    const b = e.target.closest('.blk');
    if (b && b._k === 'cont' && b.tabIndex === -1 && !e.target.closest('.tx')) { e.preventDefault(); selectBlock(b); return; }
    if (b && b.tabIndex === -1 && !e.target.closest('.tx')) { e.preventDefault(); selectBlock(b); if (e.detail === 2) { if (b._k === 'eq') openBlockMath(b); else if (b._k === 'tp' && ctx.onTitleInfo) ctx.onTitleInfo(); } return; }
    if (selBlk) selectBlock(null);
  });
  slide.addEventListener('dblclick', e => { const b = e.target.closest('.blk.eq,.blk.tp'); if (b && !popCtx) { if (b._k === 'eq') openBlockMath(b); else if (ctx.onTitleInfo) ctx.onTitleInfo(); } });
  slide.addEventListener('paste', e => {
    let txt = e.clipboardData.getData('text/plain');
    /* a selected block: paste LaTeX blocks after it */
    if (selBlk && root.contains(selBlk) && !txOf(e.target)) { e.preventDefault(); if (txt && txt.trim()) pasteBlocks(txt, null, selBlk); return; }
    const t = txOf(e.target); if (!t) return;
    e.preventDefault();
    if (!txt) return;
    if (t.classList.contains('code')) { document.execCommand('insertText', false, txt); return; }
    /* environments, display math, lists: pasted as blocks at the caret */
    if (isBlockTex(txt)) { pasteBlocks(txt, t, null); return; }
    txt = txt.replace(/\r\n?/g, '\n').replace(/\n\s*\n[\s\S]*$/, m => ' ' + m.trim().replace(/\s*\n\s*/g, ' ')).replace(/\n/g, ' ');
    if (/[\\$]/.test(txt)) insertTex(txt); else { document.execCommand('insertText', false, txt); }
    changed(t);
  });
  const copy = (e, cut) => {
    if (selBlk && root.contains(selBlk) && !txOf(e.target)) {
      e.preventDefault(); e.clipboardData.setData('text/plain', selectedTex(selBlk));
      if (cut) removeBlock(selBlk, 1);
      return;
    }
    const t = txOf(e.target); if (!t || t.classList.contains('code')) return;
    const s = getSelection(); if (!s.rangeCount || s.isCollapsed) return;
    const d = document.createElement('div'); d.append(s.getRangeAt(0).cloneContents());
    e.clipboardData.setData('text/plain', inlineTex(d).replace(/\u200b/g, ''));
    e.preventDefault();
    if (cut && t.isContentEditable) { s.getRangeAt(0).deleteContents(); changed(t); }
  };
  slide.addEventListener('copy', e => copy(e, false));
  slide.addEventListener('cut', e => copy(e, true));
  slide.addEventListener('focusin', e => { const t = txOf(e.target); if (t && selBlk) selectBlock(null); if (t && t.classList.contains('code')) t.closest('.blk').classList.add('editing'); });
  slide.addEventListener('focusout', e => { const t = txOf(e.target); if (t && t.classList.contains('code')) t.closest('.blk').classList.remove('editing'); });
}

return { ctx, renderSlide, insertTexBox, openBlockMath, openLatexWindow, fmtColor, cssColor, frameTex, attach, fmt, insertMath, insertTex, insertBlock, selectBlock, closePop, defineMacros, mathSVG, renderMathIn, decorate, editables, caretTo, figCache, mathCache,
  indent: () => { const t = currentTx(); const it = t && parentBlk(blkOf(t)); if (it && it._kind === 'item') indent(it); },
  outdent: () => { const t = currentTx(); const it = t && parentBlk(blkOf(t)); if (it && it._kind === 'item') outdent(it); },
  root: () => root, popOpen: () => !!popCtx, selected: () => selBlk };
})();
