'use strict';
/* AMLBeamer: the app shell. Windows, menus, files, and typesetting with the local TeX installation. */
const { app, BrowserWindow, Menu, dialog, ipcMain, protocol, shell, nativeTheme, clipboard } = require('electron');
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const crypto = require('crypto');
const { spawn } = require('child_process');

app.setName('AMLBeamer');
/* Same workaround as AMLTeX: Chromium 140 can crash the page while updating the accessibility tree after
   contenteditable edits when another program asks for that tree. */
app.commandLine.appendSwitch('disable-platform-accessibility-integration');
app.commandLine.appendSwitch('disable-renderer-accessibility');
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

const RENDERER = path.join(__dirname, 'renderer');
const BUNDLED_TEX = path.join(__dirname, 'tex');   /* style files the default template uses (metropolismodified.sty) */
const W = new Map();               /* webContents id → { win, path, dirty, forceClose, launch, lastPdf, full, frame } */
const PRESENT = new Map();         /* presenter webContents id → { pdf, page } */
const stateOf = wc => W.get(wc.id);
const winOf = e => BrowserWindow.fromWebContents(e.sender);
let quitting = false;

/* ---------- TeX ---------- */
function texDirs() {
  const dirs = [];
  try {
    for (const y of fs.readdirSync('/usr/local/texlive').filter(d => /^\d{4}$/.test(d)).sort().reverse()) {
      const bin = path.join('/usr/local/texlive', y, 'bin');
      try { for (const a of fs.readdirSync(bin)) dirs.push(path.join(bin, a)); } catch (e) { /* none */ }
    }
  } catch (e) { /* no texlive dir */ }
  dirs.push('/Library/TeX/texbin', '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin');
  return dirs;
}
const TEX_PATH = [...new Set([...texDirs(), ...(process.env.PATH || '').split(':').filter(Boolean)])].join(':');
function which(cmd) {
  for (const d of TEX_PATH.split(':')) { const f = path.join(d, cmd); try { fs.accessSync(f, fs.constants.X_OK); return f; } catch (e) { /* next */ } }
  return null;
}
function texInfo() {
  const out = { latexmk: which('latexmk'), pdflatex: which('pdflatex'), xelatex: which('xelatex'), lualatex: which('lualatex'), version: '' };
  if (out.pdflatex) { try { const m = fs.realpathSync(out.pdflatex).match(/texlive\/(\d{4})\//); out.version = m ? 'TeX Live ' + m[1] : 'TeX'; } catch (e) { out.version = 'TeX'; } }
  return out;
}
function run(cmd, args, opts, slot) {
  return new Promise(resolve => {
    let out = '', child;
    try { child = spawn(cmd, args, opts); } catch (err) { resolve({ code: -1, out: String(err) }); return; }
    if (slot) slot.child = child;
    const timer = setTimeout(() => { out += '\n[AMLBeamer] Stopped after 180 seconds.\n'; child.kill('SIGKILL'); }, 180000);
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { out += d; });
    child.on('error', err => { out += '\n' + err.message; });
    child.on('close', (code, sig) => { clearTimeout(timer); if (slot && slot.child === child) slot.child = null; resolve({ code, out, killed: !!sig }); });
  });
}
function parseLog(log, job) {
  const errors = [], warnings = [], lines = log.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const L = lines[i];
    let m = L.match(/^(.*?\.(?:tex|sty|cls|bbl|ltx|nav|snm|toc)):(\d+): (.*)$/);
    if (m) {
      let ctx = '';
      for (let k = i + 1; k < Math.min(lines.length, i + 12); k++) { const lm = lines[k].match(/^l\.\d+ (.*)$/); if (lm) { ctx = lm[1].trim(); break; } }
      errors.push({ file: path.basename(m[1]), main: path.basename(m[1]) === job + '.tex', line: +m[2], msg: m[3], ctx });
      continue;
    }
    if (L.startsWith('! ')) {
      let line = null;
      for (let k = i + 1; k < Math.min(lines.length, i + 15); k++) { const lm = lines[k].match(/^l\.(\d+)/); if (lm) { line = +lm[1]; break; } }
      errors.push({ file: job + '.tex', main: true, line, msg: L.slice(2), ctx: '' });
      continue;
    }
    m = L.match(/^(?:LaTeX|Package \S+|Class \S+) Warning: (.*)$/);
    if (m) {
      let msg = m[1], k = i + 1;
      while (k < lines.length && lines[k].trim() && !/^(\(|LaTeX|Package|Class)/.test(lines[k]) && k < i + 4) { msg += ' ' + lines[k].trim(); k++; }
      const lm = msg.match(/on input line (\d+)/);
      warnings.push({ msg: msg.replace(/\s+/g, ' '), line: lm ? +lm[1] : null });
    }
  }
  const seen = new Set();
  return { errors: errors.filter(e => { const k = e.file + e.line + e.msg; if (seen.has(k)) return false; seen.add(k); return true; }), warnings };
}
function texEnv(cwd, build) {
  return Object.assign({}, process.env, { PATH: TEX_PATH, TEXINPUTS: cwd + ':' + build + ':' + BUNDLED_TEX + ':', BIBINPUTS: cwd + ':', BSTINPUTS: cwd + ':',
    max_print_line: '10000', error_line: '254', half_error_line: '238' });
}
function buildDir(st, sub) {
  const key = crypto.createHash('sha1').update((st && st.path) || 'untitled-' + (st ? st.win.id : 0)).digest('hex').slice(0, 12);
  return path.join(app.getPath('temp'), 'amlbeamer-build', key, sub);
}
const jobOf = name => (name || 'slides').replace(/\.tex$/i, '').replace(/[^A-Za-z0-9_.-]+/g, '-') || 'slides';
async function typeset(st, slot, o, sub, useLatexmk) {
  if (slot.child) { try { slot.child.kill('SIGKILL'); } catch (e) { /* gone */ } }
  const my = (slot.seq = (slot.seq || 0) + 1);
  const info = texInfo();
  const engine = ['pdflatex', 'xelatex', 'lualatex'].includes(o.engine) ? o.engine : 'pdflatex';
  if (!info[engine]) return { ok: false, pdf: null, log: '', errors: [{ msg: engine + ' was not found. Is MacTeX installed in /Library/TeX/texbin?', line: null, main: false }], warnings: [] };
  const build = buildDir(st, sub);
  await fsp.mkdir(build, { recursive: true });
  const job = sub === 'frame' ? 'frame' : jobOf(o.name);
  const texFile = path.join(build, job + '.tex'), pdfFile = path.join(build, job + '.pdf');
  await fsp.writeFile(texFile, o.text, 'utf8');
  const cwd = st && st.path ? path.dirname(st.path) : build;
  const env = texEnv(cwd, build);
  const started = Date.now();
  let res;
  if (useLatexmk && info.latexmk) {
    const flag = { pdflatex: '-pdf', xelatex: '-pdfxe', lualatex: '-pdflua' }[engine];
    res = await run(info.latexmk, [flag, '-interaction=nonstopmode', '-file-line-error', '-synctex=1', '-outdir=' + build, texFile], { cwd, env }, slot);
  } else {
    const args = ['-interaction=nonstopmode', '-file-line-error', '-output-directory=' + build, texFile];
    res = await run(info[engine], args, { cwd, env }, slot);
    if (useLatexmk && !res.killed) { const r2 = await run(info[engine], args, { cwd, env }, slot); res = { code: r2.code, out: res.out + r2.out, killed: r2.killed }; }
  }
  if (my !== slot.seq || res.killed) return { superseded: true };
  let log = ''; try { log = await fsp.readFile(path.join(build, job + '.log'), 'utf8'); } catch (e) { /* none */ }
  let pdf = null;
  try { const s = await fsp.stat(pdfFile); if (res.code === 0 || s.mtimeMs >= started - 1000) pdf = await fsp.readFile(pdfFile); } catch (e) { /* none */ }
  if (pdf && sub === 'full' && st) st.lastPdf = { file: pdfFile, job };
  const parsed = parseLog(log, job);
  return { ok: res.code === 0 && !!pdf, code: res.code, engine, pdf: pdf ? new Uint8Array(pdf) : null, log, output: res.out.slice(-20000),
    errors: parsed.errors, warnings: parsed.warnings, seconds: (Date.now() - started) / 1000 };
}
ipcMain.handle('tex:info', () => texInfo());
ipcMain.handle('tex:compile', (e, o) => { const st = stateOf(e.sender); return typeset(st, st.full, o, 'full', true); });
ipcMain.handle('tex:frame', (e, o) => { const st = stateOf(e.sender); return typeset(st, st.frame, o, 'frame', false); });
ipcMain.handle('tex:export-pdf', async e => {
  const st = stateOf(e.sender);
  if (!st || !st.lastPdf) return null;
  const r = await dialog.showSaveDialog(winOf(e), { defaultPath: path.join(st.path ? path.dirname(st.path) : app.getPath('documents'), st.lastPdf.job + '.pdf'), filters: [{ name: 'PDF', extensions: ['pdf'] }] });
  if (r.canceled || !r.filePath) return null;
  await fsp.copyFile(st.lastPdf.file, r.filePath);
  return r.filePath;
});

/* ---------- presenting ---------- */
ipcMain.on('present:open', (e, pdf, page) => {
  const parent = winOf(e);
  const w = new BrowserWindow({ backgroundColor: '#000', show: false, fullscreen: true, autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true } });
  PRESENT.set(w.webContents.id, { pdf, page: page || 1, parent });
  w.once('ready-to-show', () => w.show());
  w.on('closed', () => { if (parent && !parent.isDestroyed()) parent.focus(); });
  w.loadURL('app://amlbeamer/present.html');
});
ipcMain.handle('present:get', e => { const p = PRESENT.get(e.sender.id); return p ? { pdf: p.pdf, page: p.page } : null; });
ipcMain.on('present:close', e => { const w = winOf(e); PRESENT.delete(e.sender.id); if (w) w.close(); });

/* ---------- files ---------- */
let recentList = null;
const recentFile = () => path.join(app.getPath('userData'), 'recent.json');
function recentLoad() { if (recentList) return recentList; try { recentList = JSON.parse(fs.readFileSync(recentFile(), 'utf8')); if (!Array.isArray(recentList)) recentList = []; } catch (e) { recentList = []; } return recentList; }
function addRecent(file) {
  const l = recentLoad().filter(f => f !== file); l.unshift(file); recentList = l.slice(0, 15);
  try { fs.mkdirSync(path.dirname(recentFile()), { recursive: true }); fs.writeFileSync(recentFile(), JSON.stringify(recentList)); } catch (e) { /* best effort */ }
  if (process.platform === 'darwin') app.addRecentDocument(file);
  buildMenu();
}
async function readDoc(file) { const text = await fsp.readFile(file, 'utf8'); addRecent(file); return { path: file, name: path.basename(file), text }; }
async function writeAtomic(file, text) {
  const tmp = path.join(path.dirname(file), '.' + path.basename(file) + '.amlbeamer-tmp');
  await fsp.writeFile(tmp, text, 'utf8');
  await fsp.rename(tmp, file);
  return file;
}
ipcMain.handle('doc:open-dialog', async e => {
  const r = await dialog.showOpenDialog(winOf(e), { properties: ['openFile'], filters: [{ name: 'LaTeX', extensions: ['tex', 'ltx', 'latex'] }] });
  if (r.canceled || !r.filePaths[0]) return null;
  return readDoc(r.filePaths[0]);
});
ipcMain.handle('doc:read', (e, file) => readDoc(file));
/* a deck that uses a bundled style (\usepackage{metropolismodified}) gets a copy of it next to the .tex when there is none,
   so the file also typesets outside AMLBeamer. Returns the names copied. */
async function copyBundledStyles(file, text) {
  const pre = String(text || '').split('\\begin{document}')[0].replace(/(^|[^\\])%.*$/gm, '$1');
  const out = [];
  let names = []; try { names = (await fsp.readdir(BUNDLED_TEX)).filter(f => f.endsWith('.sty')); } catch (e) { return out; }
  for (const f of names) {
    const pkg = f.slice(0, -4);
    if (!new RegExp('\\\\usepackage\\s*(?:\\[[^\\]]*\\])?\\s*\\{[^}]*\\b' + pkg + '\\b').test(pre)) continue;
    const dest = path.join(path.dirname(file), f);
    if (fs.existsSync(dest)) continue;
    try { await fsp.copyFile(path.join(BUNDLED_TEX, f), dest); out.push(f); } catch (e) { /* read-only folder: the app still typesets */ }
  }
  return out;
}
ipcMain.handle('doc:save', async (e, file, text) => { await writeAtomic(file, text); return { path: file, copied: await copyBundledStyles(file, text) }; });
ipcMain.handle('doc:save-as', async (e, text, suggested) => {
  const st = stateOf(e.sender);
  const r = await dialog.showSaveDialog(winOf(e), { defaultPath: path.join(st && st.path ? path.dirname(st.path) : app.getPath('documents'), suggested || 'slides.tex'), filters: [{ name: 'LaTeX', extensions: ['tex'] }] });
  if (r.canceled || !r.filePath) return null;
  await writeAtomic(r.filePath, text);
  addRecent(r.filePath);
  return { path: r.filePath, name: path.basename(r.filePath), copied: await copyBundledStyles(r.filePath, text) };
});
ipcMain.on('doc:set-state', (e, s) => {
  const st = stateOf(e.sender); if (!st) return;
  st.dirty = !!s.dirty; if (s.path !== undefined) st.path = s.path;
  const w = st.win;
  w.setTitle((s.name || 'Untitled') + (s.dirty ? ' — Edited' : ''));
  if (process.platform === 'darwin') { w.setDocumentEdited(!!s.dirty); if (st.path) w.setRepresentedFilename(st.path); }
});
ipcMain.handle('doc:ask-save', async (e, name) => {
  const r = await dialog.showMessageBox(winOf(e), { type: 'warning', buttons: ['Save', "Don't Save", 'Cancel'], defaultId: 0, cancelId: 2,
    message: 'Do you want to save the changes to “' + (name || 'Untitled') + '”?', detail: 'Your changes will be lost if you don’t save them.' });
  return ['save', 'discard', 'cancel'][r.response];
});
ipcMain.on('app:close-now', e => { const st = stateOf(e.sender); if (st) { st.forceClose = true; st.win.close(); } });
ipcMain.handle('app:launch', e => { const st = stateOf(e.sender); if (!st) return null; const l = st.launch; st.launch = null; return l; });
ipcMain.handle('app:recent', () => recentLoad().filter(f => { try { return fs.statSync(f).isFile(); } catch (e) { return false; } }));
ipcMain.on('app:reveal', (e, p) => { if (p) shell.showItemInFolder(p); });
ipcMain.on('app:native', (e, what) => { const wc = e.sender; if (typeof wc[what] === 'function') wc[what](); });
ipcMain.on('clip:write', (e, t) => clipboard.writeText(String(t || '')));
ipcMain.handle('clip:read', () => clipboard.readText());

/* figures: the file as bytes, found the way TeX finds it (the document's folder, \graphicspath, the usual extensions) */
ipcMain.handle('fig:read', async (e, rel, prefixes) => {
  const st = stateOf(e.sender);
  const base = st && st.path ? path.dirname(st.path) : null;
  if (!rel) return null;
  const dirs = [''].concat(prefixes || []);
  const exts = path.extname(rel) ? [''] : ['.pdf', '.png', '.jpg', '.jpeg', '.PDF', '.PNG', '.JPG'];
  for (const d of dirs) for (const x of exts) {
    const p = path.isAbsolute(rel) ? rel + x : base ? path.resolve(base, d, rel + x) : null;
    if (!p) continue;
    try {
      const s = await fsp.stat(p); if (!s.isFile()) continue;
      const ext = path.extname(p).toLowerCase();
      const mime = { '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.svg': 'image/svg+xml' }[ext];
      if (!mime) return { missing: true, why: 'Format not shown in the editor (' + ext + '); see the PDF preview.' };
      return { mime, data: new Uint8Array(await fsp.readFile(p)), mtime: s.mtimeMs, path: p };
    } catch (x) { /* next */ }
  }
  return { missing: true, why: base ? 'Not found next to the document.' : 'Save the presentation first, so figures can be found next to it.' };
});
ipcMain.handle('fig:pick', async e => {
  const st = stateOf(e.sender);
  const r = await dialog.showOpenDialog(winOf(e), { properties: ['openFile'], defaultPath: st && st.path ? path.dirname(st.path) : undefined,
    filters: [{ name: 'Images', extensions: ['pdf', 'png', 'jpg', 'jpeg', 'eps'] }] });
  if (r.canceled || !r.filePaths[0]) return null;
  const f = r.filePaths[0];
  if (st && st.path) { const rel = path.relative(path.dirname(st.path), f); if (!rel.startsWith('..') && !path.isAbsolute(rel)) return rel.split(path.sep).join('/'); }
  return f;
});

/* ---------- windows ---------- */
function createWindow(launch) {
  const others = [...W.values()].map(x => x.win).filter(w => !w.isDestroyed());
  const last = BrowserWindow.getFocusedWindow() || others[others.length - 1];
  const win = new BrowserWindow({
    width: 1500, height: 940, minWidth: 900, minHeight: 560, titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 14, y: 15 },
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1b1d22' : '#e6e8ec', show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: true }
  });
  if (last) { const [x, y] = last.getPosition(); win.setPosition(x + 26, y + 26); }
  const st = { win, path: (launch && launch.path) || null, dirty: false, forceClose: false, launch: launch || null, lastPdf: null, full: {}, frame: {} };
  const id = win.webContents.id;
  W.set(id, st);
  win.once('ready-to-show', () => win.show());
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('app://')) { e.preventDefault(); if (/^https?:/.test(url)) shell.openExternal(url); } });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('context-menu', (e, p) => {
    const t = [];
    if (p.misspelledWord) {
      for (const s of (p.dictionarySuggestions || []).slice(0, 6)) t.push({ label: s, click: () => win.webContents.replaceMisspelling(s) });
      t.push({ label: 'Learn Spelling', click: () => win.webContents.session.addWordToSpellCheckerDictionary(p.misspelledWord) }, { type: 'separator' });
    }
    if (p.isEditable || p.selectionText) t.push({ role: 'cut', enabled: !!p.selectionText && p.isEditable }, { role: 'copy', enabled: !!p.selectionText }, { role: 'paste', enabled: p.isEditable });
    if (t.length) Menu.buildFromTemplate(t).popup({ window: win });
  });
  win.on('close', e => { if (st.forceClose || !st.dirty || quitting === 'force') return; e.preventDefault(); win.webContents.send('menu', 'close-request'); });
  win.on('closed', () => { for (const s of [st.full, st.frame]) if (s.child) { try { s.child.kill('SIGKILL'); } catch (err) { /* gone */ } } W.delete(id); });
  win.webContents.on('render-process-gone', (e, d) => {
    if (d.reason === 'clean-exit' || win.isDestroyed() || quitting) return;
    st.dirty = false; st.launch = st.path ? { path: st.path } : null;
    win.loadURL('app://amlbeamer/index.html?c=' + Date.now());
    dialog.showMessageBox(win, { type: 'warning', message: 'The editor crashed and has been reopened.', detail: 'Changes since the last save are lost.' }).catch(() => {});
  });
  win.loadURL('app://amlbeamer/index.html');
  return st;
}
function activeWin() { const f = BrowserWindow.getFocusedWindow(); const wins = [...W.values()].map(x => x.win).filter(w => !w.isDestroyed()); if (f && wins.includes(f)) return f; return wins[wins.length - 1] || null; }
function send(cmd, arg) { const w = activeWin(); if (w) { w.webContents.send('menu', cmd, arg); return; } const st = createWindow(cmd === 'new' ? null : { cmd, arg }); }
function openPath(file) {
  for (const st of W.values()) if (st.path && path.resolve(st.path) === path.resolve(file)) { st.win.focus(); return; }
  /* reuse an empty untitled window */
  const w = activeWin(); const st = w && W.get(w.webContents.id);
  if (st && !st.path && !st.dirty) { w.webContents.send('menu', 'open-path', file); return; }
  createWindow({ path: file });
}

/* ---------- menu ---------- */
const item = (label, cmd, accelerator, arg) => ({ label, accelerator, click: () => send(cmd, arg) });
function buildMenu() {
  const recent = recentLoad().slice(0, 12).map(f => ({ label: path.basename(f) + '  —  ' + path.dirname(f).replace(app.getPath('home'), '~'), click: () => openPath(f) }));
  const t = [
    { label: 'AMLBeamer', submenu: [{ role: 'about' }, { type: 'separator' }, { role: 'services' }, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' }] },
    { label: 'File', submenu: [
      { label: 'New Presentation', accelerator: 'CmdOrCtrl+N', click: () => createWindow(null) },
      { label: 'Open…', accelerator: 'CmdOrCtrl+O', click: async () => { const r = await dialog.showOpenDialog({ properties: ['openFile'], filters: [{ name: 'LaTeX', extensions: ['tex', 'ltx', 'latex'] }] }); if (!r.canceled && r.filePaths[0]) openPath(r.filePaths[0]); } },
      { label: 'Open Recent', submenu: recent.length ? recent : [{ label: 'No recent files', enabled: false }] },
      { type: 'separator' },
      { label: 'Close', accelerator: 'CmdOrCtrl+W', click: () => { const w = BrowserWindow.getFocusedWindow(); if (w) w.close(); } },
      item('Save', 'save', 'CmdOrCtrl+S'), item('Save As…', 'save-as', 'Shift+CmdOrCtrl+S'),
      { type: 'separator' },
      item('Export PDF…', 'export', 'Shift+CmdOrCtrl+E'), item('Show in Finder', 'reveal')
    ] },
    { label: 'Edit', submenu: [
      item('Undo', 'undo', 'CmdOrCtrl+Z'), item('Redo', 'redo', 'Shift+CmdOrCtrl+Z'), { type: 'separator' },
      { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { label: 'Paste and Match Style', role: 'pasteAndMatchStyle' }, { role: 'selectAll' }
    ] },
    { label: 'Insert', submenu: [
      item('New Slide', 'new-slide', 'Shift+CmdOrCtrl+N'), item('Title Slide', 'title-slide'), item('Duplicate Slide', 'dup-slide', 'CmdOrCtrl+D'), item('Section…', 'new-section'), { type: 'separator' },
      item('Bulleted List', 'ins-itemize', 'CmdOrCtrl+-'), item('Numbered List', 'ins-enumerate', 'CmdOrCtrl+1'),
      item('Math…  ($ or \\ in text)', 'ins-math', 'CmdOrCtrl+M'), item('Display Math…', 'ins-eq', 'Shift+CmdOrCtrl+M'), { type: 'separator' },
      item('Theorem', 'ins-env', 'Alt+CmdOrCtrl+T', 'theorem'), item('Definition', 'ins-env', 'Alt+CmdOrCtrl+D', 'definition'),
      item('Example', 'ins-env', 'Alt+CmdOrCtrl+E', 'example'), item('Lemma', 'ins-env', 'Alt+CmdOrCtrl+L', 'lemma'),
      item('Corollary', 'ins-env', 'Alt+CmdOrCtrl+C', 'corollary'), item('Proof', 'ins-env', 'Alt+CmdOrCtrl+F', 'proof'),
      item('Block', 'ins-block', 'Alt+CmdOrCtrl+B'), item('Alert Block', 'ins-alertblock', 'Alt+CmdOrCtrl+A'), item('Example Block', 'ins-exampleblock', 'Alt+CmdOrCtrl+X'),
      { type: 'separator' },
      item('Columns', 'ins-columns'), item('Figure…', 'ins-figure', 'Shift+CmdOrCtrl+G'),
      item('Pause', 'ins-pause', 'Shift+CmdOrCtrl+P'), item('TeX Code', 'ins-tex', 'Shift+CmdOrCtrl+T')
    ] },
    { label: 'Format', submenu: [item('Bold', 'fmt-textbf', 'CmdOrCtrl+B'), item('Italic', 'fmt-emph', 'CmdOrCtrl+I'), item('Alert', 'fmt-alert', 'Shift+CmdOrCtrl+A'), item('Typewriter', 'fmt-texttt'),
      { type: 'separator' }, item('Indent Item', 'indent', 'CmdOrCtrl+]'), item('Outdent Item', 'outdent', 'CmdOrCtrl+[') , { type: 'separator' }, item('Title Page Details…', 'title-info')] },
    { label: 'Slide', submenu: [
      item('Previous Slide', 'prev-slide', 'Alt+CmdOrCtrl+Up'), item('Next Slide', 'next-slide', 'Alt+CmdOrCtrl+Down'), { type: 'separator' },
      item('Typeset Presentation', 'typeset', 'CmdOrCtrl+R'), item('Present', 'present', 'Alt+CmdOrCtrl+P'), { type: 'separator' },
      { label: 'Slide Size', submenu: [item('4:3', 'aspect', null, ''), item('16:9', 'aspect', null, '169'), item('16:10', 'aspect', null, '1610')] }, { type: 'separator' },
      item('Move Slide Up', 'move-up', 'Shift+Alt+CmdOrCtrl+Up'), item('Move Slide Down', 'move-down', 'Shift+Alt+CmdOrCtrl+Down'), item('Delete Slide', 'del-slide')
    ] },
    { label: 'View', submenu: [
      item('Show Slide Preview', 'tab', 'Ctrl+CmdOrCtrl+1', 'slide'), item('Show Presentation PDF', 'tab', 'Ctrl+CmdOrCtrl+2', 'deck'), item('Show LaTeX', 'tab', 'Ctrl+CmdOrCtrl+3', 'latex'), item('Show Log', 'tab', 'Ctrl+CmdOrCtrl+4', 'log'),
      item('Hide or Show Side Pane', 'toggle-side', 'CmdOrCtrl+\\'), { type: 'separator' },
      item('Zoom PDF In', 'pdf-zoom', 'Alt+CmdOrCtrl+=', 1), item('Zoom PDF Out', 'pdf-zoom', 'Alt+CmdOrCtrl+-', -1), item('Fit PDF to Pane', 'pdf-zoom', 'Alt+CmdOrCtrl+0', 0), { type: 'separator' },
      item('Zoom In', 'zoom', 'CmdOrCtrl+=', 1), item('Zoom Out', 'zoom', 'Shift+CmdOrCtrl+-', -1), item('Fit Slide', 'zoom', 'CmdOrCtrl+0', 0),
      { type: 'separator' }, { role: 'togglefullscreen' }, { role: 'toggleDevTools' }
    ] },
    { role: 'windowMenu' }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(t));
}

/* ---------- app ---------- */
let pendingOpen = [];
app.on('open-file', (e, file) => { e.preventDefault(); if (app.isReady()) openPath(file); else pendingOpen.push(file); });
app.whenReady().then(() => {
  protocol.handle('app', async req => {
    const u = new URL(req.url);
    let p = decodeURIComponent(u.pathname); if (p === '/' || p === '') p = '/index.html';
    const f = path.normalize(path.join(RENDERER, p));
    if (!f.startsWith(RENDERER + path.sep)) return new Response('Not found', { status: 404 });
    const MIME = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff': 'font/woff', '.woff2': 'font/woff2', '.otf': 'font/otf', '.png': 'image/png' };
    try { return new Response(await fsp.readFile(f), { headers: { 'content-type': MIME[path.extname(f).toLowerCase()] || 'application/octet-stream' } }); }
    catch (e) { return new Response('Not found', { status: 404 }); }
  });
  buildMenu();
  const argFile = process.argv.slice(1).find(a => /\.(tex|ltx|latex)$/i.test(a) && fs.existsSync(a));
  if (argFile) pendingOpen.push(path.resolve(argFile));
  if (pendingOpen.length) { pendingOpen.forEach(f => createWindow({ path: f })); pendingOpen = []; } else createWindow(null);
  app.on('activate', () => { if (!W.size) createWindow(null); });
});
app.on('before-quit', () => { quitting = true; });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
