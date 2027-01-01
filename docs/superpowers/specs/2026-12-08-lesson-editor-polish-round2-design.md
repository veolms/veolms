# Lesson editor polish, round 2 — design

Status: the owner approved every design board on 2026-12-08 ("And now all the designs look good now") and picked the plain "Ready to watch" look ("we are gonna go with the simple one v1"). The owner then approved this doc and every test edit in `TESTS.md` on 2026-12-08 ("Yes, approve both"). Test changes not listed in `TESTS.md` still need the owner's yes when they come up.

It builds on `2026-12-05-lesson-editor-polish-design.md` (round 1), on branch `feat/lesson-edit-page` (tip ec95cdaa). Round 1 failed its hand check on 2026-12-08; this round fixes what the owner found (asks A to K in screenshots 87 to 97).

**Visual source of truth:** `2026-12-08-lesson-editor-polish-round2/review.html`. Open it in a browser; it shows each before screenshot next to the after design, with plain-words notes. The raw boards are in `boards/` (they need the Claude design canvas to render; use `review.html`). Where this doc and a board disagree, the board wins for looks and this doc wins for behaviour.

**Every icon that exists in the app today stays.** A board that draws a button without its icon is not a request to drop it. "Publish changes" keeps its upload icon.

## 1. Why

The owner's words from the hand check and the design review:

- Controls on the page look different from each other. The Visibility (Published / Draft) dropdown is the one they like; "most of the drop down menus would be similar to that".
- Button labels wrap onto two lines; rows are squeezed.
- The Quiz settings panel has too much in it. The question editor has helper texts nobody reads and stars nobody needs.
- Busy sections ("those sections that need really complex things to be done") should be "more engaging and easy to manage in the eye".
- From the streaks page, borrow the glow and the orange-yellow / purple / green trio for the three question categories. "We are not going to copy that page."

## 2. Goals, by ask

### A. One look, copied from the Visibility dropdown (board `Main`)

- Every dropdown on the Edit lesson page uses the Visibility menu: dark panel, each option on its own row with a leading mark, a bold name, a quieter description line, and a tick on the chosen row.
- Status menus (like Published version) use a coloured dot as the leading mark: green solid for the live one, a ring for others. Non-status menus use a small icon instead.
- The app-wide `ThemedSelect` is **not** restyled. The Edit lesson page switches to `DescribedSelect` (see `AFFECTED-PAGES.md`).
- Inputs, checkboxes, date fields, switches and buttons use the kit on board `Main`.

### B. Video and thumbnail (board `B-video`)

- The Video card gets a sky icon tile, the title "Video" and the line "What learners watch first".
- Player preview (16:9), file name, size and length, status, "Replace video" (upload icon), and a ⋮ menu with only "Remove video…".
- **Status line: plain.** An 8px solid green dot and light text "Ready to watch". While processing: an orange ring dot and "Processing video…". No pill, no glow, no pulse.
- Thumbnail row below with a teal tile. States drawn: no thumbnail, uploading. A wrong file type (not a picture) shows a short message under the button instead of doing nothing.

### C. Quiz settings (board `C-settings`)

- The panel title gets a violet tile.
- "Required course assessment…" stays visible at the top as a switch card.
- Everything else goes into **"Additional settings"**, closed by default. Its closed row shows a one-line summary (for example "Version 2, after submission, any time, shuffle on").
- Open, it is a tidy list of 44px rows: tile, name, value, chevron. Rows: Published version, Show answers, Available from / until, Shuffle questions, Shuffle answer options (switches).
- Renamed labels: "Assigned published version" becomes **"Published version"**; "Result feedback mode" becomes **"Show answers"**.
- **Both shuffles start ON for new quizzes.** Existing quizzes keep their saved values; nothing is migrated.
- "Where it's used" is removed.
- Row labels never wrap (one line, ellipsis).

### D. No wrapping, proper padding (board `D-no-wrap`)

- `Button` labels never wrap. In a narrow panel the buttons stack instead.
- Quiz switcher and lab list rows get 12px padding. **The active number tile keeps its blue background** (owner asked for this); others stay neutral.
- "Back to editing" uses an arrow icon.

### E. Explanation (board `EFGI-question`)

- The explanation block gets an amber bulb tile and a "Remove explanation" control.
- Removing shows an "Undo" for a short while; undo brings the text back.

### F. Helper texts

- The helper texts named in screenshots 87 to 97 are removed. The board shows which.

### G. Category and points (board `EFGI-question`)

- One "Question details" block with a violet tile: the category control and Points side by side.

### H. The quiz panel on the right (board `H-panel`) — my call: both panels

The owner approved the board, which showed two candidates and offered both. Both are built:

1. **"Edit quiz" drawer in Notes** (`NoteBuilderPanel.tsx`):
   - A grip on its left edge resizes it by drag or by arrow keys when focused. Double-click resets to normal width.
   - It grows left until it reaches the "Lesson parts" list, never over it (232px from the left, or 64px when that list is icons only). The page remembers the width.
   - It can close to a slim tab on the right edge. Closing keeps the quiz and the author's place. Clicking the tab reopens it. "Done" still finishes editing as today.
2. **"Quiz settings" panel on the Quiz tab:** the same grip, from 320px to 560px. It already opens and closes.

- Reuse `SplitFramePane` / `useSplitFrameWidth` where they fit.
- Motion: slides in in 0.25 s, out a little faster. With reduced motion, it appears and disappears without sliding.

### I. Stars and categories (boards `EFGI-question`, `L-quiz-overview`)

- **No stars anywhere.** The author is no longer asked for stars; learners no longer see them (question view and results page).
- Category names become **Must know > Important > Extra practice**, in that order, with a visual rank: 3 / 2 / 1 bars.
- Category colours, with a soft glow (from the streaks page):
  - Must know: orange-yellow (text `#ffc56a`, bar `#ffa53d`).
  - Important: purple (text `#cdb6ff`, bar `#ad8bff`).
  - Extra practice: green (text `#7cf0c4`, bar `#34e0a1`).
- The glow is used only on the category control, the learner category chips, and the small accents on board `L` (summary icons, active question tile, right answer). Nothing else glows.
- **Results page:** the "Revisit the most important" filter is removed (the "Must know" chip covers that need). The review order sorts by correctness, then category only.
- **No data is deleted.** The `quiz_questions.importance` column and its saved values stay. The server still accepts and returns importance, so older saves work.
- The AI question writer stops asking for and giving importance.

### J. "Add a quiz" window (board `J-dialog`)

- Violet tile in the title. The brown warning box becomes a calm blue note: info icon, bold "This quiz is for practice", then the reason.
- "New quiz" button, then "Or pick an existing quiz" with bordered 12px-padded rows.
- Uses the shared confirm-window frame (rounded 16px, square close button).

### K. States and motion (board `K-states`)

- It is a reference sheet, not a screen: hover, focus ring, disabled, loading and error states for each control, with contrast checked.
- Motion answers the author's action only (open, close, expand). Every animation has a reduced-motion version with no movement.

### L. Quiz overview (board `L-quiz-overview`, the owner's "make busy parts engaging")

- Quiz part header with a violet tile, Preview and Publish changes buttons.
- A summary strip: Questions, Points (target icon, not a star), Must know, Required, Needs work.
- The question list shows live hints: category name and bars, a green tick when complete, an amber dot and "Needs a right answer" when not.
- The right answer in the editor has a green glow.

## 3. Non-goals

- No restyle of `ThemedSelect` outside the lesson editor, of `SettingsToggle`, or of Settings pages.
- No copy of the streaks page layout.
- No database change, no migration, no data deletion.
- No change to the server's quiz contracts.

## 4. Anti-goals

- A glow that spreads past the categories and the few accents on board `L`.
- Any existing icon disappearing.
- A shuffle default that changes an existing quiz.
- A learner losing a quiz result or review because stars went away.

## 5. Constraints

- Ocean-dark tokens from round 1. Text contrast at least 4.5:1 (checked values are on board `K`).
- Reduced motion respected everywhere.
- Shared parts that change and the other pages they reach: `AFFECTED-PAGES.md`.
- No frontend unit tests. Browser tests are journeys only.

## 6. Approaches considered

For stars (the only real fork):

1. **Hide in the web, stop the AI, keep the server as is** — picked. No data loss, flow 34 untouched, smallest change.
2. Drop the column — rejected: deletes data the owner said to keep.
3. Keep stars for authors only — rejected: the owner asked for them gone.

For the right panel (H): build both, since the board offered both and they share one grip.

## 7. Left to the builder

- Exact component split, file names, and how the summary strip reads its numbers.
- Animation curves within the timings above.
- Which helper texts exactly (F): read them off the before screenshots in `review.html`.

## 8. Tests

Full list with line numbers: `2026-12-08-lesson-editor-polish-round2/TESTS.md`. In short:

- **Changed (needs the owner's yes):**
  - `quiz-ai.convert.test.ts`: two importance tests change to "no importance".
  - Journey 17: two comments reworded, `importance:` removed from three seeded questions. The order check stays.
- **Flow 34:** no edit needed.
- **New:** a shuffle-default flow; an explanation undo journey; an "Edit quiz" panel close / reopen journey; a keyboard resize journey.
- **Removed:** none.

## 9. Settled before the plan (my calls)

A reviewer read this doc as a builder. These are its questions and my answers; the owner can overrule any of them.

1. **Shuffle default lives in the web editor.** "New quiz" in the editor sends both shuffles on. The server default (`assignment.service.ts`, today `false` when omitted) does not change, so AI-made, imported, seeded and flow-made quizzes behave as today. Adding an existing quiz is not "new": it keeps its values.
2. **Server sorting untouched.** No server code sorts by importance; the review order lives in the web (`QuizResultView.tsx`). The `importance` hits in `push-message.ts` are push-notification priority, unrelated.
3. **Categories: labels and order only.** The stored values (`core`, `important`, `optional`) and the contract stay. Category stays nullable as today: "Not set" stops being a button, and clicking the chosen category again clears it.
4. **Drawer width (H1).** Use the fixed rule from the board (stop 232px from the left, 64px when the "Lesson parts" list is icons only), stored per browser in `localStorage` like `useSplitFrameWidth`. The closed tab sits at the right edge, vertically centred; the builder checks it does not cover other right-edge controls.
5. **"Needs work" (L)** counts questions the existing publish check would reject (for example no right answer or empty text). It reuses that check, never a new rule. "Required" shows the quiz's required switch.
6. **Undo (E)** is editor state only: it lasts about 8 seconds or until the next save, whichever comes first. After a save, a removed explanation is gone like any other edit.
7. **Test edits:** the owner's yes on `TESTS.md` covers the edits listed there. Any test change not in that list is asked again when it comes up.

## 10. Corrections found while planning

- The server already defaults "shuffle answer options" to on; only "shuffle questions" defaults to off. §9.1 stands: the web turns "shuffle questions" on for new quizzes.
- The approved new test "Flow: a quiz created without shuffle values starts with both shuffles on" is written as a browser journey instead, because the default lives in the web.
- The category labels already read Must know / Important / Extra practice. The control has a "Clear" button (not "Not set"); it goes, and clicking the chosen category again clears it.
- "Required course assessment…" is a checkbox today; it becomes a switch.
