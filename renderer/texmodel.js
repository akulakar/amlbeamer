/* AMLBeamer: reading a Beamer .tex into frames and blocks, and the inline LaTeX → HTML conversion.
   Pure string functions; loaded by the page and by the node tests. Every parsed piece keeps its exact source text,
   so whatever is not edited is written back byte for byte (see DESIGN.md). */
(function (root) {
'use strict';

/* ---------- scanning ---------- */
const isWs = c => c === ' ' || c === '\t' || c === '\n' || c === '\r';
function eol(s, i) { const j = s.indexOf('\n', i); return j < 0 ? s.length : j; }
/* index of tok at or after from, outside comments */
function indexOfCode(s, tok, from, to) {
  to = to == null ? s.length : to;
  for (let i = from || 0; i < to; i++) {
    const c = s[i];
    if (c === tok[0] && s.startsWith(tok, i)) return i;
    if (c === '\\') { i++; continue; }
    if (c === '%') { i = eol(s, i); continue; }
  }
  return -1;
}
function lastIndexOfCode(s, tok, from, to) { let r = -1, i = from || 0; for (;;) { const k = indexOfCode(s, tok, i, to); if (k < 0) return r; r = k; i = k + 1; } }
/* s[i] is the opener; returns the index just after the matching closer */
function readGroup(s, i, to) {
  to = to == null ? s.length : to;
  let d = 0;
  for (let k = i; k < to; k++) {
    const c = s[k];
    if (c === '\\') { k++; continue; }
    if (c === '%') { k = eol(s, k); continue; }
    if (c === '{') d++;
    else if (c === '}') { d--; if (d === 0) return k + 1; }
  }
  return -1;
}
function readBracket(s, i, to) {
  to = to == null ? s.length : to;
  let d = 0;
  for (let k = i + 1; k < to; k++) {
    const c = s[k];
    if (c === '\\') { k++; continue; }
    if (c === '{') d++;
    else if (c === '}') d--;
    else if (c === ']' && d === 0) return k + 1;
  }
  return -1;
}
function readAngle(s, i, to) {
  to = Math.min(to == null ? s.length : to, i + 40);
  for (let k = i + 1; k < to; k++) { const c = s[k]; if (c === '>') return k + 1; if (c === '\n' || c === '{' || c === '}' || c === '<' || c === '$') return -1; }
  return -1;
}
/* skip spaces and at most one newline (how TeX looks for an optional argument) */
function skipArgWs(s, i, to) {
  to = to == null ? s.length : to;
  let nl = 0;
  while (i < to) { const c = s[i]; if (c === ' ' || c === '\t' || c === '\r') i++; else if (c === '\n' && !nl) { nl = 1; i++; } else break; }
  return i;
}
/* after \begin{env}: read arguments by spec. '<' optional overlay, '[' optional, '{' mandatory, 'T' mandatory title, 't' optional title */
function readArgs(s, i, spec, to) {
  const out = { end: i, title: null, args: [] };
  for (const a of spec) {
    const j = skipArgWs(s, out.end, to);
    const c = s[j];
    if ((a === '<') && c === '<') { const e = readAngle(s, j, to); if (e > 0) { out.args.push({ k: '<', a: j, b: e }); out.end = e; } continue; }
    if ((a === '[' || a === 't') && c === '[') { const e = readBracket(s, j, to); if (e > 0) { out.args.push({ k: '[', a: j, b: e }); if (a === 't') out.title = [j + 1, e - 1]; out.end = e; } continue; }
    if ((a === '{' || a === 'T') && c === '{') { const e = readGroup(s, j, to); if (e > 0) { out.args.push({ k: '{', a: j, b: e }); if (a === 'T') out.title = [j + 1, e - 1]; out.end = e; } continue; }
    if (a === '{' || a === 'T') break;   /* a mandatory argument is missing: stop */
  }
  return out;
}
/* \begin{env} at i → index just after the matching \end{env} */
function findEnvEnd(s, i, env, to) {
  to = to == null ? s.length : to;
  const b = '\\begin{' + env + '}', e = '\\end{' + env + '}';
  if (VERBATIM.has(env)) { const k = s.indexOf(e, i + b.length); return k < 0 || k >= to ? -1 : k + e.length; }
  let d = 0;
  for (let k = i; k < to; k++) {
    const c = s[k];
    if (c === '%') { k = eol(s, k); continue; }
    if (c !== '\\') continue;
    if (s.startsWith('\\begin{', k) && !s.startsWith(b, k)) { const v = envAt(s, k); if (v && VERBATIM.has(v)) { const z = s.indexOf('\\end{' + v + '}', k); if (z > 0) { k = z + v.length + 5; continue; } } }
    if (s.startsWith(b, k)) { d++; k += b.length - 1; continue; }
    if (s.startsWith(e, k)) { d--; if (d === 0) return k + e.length; k += e.length - 1; continue; }
    k++;
  }
  return -1;
}
const envAt = (s, i) => { const m = /^\\begin\{([^}]+)\}/.exec(s.slice(i, i + 80)); return m ? m[1] : null; };
const cmdAt = (s, i, name) => s.startsWith('\\' + name, i) && !/[A-Za-z@]/.test(s[i + name.length + 1] || '');

/* ---------- the document ---------- */
function splitDoc(text) {
  const b = indexOfCode(text, '\\begin{document}');
  if (b < 0) return null;
  const bs = b + '\\begin{document}'.length;
  const e = lastIndexOfCode(text, '\\end{document}', bs);
  const ee = e < 0 ? text.length : e;
  const pre = text.slice(0, bs), body = text.slice(bs, ee), post = text.slice(ee);
  const { chunks, tail } = splitBody(body);
  return { pre, chunks, tail, post };
}
function splitBody(body) {
  const chunks = [];
  let lead = '', from = 0;
  const region = (a, b) => {
    const t = body.slice(a, b);
    const m = /\S/.exec(t);
    if (!m) { lead += t; return; }
    const end = t.length - (/\s*$/.exec(t)[0].length);
    chunks.push({ kind: 'between', lead: lead + t.slice(0, m.index), src: t.slice(m.index, end) });
    lead = t.slice(end);
  };
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === '%') { i = eol(body, i); continue; }
    if (c !== '\\') continue;
    let end = -1;
    if (body.startsWith('\\begin{frame}', i)) end = findEnvEnd(body, i, 'frame');
    else if (cmdAt(body, i, 'frame')) {
      const a = readArgs(body, i + 6, '<[[');
      const j = skipArgWs(body, a.end);
      if (body[j] === '{') end = readGroup(body, j);
    }
    /* \maketitle (or \titlepage) outside a frame: beamer makes a title frame of it, so it is a slide */
    else if (cmdAt(body, i, 'maketitle') || cmdAt(body, i, 'titlepage')) end = i + 10;
    if (end > 0) {
      region(from, i);
      chunks.push({ kind: 'frame', lead, src: body.slice(i, end) });
      lead = ''; from = end; i = end - 1;
      continue;
    }
    i++;
  }
  region(from, body.length);
  return { chunks, tail: lead };
}
function joinDoc(d) { return d.pre + d.chunks.map(c => c.lead + c.src).join('') + d.tail + d.post; }

/* ---------- sections and the title data ---------- */
function sectionsIn(src) {
  const out = []; const re = /\\(section|subsection|subsubsection)(\*?)\s*(?:\[[^\]]*\])?\s*\{/g; let m;
  const clean = src.replace(/(^|[^\\])%.*$/gm, (x, a) => a + ' '.repeat(x.length - a.length));
  while ((m = re.exec(clean))) { const g = m.index + m[0].length - 1; const e = readGroup(src, g); if (e < 0) continue; out.push({ level: m[1], star: m[2], start: m.index, end: e, tstart: g + 1, tend: e - 1, title: src.slice(g + 1, e - 1) }); }
  return out;
}
/* \title[short]{long} and friends in the preamble: the long argument's span */
function preambleField(pre, name) {
  const clean = pre.replace(/(^|[^\\])%.*$/gm, (x, a) => a + ' '.repeat(x.length - a.length));
  const re = new RegExp('\\\\' + name + '(?![A-Za-z@])\\s*(?:\\[([^\\]]*)\\])?\\s*\\{', 'g'); let m, last = null;
  while ((m = re.exec(clean))) { const g = m.index + m[0].length - 1; const e = readGroup(pre, g); if (e > 0) last = { start: m.index, end: e, a: g + 1, b: e - 1, value: pre.slice(g + 1, e - 1), short: m[1] != null ? pre.substr(m.index + m[0].indexOf('[') + 1, m[1].length) : null }; }
  return last;
}
function look(pre) {
  const o = { aspect: [128, 96], size: 11, theme: '', color: '', serif: false, engine: 'pdflatex' };
  const dc = /\\documentclass\s*(?:\[([^\]]*)\])?\s*\{\s*beamer\s*\}/.exec(pre);
  o.beamer = !!dc;
  const opts = dc && dc[1] ? dc[1] : '';
  const ar = /aspectratio\s*=\s*(\d+)/.exec(opts);
  const AR = { 1610: [160, 100], 169: [160, 90], 149: [140, 90], 54: [125, 100], 43: [128, 96], 32: [135, 90], 141: [148.5, 105], 221: [190, 86] };
  if (ar && AR[ar[1]]) o.aspect = AR[ar[1]];
  const fs = /(?:^|,)\s*(8|9|10|11|12|14|17|20)pt\s*(?:,|$)/.exec(opts); if (fs) o.size = +fs[1];
  const clean = pre.replace(/(^|[^\\])%.*$/gm, '$1');
  let m = /\\usetheme\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/.exec(clean); if (m) o.theme = m[1].trim();
  m = /\\usecolortheme\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/.exec(clean); if (m) o.color = m[1].trim();
  o.valign = /(?:^|,)\s*t\s*(?:,|$)/.test(opts) ? 't' : /(?:^|,)\s*b\s*(?:,|$)/.test(opts) ? 'b' : 'c';
  o.mm = /\\usepackage\s*(?:\[[^\]]*\])?\s*\{[^}]*\bmetropolismodified\b/.test(clean);
  o.font = /\\usepackage\s*(?:\[[^\]]*\])?\s*\{[^}]*\blibertine\b/.test(clean) ? 'libertine' : '';
  if (/\\usefonttheme\s*(?:\[[^\]]*\])?\s*\{\s*(?:serif|professionalfonts)\s*\}/.test(clean)) o.serif = /serif/.test(clean.match(/\\usefonttheme\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/)[1]);
  m = /^\s*%\s*!\s*TEX\s+(?:TS-)?program\s*=\s*(\w+)/im.exec(pre);
  if (m && /^(xelatex|lualatex|pdflatex)$/i.test(m[1])) o.engine = m[1].toLowerCase();
  else if (/\\usepackage\s*(?:\[[^\]]*\])?\s*\{[^}]*\bfontspec\b/.test(clean) || /\\usetheme\s*\{\s*metropolis\s*\}/.test(clean) && /\\setsansfont/.test(clean)) o.engine = 'xelatex';
  return o;
}
/* the preamble with the \documentclass aspect ratio set (ar: '169', '43', … or null for beamer's default 4:3).
   Only the class option list changes; everything else is kept exactly. */
function setAspect(pre, ar) {
  const m = /\\documentclass\s*(\[([^\]]*)\])?(\s*\{\s*beamer\s*\})/.exec(pre);
  if (!m) return pre;
  let opts = m[2] != null ? m[2].split(',') : [];
  const k = opts.findIndex(x => /^\s*aspectratio\s*=/.test(x));
  if (ar) { if (k >= 0) opts[k] = opts[k].replace(/=\s*\d*/, '=' + ar); else opts.unshift('aspectratio=' + ar); }
  else if (k >= 0) opts.splice(k, 1);
  opts = opts.map((x, i) => i ? x : x.replace(/^\s+/, ''));
  const cls = '\\documentclass' + (opts.length ? '[' + opts.join(',') + ']' : '') + m[3];
  return pre.slice(0, m.index) + cls + pre.slice(m.index + m[0].length);
}

/* ---------- frames ---------- */
const MATH = new Set(['equation', 'equation*', 'align', 'align*', 'gather', 'gather*', 'multline', 'multline*', 'flalign', 'flalign*', 'alignat', 'alignat*', 'eqnarray', 'eqnarray*', 'displaymath']);
const VERBATIM = new Set(['verbatim', 'verbatim*', 'Verbatim', 'lstlisting', 'minted', 'semiverbatim', 'comment']);
const LISTS = { itemize: '<[', enumerate: '<[', description: '<[' };
const THMS = ['theorem', 'lemma', 'proposition', 'corollary', 'definition', 'definitions', 'example', 'examples', 'fact', 'proof', 'remark', 'claim', 'conjecture', 'problem', 'solution', 'exercise'];
const CONT = Object.assign({
  columns: '[', column: '[{', block: '<T<', alertblock: '<T<', exampleblock: '<T<',
  center: '', flushleft: '', flushright: '', quote: '', quotation: '', figure: '[', 'figure*': '[', minipage: '[[[{',
  onlyenv: '<', uncoverenv: '<', visibleenv: '<', invisibleenv: '<', alertenv: '<', actionenv: '<', overlayarea: '{{', structureenv: '<'
}, LISTS);
THMS.forEach(t => { CONT[t] = '<t<'; });
const SPACING = /^\\(vspace\*?|vfill|medskip|bigskip|smallskip|hfill|centering|raggedright|raggedleft|titlepage|maketitle|tableofcontents|newline|framebreak|small|footnotesize|scriptsize|tiny|large|Large|LARGE|huge|Huge|normalsize|transdissolve|transfade|setbeamercovered|setbeamertemplate|setbeamercolor|setbeamerfont|addtocounter|setcounter|label|bibliography|bibliographystyle|printbibliography|includegraphics)(?![A-Za-z@])/;

function parseFrame(src) {
  const f = { src, form: 'env', title: null, sub: null, titleKind: 'arg', insertAt: 0, blocksStart: 0, blocksEnd: src.length, overlay: '', opts: '' };
  let i;
  /* a bare \maketitle between frames: its only block is the title page */
  if (!src.startsWith('\\begin{frame}') && !cmdAt(src, 0, 'frame')) {
    f.form = 'bare';
    const r = parseBlocks(src, 0, src.length, 'frame');
    f.kids = r.kids; f.tail = r.tail;
    return f;
  }
  if (src.startsWith('\\begin{frame}')) {
    const a = readArgs(src, '\\begin{frame}'.length, '<[[');
    for (const g of a.args) { if (g.k === '<') f.overlay = src.slice(g.a + 1, g.b - 1); else f.opts += (f.opts ? ',' : '') + src.slice(g.a + 1, g.b - 1); }
    f.insertAt = a.end;
    i = a.end;
    let j = skipArgWs(src, i);
    if (src[j] === '{') { const e = readGroup(src, j); if (e > 0) { f.title = [j + 1, e - 1]; i = e; j = skipArgWs(src, i); if (src[j] === '{') { const e2 = readGroup(src, j); if (e2 > 0) { f.sub = [j + 1, e2 - 1]; i = e2; } } } }
    f.blocksEnd = src.lastIndexOf('\\end{frame}');
  } else {
    f.form = 'cmd';
    const a = readArgs(src, 6, '<[[');
    for (const g of a.args) { if (g.k === '<') f.overlay = src.slice(g.a + 1, g.b - 1); else f.opts += (f.opts ? ',' : '') + src.slice(g.a + 1, g.b - 1); }
    i = src.indexOf('{', a.end) + 1;
    f.insertAt = i;
    f.blocksEnd = src.length - 1;
  }
  if (!f.title) {
    let j = i; while (j < f.blocksEnd && isWs(src[j])) j++;
    if (cmdAt(src, j, 'frametitle')) {
      const a = readArgs(src, j + 11, '<[T');
      if (a.title) { f.title = a.title; f.titleKind = 'cmd'; i = a.end; let k = i; while (k < f.blocksEnd && isWs(src[k])) k++;
        if (cmdAt(src, k, 'framesubtitle')) { const b = readArgs(src, k + 14, '<T'); if (b.title) { f.sub = b.title; i = b.end; } } }
    }
  }
  f.blocksStart = i;
  const r = parseBlocks(src, i, f.blocksEnd, 'frame');
  f.kids = r.kids; f.tail = r.tail;
  f.raw = VERB_OPT.test(f.opts) && /\\begin\{(verbatim|lstlisting|semiverbatim|minted)/.test(src);
  return f;
}
const VERB_OPT = /(^|,)\s*fragile/;

/* blocks between a and b. ctx: 'frame' | 'item' | 'list' | 'columns' | 'box' */
function parseBlocks(s, a, b, ctx) {
  const kids = []; let p = a;
  for (;;) {
    let q = p; while (q < b && isWs(s[q])) q++;
    if (q >= b) return { kids, tail: s.slice(p, b) };
    const lead = s.slice(p, q);
    const blk = blockAt(s, q, b, ctx);
    blk.lead = lead;
    kids.push(blk);
    p = blk._end;
  }
}
function leaf(k, s, a, e, extra) { return Object.assign({ k, src: s.slice(a, e), _end: e }, extra || {}); }
function blockAt(s, q, b, ctx) {
  const c = s[q];
  if (c === '%') { let e = eol(s, q); return leaf('tex', s, q, Math.min(e, b), { comment: 1 }); }
  if (c === '\\') {
    const env = s.startsWith('\\begin{', q) ? envAt(s, q) : null;
    if (env) {
      const e = findEnvEnd(s, q, env, b);
      if (e > 0) {
        if (MATH.has(env)) return leaf('eq', s, q, e, { env });
        if (CONT[env] != null) { const r = parseCont(s, q, e, env); if (r) return r; }
        return leaf('tex', s, q, e, { env });
      }
    }
    if (s.startsWith('\\[', q)) { const e = s.indexOf('\\]', q + 2); if (e > 0 && e < b) return leaf('eq', s, q, e + 2, { env: '\\[' }); }
    if (cmdAt(s, q, 'pause')) { const a = readArgs(s, q + 6, '['); return leaf('pause', s, q, a.end); }
    const m = SPACING.exec(s.slice(q, q + 40));
    if (m && m[1] !== 'includegraphics') {
      let e = readArgs(s, q + m[0].length, m[1].startsWith('set') || m[1] === 'addtocounter' ? '<[{{{' : '<[{').end;
      const rest = s.slice(e, Math.min(eol(s, e), b));
      if (!rest.trim() || rest.trim().startsWith('%')) {
        const k = m[1] === 'titlepage' || m[1] === 'maketitle' ? 'tp' : m[1] === 'tableofcontents' ? 'toc' : 'tex';
        return leaf(k, s, q, e, { cmd: m[1] });
      }
    }
  }
  if (c === '$' && s[q + 1] === '$') { const e = s.indexOf('$$', q + 2); if (e > 0 && e < b) return leaf('eq', s, q, e + 2, { env: '$$' }); }
  return paraAt(s, q, b, ctx);
}
function lineStartsBlock(s, q, b, ctx) {
  const c = s[q];
  if (c === '\\') {
    if (s.startsWith('\\begin{', q) || s.startsWith('\\end{', q) || s.startsWith('\\[', q)) return true;
    if (cmdAt(s, q, 'pause') || cmdAt(s, q, 'item') || cmdAt(s, q, 'column')) return true;
    const m = SPACING.exec(s.slice(q, q + 40));
    if (m && m[1] !== 'includegraphics' && m[1] !== 'label') return true;
  }
  if (c === '$' && s[q + 1] === '$') return true;
  return false;
}
function paraAt(s, q, b, ctx) {
  let d = 0, math = false, k = q;
  for (; k < b; k++) {
    const c = s[k];
    if (c === '\\') {
      if (d === 0 && !math && k > q && s.startsWith('\\begin{', k)) {
        /* an environment in the middle of a line stays inside the paragraph as one piece */
        const env = envAt(s, k); const e = env && findEnvEnd(s, k, env, b); if (e > 0) { k = e - 1; continue; }
      }
      k++; continue;
    }
    if (c === '%') { const e = eol(s, k); if (e >= b) { k = b; break; } k = e; /* fall into the newline check below */ }
    if (s[k] === '{') { d++; continue; }
    if (s[k] === '}') { if (d === 0 && ctx !== 'frame') break; d--; continue; }
    if (s[k] === '$') { if (s[k + 1] === '$' && !math) { break; } math = !math; continue; }
    if (s[k] === '\n' && d <= 0 && !math) {
      let j = k + 1; while (j < b && (s[j] === ' ' || s[j] === '\t' || s[j] === '\r')) j++;
      if (j >= b || s[j] === '\n' || lineStartsBlock(s, j, b, ctx)) break;
    }
  }
  let e = Math.min(k, b);
  while (e > q && isWs(s[e - 1])) e--;
  if (s[e - 1] === '\\' && e < b && isWs(s[e])) e++;   /* keep a control space "\ " */
  if (e <= q) e = Math.min(b, q + 1);
  return leaf('para', s, q, e);
}

/* containers: the opening line(s) kept exactly, the body parsed into blocks, the closing line kept exactly */
function parseCont(s, q, e, env) {
  const open = '\\begin{' + env + '}', close = '\\end{' + env + '}';
  const a = readArgs(s, q + open.length, CONT[env]);
  const fs = e - close.length;
  const node = { k: 'cont', env, src: s.slice(q, e), _end: e, foot: close };
  if (a.title) { node.headPre = s.slice(q, a.title[0]); node.title = s.slice(a.title[0], a.title[1]); node.headPost = s.slice(a.title[1], a.end); }
  else { node.headPre = s.slice(q, a.end); node.title = null; node.headPost = ''; }
  for (const g of a.args) { if (g.k === '<') node.ov = s.slice(g.a + 1, g.b - 1); if (g.k === '{' && (env === 'column' || env === 'minipage')) node.width = s.slice(g.a + 1, g.b - 1); if (g.k === '[' && LISTS[env]) node.opt = s.slice(g.a + 1, g.b - 1); }
  let r;
  if (LISTS[env]) r = parseItems(s, a.end, fs);
  else if (env === 'columns') r = parseColumns(s, a.end, fs);
  else r = parseBlocks(s, a.end, fs, 'box');
  if (!r) return null;
  node.kids = r.kids; node.tail = r.tail;
  return node;
}
/* positions of \item or \column at the top level of [a, b) */
function topLevel(s, a, b, name) {
  const out = []; let d = 0, ed = 0;
  for (let k = a; k < b; k++) {
    const c = s[k];
    if (c === '%') { k = eol(s, k); continue; }
    if (c === '{') { d++; continue; }
    if (c === '}') { d--; continue; }
    if (c !== '\\') continue;
    if (s.startsWith('\\begin{', k)) { const env = envAt(s, k); if (env && VERBATIM.has(env)) { const e = findEnvEnd(s, k, env, b); if (e > 0) { k = e - 1; continue; } } ed++; const z = s.indexOf('}', k); k = z < 0 ? b : z; continue; }
    if (s.startsWith('\\end{', k)) { ed--; const z = s.indexOf('}', k); k = z < 0 ? b : z; continue; }
    if (d === 0 && ed === 0 && cmdAt(s, k, name)) out.push(k);
    k++;
  }
  return out;
}
function onlyWsOrComments(t) { return !t.replace(/(^|[^\\])%[^\n]*/g, '$1').trim(); }
function parseItems(s, a, b) {
  const at = topLevel(s, a, b, 'item');
  if (!at.length) return onlyWsOrComments(s.slice(a, b)) ? { kids: [], tail: s.slice(a, b) } : null;
  if (!onlyWsOrComments(s.slice(a, at[0]))) return null;
  const kids = []; let lead = s.slice(a, at[0]);
  for (let n = 0; n < at.length; n++) {
    const q = at[n], end0 = n + 1 < at.length ? at[n + 1] : b;
    let e = end0; while (e > q && isWs(s[e - 1])) e--;
    const h = readArgs(s, q + 5, '<[');
    const item = { k: 'cont', env: 'item', lead, src: s.slice(q, e), headPre: s.slice(q, h.end), title: null, headPost: '', foot: '', _end: e };
    for (const g of h.args) { if (g.k === '<') item.ov = s.slice(g.a + 1, g.b - 1); else item.label = s.slice(g.a + 1, g.b - 1); }
    const r = parseBlocks(s, h.end, e, 'item');
    item.kids = r.kids; item.tail = r.tail;
    kids.push(item);
    lead = s.slice(e, end0);
  }
  return { kids, tail: lead };
}
function parseColumns(s, a, b) {
  const kids = []; let p = a;
  for (;;) {
    let q = p; while (q < b && (isWs(s[q]) || s[q] === '%')) { if (s[q] === '%') q = eol(s, q); else q++; }
    if (q >= b) return { kids, tail: s.slice(p, b) };
    const lead = s.slice(p, q);
    if (s.startsWith('\\begin{column}', q)) {
      const e = findEnvEnd(s, q, 'column', b); if (e < 0) return null;
      const c = parseCont(s, q, e, 'column'); if (!c) return null; c.lead = lead; kids.push(c); p = e; continue;
    }
    if (cmdAt(s, q, 'column')) {
      const h = readArgs(s, q + 7, '[{');
      const nx = topLevel(s, h.end, b, 'column');
      const end0 = nx.length ? nx[0] : b;
      let e = end0; while (e > q && isWs(s[e - 1])) e--;
      const node = { k: 'cont', env: 'column', form: 'cmd', lead, src: s.slice(q, e), headPre: s.slice(q, h.end), title: null, headPost: '', foot: '', _end: e };
      for (const g of h.args) if (g.k === '{') node.width = s.slice(g.a + 1, g.b - 1);
      const r = parseBlocks(s, h.end, e, 'box'); node.kids = r.kids; node.tail = r.tail;
      kids.push(node); p = e; continue;
    }
    return null;
  }
}

/* "0.5\textwidth" → 0.5 */
function widthFrac(w) {
  if (!w) return null;
  const m = /^\s*([\d.]*)\s*\\(textwidth|linewidth|columnwidth|hsize|paperwidth)\s*$/.exec(w);
  if (m) return m[1] === '' ? 1 : parseFloat(m[1]);
  const u = /^\s*([\d.]+)\s*(cm|mm|in|pt|em)\s*$/.exec(w);
  if (u) { const mm = { cm: 10, mm: 1, in: 25.4, pt: 0.3515, em: 3.9 }[u[2]] * parseFloat(u[1]); return mm / 108; }
  return null;
}

/* ---------- inline LaTeX → HTML ---------- */
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const chip = (cls, tex, inner, extra) => `<span class="${cls}" data-tex="${esc(tex)}"${extra || ''} contenteditable="false">${inner}</span>`;
/* commands whose last argument is text you type: the arguments before it, by spec */
const WRAP = {
  textbf: '', textit: '', emph: '', textsl: '', textsc: '', textsf: '', textrm: '', texttt: '', textup: '', textmd: '', textnormal: '',
  underline: '', uline: '', alert: '<', structure: '<', textcolor: '<[{', colorbox: '[{', footnote: '<[', only: '<', uncover: '<', visible: '<',
  invisible: '<', onslide: '<', alt: '<{', temporal: '<{{', href: '{', hyperlink: '{', mbox: '', textsuperscript: '', textsubscript: '', fbox: '', hl: '', textbfit: ''
};
const SYM = { ldots: '…', dots: '…', textellipsis: '…', S: '§', P: '¶', copyright: '©', textcopyright: '©', textregistered: '®', texttrademark: '™', dag: '†', ddag: '‡',
  pounds: '£', euro: '€', textbullet: '•', textbackslash: '\\', textasciitilde: '~', textbar: '|', textless: '<', textgreater: '>', textdegree: '°', LaTeX: 'LaTeX', TeX: 'TeX', LaTeXe: 'LaTeX2ε',
  today: 'today', quad: ' ', qquad: '  ', textendash: '–', textemdash: '—', checkmark: '✓', ss: 'ß', ae: 'æ', oe: 'œ', o: 'ø', aa: 'å', AE: 'Æ', OE: 'Œ', O: 'Ø', AA: 'Å', l: 'ł', L: 'Ł', i: 'ı' };
const ACCENT = { "'": '́', '`': '̀', '^': '̂', '"': '̈', '~': '̃', '=': '̄', '.': '̇', 'c': '̧', 'v': '̌', 'u': '̆', 'H': '̋' };
function cmdName(s, i) { const m = /^[A-Za-z@]+\*?/.exec(s.slice(i, i + 40)); return m ? m[0] : null; }
function parseInline(s) {
  let o = '', i = 0; const n = s.length;
  while (i < n) {
    const c = s[i];
    if (c === '%') { const j = eol(s, i); const k = j < n ? j + 1 : j; o += chip('raw cmt', s.slice(i, k), '%'); i = k; continue; }
    if (c === '$') {
      if (s[i + 1] === '$') { const j = s.indexOf('$$', i + 2); const e = j < 0 ? n : j; o += mathSpan('$$', s.slice(i + 2, e), '$$'); i = e + 2; continue; }
      let j = i + 1; while (j < n && !(s[j] === '$' && s[j - 1] !== '\\')) j++;
      o += mathSpan('$', s.slice(i + 1, j), '$'); i = j + 1; continue;
    }
    if (c === '\\') {
      const nx = s[i + 1];
      if (nx === '(' || nx === '[') { const cl = nx === '(' ? '\\)' : '\\]'; const j = s.indexOf(cl, i + 2); const e = j < 0 ? n : j; o += mathSpan('\\' + nx, s.slice(i + 2, e), cl); i = e + 2; continue; }
      if (nx === '\\') { let k = i + 2; if (s[k] === '*') k++; const j = skipArgWs(s, k); if (s[j] === '[') { const e = readBracket(s, j); if (e > 0) k = e; } o += chip('raw br', s.slice(i, k), '↵') + '<br data-skip="1">'; i = k; continue; }
      if (nx && '%&_#${}'.includes(nx)) { o += esc(nx); i += 2; continue; }
      if (nx && ' ,;:!/@-\n'.includes(nx)) { o += chip('raw sp', '\\' + nx, nx === '-' || nx === '/' || nx === '@' ? '' : ' '); i += 2; continue; }
      if (nx && ACCENT[nx] && !/[A-Za-z]/.test(nx) || (nx && 'cvuH'.includes(nx) && /[{ ]/.test(s[i + 2] || ''))) {
        let k = i + 2, ch = '';
        if (s[k] === '{') { const e = readGroup(s, k); if (e > 0) { ch = s.slice(k + 1, e - 1); k = e; } } else if (s[k] === ' ' && /[A-Za-z]/.test(s[k + 1] || '')) { ch = s[k + 1]; k += 2; } else if (/[A-Za-z]/.test(s[k] || '')) { ch = s[k]; k++; }
        if (ch && ch.length <= 2 && !ch.includes('\\')) { o += chip('raw sym', s.slice(i, k), esc((ch + ACCENT[nx]).normalize('NFC'))); i = k; continue; }
      }
      const name = cmdName(s, i + 1);
      if (!name) { o += chip('raw', s.slice(i, i + 2), esc(s.slice(i, i + 2))); i += 2; continue; }
      const base = name.replace('*', ''); let j = i + 1 + name.length;
      if (SYM[base] != null && !name.endsWith('*')) { let k = j; if (s[k] === '{' && s[k + 1] === '}') k += 2; o += chip('raw sym', s.slice(i, k), esc(SYM[base])); i = k; continue; }
      if (WRAP[base] != null) {
        const a = readArgs(s, j, WRAP[base]);
        const k = skipArgWs(s, a.end);
        if (s[k] === '{') {
          const e = readGroup(s, k);
          if (e > 0) {
            let attrs = '', ov = '';
            for (const g of a.args) { if (g.k === '<') ov = s.slice(g.a + 1, g.b - 1); else if (g.k === '{' && (base === 'textcolor' || base === 'colorbox')) attrs += ` data-color="${esc(s.slice(g.a + 1, g.b - 1))}"`; }
            if (ov) attrs += ` data-ov="${esc(ov)}"`;
            o += `<span class="w w-${base}" data-open="${esc(s.slice(i, k + 1))}"${attrs}>${parseInline(s.slice(k + 1, e - 1))}</span>`;
            i = e; continue;
          }
        }
      }
      if (base === 'begin') { const env = envAt(s, i); const e = env ? findEnvEnd(s, i, env) : -1; if (e > 0) { o += chip('raw env', s.slice(i, e), esc(s.slice(i, e))); i = e; continue; } }
      if (base === 'includegraphics') {
        const a = readArgs(s, j, '<[{');
        const g = a.args.find(x => x.k === '{');
        if (g) { const opt = a.args.find(x => x.k === '['); o += chip('img', s.slice(i, a.end), '', ` data-file="${esc(s.slice(g.a + 1, g.b - 1).trim())}" data-opts="${esc(opt ? s.slice(opt.a + 1, opt.b - 1) : '')}"`); i = a.end; continue; }
      }
      /* anything else: the command with the arguments that follow it directly */
      let k = j;
      for (;;) { const ch = s[k]; let e = -1; if (ch === '[') e = readBracket(s, k); else if (ch === '{') e = readGroup(s, k); else if (ch === '<') e = readAngle(s, k); if (e < 0) break; k = e; }
      o += chip('raw', s.slice(i, k), esc(s.slice(i, k))); i = k; continue;
    }
    if (c === '{') {
      const e = readGroup(s, i);
      if (e < 0) { o += chip('raw', '{', '{'); i++; continue; }
      if (e === i + 2) { o += chip('raw', '{}', ''); i = e; continue; }
      o += `<span class="w w-grp" data-open="{">${parseInline(s.slice(i + 1, e - 1))}</span>`; i = e; continue;
    }
    if (c === '}' || c === '&' || c === '#' || c === '^' || c === '_') { o += chip('raw', c, esc(c)); i++; continue; }
    if (c === '~') { o += chip('raw tie', '~', ' '); i++; continue; }
    if (c === '-' && s[i + 1] === '-') { const t = s[i + 2] === '-' ? '---' : '--'; o += chip('lig', t, t === '---' ? '—' : '–'); i += t.length; continue; }
    if (c === '`' && s[i + 1] === '`') { o += chip('lig', '``', '“'); i += 2; continue; }
    if (c === "'" && s[i + 1] === "'") { o += chip('lig', "''", '”'); i += 2; continue; }
    if (c === '\n' || ((c === ' ' || c === '\t') && /^[ \t]*\r?\n/.test(s.slice(i, i + 80)))) {
      let k = i; while (k < n && (s[k] === ' ' || s[k] === '\t' || s[k] === '\r')) k++;
      if (s[k] === '\n') { k++; while (k < n && (s[k] === ' ' || s[k] === '\t' || s[k] === '\r')) k++; }
      o += chip('nl', s.slice(i, k), ' '); i = k; continue;
    }
    o += esc(c); i++;
  }
  return o;
}
function mathSpan(o, tex, c) { return `<span class="m" data-o="${esc(o)}" data-c="${esc(c)}" data-tex="${esc(tex)}" contenteditable="false"></span>`; }

/* text you typed → LaTeX */
const TEXESC = { '\\': '\\textbackslash{}', '{': '\\{', '}': '\\}', '$': '\\$', '&': '\\&', '#': '\\#', '%': '\\%', '_': '\\_', '^': '\\^{}', '~': '\\textasciitilde{}', ' ': '~', '​': '', '\r': '', '\n': ' ' };
function escText(t) { let o = ''; for (const ch of t) o += TEXESC[ch] != null ? TEXESC[ch] : ch; return o; }

const api = { indexOfCode, readGroup, readBracket, readArgs, findEnvEnd, splitDoc, splitBody, joinDoc, parseFrame, parseBlocks, parseInline, escText, esc,
  sectionsIn, preambleField, look, setAspect, widthFrac, MATH, LISTS, THMS, CONT, WRAP };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.TM = api;
})(typeof window !== 'undefined' ? window : globalThis);
