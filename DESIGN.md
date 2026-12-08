# AMLBeamer design

AMLBeamer is a slide editor for LaTeX Beamer. The `.tex` file is the presentation; the editor shows each frame as a
slide you type into, with the math typeset, and keeps a real PDF of the current frame up to date beside it.

## Principles

1. **The .tex is the document.** AMLBeamer writes what the writer typed and nothing else.
2. **Untouched text is written back byte for byte.** A frame you did not edit is saved exactly as it was read. Inside an
   edited frame, every paragraph, list item, title and box you did not edit keeps its exact text, spacing and comments.
   Only what you edited, added or moved is written fresh.
3. **Whatever the editor does not understand is kept as TeX.** Unknown environments and commands are shown as grey TeX
   boxes or chips that you can edit as text; they are never dropped or rewritten.
4. **The editor look is an approximation; the PDF is the truth.** The canvas mimics the theme's frame title, blocks,
   lists, columns and math. The real slide (every overlay step) is typeset in the background a moment after you stop
   typing, using only the preamble and the current frame, so it comes back in about a second.

## The document model

    preamble  \begin{document}  [lead chunk] [lead chunk] ...  tail  \end{document} ...

The body is cut into **chunks**: frames (`\begin{frame}…\end{frame}` or `\frame{…}`) and the material between them
(`\section`, `\subsection`, comments, `\AtBeginSection`, anything else). Each chunk carries the whitespace before it
(`lead`), so moving a frame in the sorter moves its text exactly.

A frame's source is parsed into a tree only for display and editing:

- **header**: `\begin{frame}<overlay>[options]{title}{subtitle}`, or `\frametitle{}` / `\framesubtitle{}` at the top of
  the body. The title and subtitle are editable spans; the rest of the header is kept exactly.
- **blocks**, each with its own leading whitespace:
  - *paragraph*: inline text (see below);
  - *container*: an environment whose body is again blocks: `itemize`, `enumerate`, `description` (children are
    *items*), `columns` / `column` (also the `\column{}` form), `block`, `alertblock`, `exampleblock`, theorem-like
    environments, `center`, `figure`, `minipage`, `onlyenv` and friends. The opening and closing lines are kept exactly;
    a block title is an editable span;
  - *item*: `\item<…>[…]` followed by blocks (its text, then nested lists or equations);
  - *display math*: `equation`, `align`, `gather`, `multline`, `\[ \]`, `$$ $$`, edited in a math window;
  - *pause*: a `\pause` on its own line;
  - *TeX box*: any other environment or line (tables, `tikzpicture`, `verbatim`, `\vspace`, …), edited as plain text.
- **inline content**: text, `$…$` math, wrappers whose last argument is editable text (`\textbf`, `\emph`, `\alert`,
  `\textcolor{c}`, `\only<…>`, `\uncover<…>`, `\href{url}`, `\footnote`, …), images (`\includegraphics`), and TeX chips for
  anything else. A newline inside a paragraph is kept with its exact surrounding spaces.

Writing a block: unedited → its original text; edited → its parts with the edited spans regenerated; new → a canonical
form indented like its neighbours.

## Editing

| Keys | Does |
|---|---|
| Return | new paragraph; in a list, a new item |
| ⇧Return | line break `\\` |
| Tab / ⇧Tab | in a list, indent / outdent the item |
| ⌫ at the start of an empty item | removes the item |
| `$` or `\` (or ⌘M) | the math / LaTeX window: `$…$` inline, `$$…$$` display, `\begin{equation\|align…}` display block, `\cmd` chip |
| ⏎ / ⇧⏎ in a math window | new line (a new `\\` row in align-like environments) / insert |
| ⇧Return in a theorem, block, … | leave it: a new paragraph below (also Return on its empty last line) |
| Esc in a block, or click its title | select the whole environment: ⌘C ⌘X ⌫ copy, cut, delete; ⌘V pastes LaTeX blocks |
| ⌥⌘T ⌥⌘D ⌥⌘E ⌥⌘L ⌥⌘C ⌥⌘F | theorem, definition, example, lemma, corollary, proof |
| ⌥⌘B ⌥⌘A ⌥⌘X | block, alert block, example block |
| ⌘B ⌘I ⇧⌘A | bold, italic, `\alert` |
| ⌥⌘N | new slide after the current one |
| ⌘R | typeset the whole deck |

## Rules for changing AMLBeamer

1. The round-trip tests (`node tests/roundtrip.js`) must pass: every test deck opens and saves byte-identical, and
   editing one span changes only that span.
2. Never trade correctness for speed.
