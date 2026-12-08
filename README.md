# AMLBeamer

A Keynote-style editor for LaTeX Beamer presentations. It edits plain `.tex` files: each frame is a slide you type
into, with math typeset (MathJax), and the real slide — every overlay step — is typeset with your local TeX
(MacTeX in `/Library/TeX/texbin`) about a second after you stop typing. Read `DESIGN.md` before changing anything.

## Run and build

    npm install --save-dev electron@38.8.6
    npx electron .                 # run from source (optionally: npx electron . path/to/talk.tex)
    ./build.sh                     # build, sign (ad hoc) and install ~/Applications/AMLBeamer.app

## Using it

- **Left**: slide sorter. Click to edit, drag to reorder, right-click for duplicate / delete / move / section.
  With the sorter focused (click a thumbnail, or Esc from text outside any block): ⌘C / ⌘X copy or cut the slide's
  LaTeX, ⌘V pastes slides after the current one (also from another deck or a text editor), ↑↓ move, ⏎ back into the
  slide. Insert ▸ Title Slide adds a `\titlepage` frame; a bare `\maketitle` between frames is shown as a slide.
  Sections appear as headings; double-click one to rename it. Other LaTeX between frames shows as a grey row.
- **Middle**: the current slide. Type in titles, text, list items and block titles. Click math, TeX chips or
  figures to edit their LaTeX; click the small grey tag on `\only<2>{…}`-style text to edit the command.
  Equations, pauses and the title page select with a click; ⌫ deletes them, double-click edits.
- **Right**: *Slide* (this frame typeset, all overlay steps), *PDF* (whole presentation, ⌘R; click a page to jump to
  its slide); zoom both with − Fit + in their bar, pinch / ⌘-scroll, or ⌥⌘= ⌥⌘− ⌥⌘0, *LaTeX* (this slide, the preamble or the whole file — edit and Apply with ⇧⏎), *Log*.
- **Present** (⌥⌘P): full screen; arrows/space/click to move, B to black out, a number + ⏎ to jump, Esc to leave.

Keys: ⏎ new paragraph or item · ⇧⏎ `\\` · Tab / ⇧Tab indent / outdent an item · ⌘B ⌘I ⇧⌘A bold / emphasis / alert ·
⌘- bulleted list · ⌘1 numbered list · ⇧⌘N new slide · ⌘D duplicate · ⌘Z undo · ⌃⌘1–4 side tabs · ⌘= / ⇧⌘- zoom.
The colour circle in the toolbar colours the selected text (`\textcolor`, with the theme's colours first; ⌀ removes it).
In math windows ⇥ / ⇧⇥ indent / outdent the line.

**Math and LaTeX**: typing `$` or `\` in text opens one window that decides what goes in, from what you type or the
bar's buttons: `$…$` inline math, `$$…$$` (type `$` twice) display math, `\begin{equation}` / `\begin{align}` a display
block (the paragraph is split at the caret), any other `\command` a TeX chip. Choosing *equation* adds
`\label{eq:}`: ⇥ jumps to its name; left empty it becomes the next free `eq:N`. In every math window ⏎ is a new line
(in align, gather, … it also ends the row with `\\`) and ⇧⏎ inserts; Esc cancels. ⌘M / ⇧⌘M open it from the menu.

**Leaving and copying blocks (keyboard)**: in a theorem, block, … ⇧⏎ leaves it and starts a paragraph below (so does
⏎ on an empty last line). ⇧← / ⇧→ (or ⇧↑ / ⇧↓) at the edge of text selects the equation or block next to it, or the
environment around it; Esc inside a block or a click on its title bar does too. A selected block: ⌘C / ⌘X / ⌫ copy,
cut or delete it as LaTeX, ⌘V pastes after it, ⇧⏎ (or ↓ after the last block) starts a paragraph below it. Pasting an environment, `\[…\]`, `$$…$$` or `\item` lines inserts them as
blocks (splitting the paragraph at the caret, or after a selected block).

**Blocks**: ⌥⌘T theorem · ⌥⌘D definition · ⌥⌘E example · ⌥⌘L lemma · ⌥⌘C corollary · ⌥⌘F proof ·
⌥⌘B block · ⌥⌘A alert block · ⌥⌘X example block.

**New presentations** use metropolis with `metropolismodified.sty` (bundled in `tex/`, copied next to the .tex on save
when missing), Libertine, 10pt, 4:3 and top-aligned frames (`\documentclass[10pt,t]{beamer}`). Slide ▸ Slide Size
switches 4:3 / 16:9 / 16:10.

## Layout

- `main.js`: windows, menus, files, `latexmk` (whole deck) and single-pass engine runs (current frame), log parsing
- `preload.js`: the bridge the page uses (`window.host`)
- `renderer/texmodel.js`: .tex → frames → blocks, inline LaTeX → HTML (pure; also used by the tests)
- `renderer/editor.js`: the slide canvas: rendering, writing LaTeX back, editing
- `renderer/app.js`: sorter, side pane, commands, undo, theme look (measured from beamer's PDFs)
- `tex/`: style files new presentations use (`metropolismodified.sty`); on TeX's search path for every typeset
- `renderer/vendor/`: MathJax 3, pdf.js, CodeMirror 5; `renderer/fonts/`: Latin Modern (GUST Font License)
- `tests/`: `node tests/roundtrip.js` (every test deck saves byte-identical); `tests/edit.py`, `tests/shots.py`
  (Playwright, with `tests/server.py` standing in for main.js); `tests/electron_smoke.py` (the real app)

## Known limits (v0.1)

- The canvas look is approximated per theme (28 standard themes measured); custom templates show in the PDF only.
- Tables, TikZ and other unknown environments are TeX boxes, not visual editors.
- Overlays are shown as tags (`⟨2-⟩`, pause lines); the Slide pane shows the real steps.
- Undo is per step for the whole document; Apple Silicon build only (change `--arch` in build.sh for Intel).
