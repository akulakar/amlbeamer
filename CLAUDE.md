# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

AMLBeamer is an Electron app (macOS, Apple Silicon) that edits LaTeX Beamer `.tex` files as slides and typesets them
with the local TeX install (MacTeX, `/Library/TeX/texbin`). Read `DESIGN.md` before changing anything: it defines the
document model and the rules below.

## Commands

    npm install --save-dev electron@38.8.6   # needs Node ≤ 24 (see Build gotcha)
    npx electron .                           # run from source; optionally: npx electron . path/to/talk.tex
    ./build.sh                               # package, ad-hoc sign, install ~/Applications/AMLBeamer.app
    node tests/roundtrip.js                  # the required test (npm test); add --tree to dump the parse tree

Browser tests (Playwright, Python) run the renderer in Chromium without Electron: `tests/server.py [port]` (default
8765) serves `renderer/` and stands in for main.js (read/save/figures/compile via `pdflatex`); `tests/mockhost.js`
replaces `window.host`. Start the server, then run `python3 tests/edit.py` (prints a .tex diff per scripted edit — check
only the edited text changes) or `python3 tests/shot.py deck.tex out.png [slideIndex]`. Decks are loaded with
`index.html?deck=<name>` from `tests/decks/`. Run the server with
`TEXINPUTS=".:$PWD/tex:"` so the bundled style is found. The page CSP forbids string `wait_for_function`; poll with
`evaluate` instead. To load any deck in a test: `page.evaluate("t => load(t, null, 'name.tex')", text)`. `tests/electron_smoke.py` boots the real app via `xvfb-run` + CDP (Linux).

There is no linter or bundler; renderer files are plain scripts loaded in order by `renderer/index.html`.

## Hard rules (from DESIGN.md)

1. `node tests/roundtrip.js` must pass: every deck in `tests/decks/` splits and joins back byte-identical, and editing
   one span changes only that span. Add a deck there when adding parser support for new syntax.
2. Untouched text is written back byte for byte. Every parsed piece keeps its exact source (`src`, `lead`, header/foot
   slices); only edited/new parts are regenerated. Never normalize whitespace or comments of unedited content.
3. Anything not understood is kept as TeX (grey TeX box / chip), never dropped or rewritten.
4. Never trade correctness for speed.

## Architecture

- **main.js** (Electron main): windows (one per document, state in map `W` keyed by webContents id), menus, file I/O
  (atomic writes, recent files), figure loading, and typesetting. Two typeset slots per window: `tex:compile` runs
  `latexmk` on the whole deck (⌘R); `tex:frame` runs a single engine pass on preamble + current frame (the live
  Slide preview). Builds go to `$TMPDIR/amlbeamer-build/<sha1(path)>/{full,frame}` with `TEXINPUTS` set to the
  document's folder; a newer request SIGKILLs the running one and stale results return `{superseded: true}`.
  `parseLog` turns the TeX log into errors/warnings. The renderer is served from the custom `app://amlbeamer/` scheme.
- **preload.js**: the only bridge — exposes `window.host` (IPC wrappers). Renderer is sandboxed, no Node. Any new
  main-process capability needs a handler in main.js, an entry here, and a matching stub in `tests/mockhost.js`
  (plus `tests/server.py` if it hits the "host").
- **renderer/texmodel.js** (`TM`): pure string functions, UMD-style (works in the page and under `require` in node
  tests). `splitDoc` → preamble / chunks (frames and between-frame material, each with its `lead` whitespace) / tail;
  `joinDoc` is its inverse. A bare `\maketitle`/`\titlepage` between frames is split out as a frame chunk
  (beamer makes it a title frame); `parseFrame` gives it `form: 'bare'`, and `ED.frameTex` keeps it verbatim until
  content is added, then wraps it in `\begin{frame}…\end{frame}`. `parseFrame` → header (title/subtitle spans) + block tree (paragraph, container, item,
  display math, pause, TeX box). Also inline LaTeX → HTML.
- **renderer/editor.js**: the contenteditable slide canvas — renders blocks, handles editing keys, writes edited blocks
  back to LaTeX (unedited → original text, edited → regenerated spans, new → canonical form indented like neighbours).
- **renderer/app.js**: global state `S` (doc, path, current frame, dirty…), slide sorter, side panes (Slide / PDF /
  LaTeX via CodeMirror / Log), commands, undo, and `THEMES` (per-theme look measured from beamer PDFs).
- **Keyboard**: Chromium eats some ⌘ keys before menu accelerators fire, so app.js also handles ⌘B/⌘I/⌘-/⌘1/⇧⌘A in
  a document keydown capture; `cmd()` drops the same command repeated within 350 ms. Block and slide copy/paste go
  through `host.clip`/`host.clipRead` (IPC `clip:read`) as well as the DOM clipboard events, each with a time-stamp
  dedupe. Selected blocks (⇧←/→, Esc) take ⌘C/X/V in `blockKey`; the sorter (focused by a thumbnail click or Esc
  outside any block) takes ⌘C/X/V for whole frames (`copySlide`/`pasteSlides`), ⏎ returns to the slide.
- **renderer/present.html/js**: presenter window showing the full PDF.
- **renderer/vendor/**: MathJax 3, pdf.js, CodeMirror 5 — vendored, don't edit.
- **tex/**: style files the default template uses (`metropolismodified.sty`, the user's own theme). `main.js` puts this
  folder on `TEXINPUTS` and `copyBundledStyles` copies a used .sty next to the .tex on save. The canvas mimics it when
  `TM.look` reports `mm` (`[data-mm="1"]` rules in style.css). Keep `build.sh` without `--asar` so TeX can read it.
- **Math window** (`openLatexWindow` in editor.js): `$` / `\` in text open it; `lwMode` classifies the text (inline,
  display, a `TM.MATH` env, command) and `insertDisplay` splits the paragraph for display blocks. Math popups use
  `openPop`'s `enterNewline` option: ⏎ new line, ⇧⏎ commit.

## Build gotcha

Electron's postinstall and `@electron/packager` unzip with `extract-zip`, which silently aborts (exit 0) on Node 26,
leaving `node_modules/electron/dist` with only a license file and producing no packaged app. `build.sh` prefers a
Homebrew `node@22`/`node@24` and refuses Node > 24. If `npx electron .` fails, check for `node_modules/electron/path.txt`.
