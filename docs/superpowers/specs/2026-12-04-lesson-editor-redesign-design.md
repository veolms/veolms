# Lesson editor redesign — design

Status: owner approved the mock-ups "as is" on 2026-12-04, with the recommended choices. This doc writes up what they approved. It builds on `2026-12-04-lesson-edit-page-design.md` (the Edit lesson page, already built on `feat/lesson-edit-page`, not pushed).

**Visual source of truth:** the mock-ups in `2026-12-04-lesson-editor-redesign/`. Open `index.html` in a browser; the plain notes are in `README.md` and the design tokens and wireframes in `PLAN.md`. Where this doc and a mock-up disagree, the mock-up wins on looks and this doc wins on behaviour.

## 1. Why

The owner hand-checked the Edit lesson page and found the staff screens cluttered and unpolished, unlike the polished learner watch page and labs builder. Their complaints:

- the parts have no identity;
- the hierarchy is unclear;
- the buttons look old-fashioned;
- the tinted chips look "AI-generated";
- the quiz builder is confusing;
- code in the notes editor has no colours;
- panels can't be closed;
- the curriculum card's tabs row is clutter.

They also want quicker ways in: from the learner side, and with "Edit lesson" first among the card's buttons.

## 2. Goals

- **A. Ways in (staff only).**
  - The learner-side lesson card's ⋮ menu gets "Edit lesson" as its first row. It opens the Edit lesson page on Content.
  - The lesson header's "Edit" button on the watch page, which shows over the note viewer, becomes "Edit notes" while notes are open. It opens the Edit lesson page on Notes with the editor ready (`?part=notes`), not the curriculum page.
  - Otherwise the button stays "Edit" and opens the Edit lesson page on Content.
  - Both open in the same tab, like today's header button. This is my call; see §10.
- **B. Curriculum page clean-up** (its own branch, stacked on A+C).
  - The lesson card loses its tabs row. Quiz, Practice and Notes leave the curriculum page.
  - Description and Resources are always visible, edited in place, and saved with the card's Save.
  - Resources (a drop zone plus a list) sits in the right column under Free preview. Description is full width below the video.
  - Content type shows Video, Audio, Image and Doc.
  - The buttons, in order: "Edit lesson", Save (primary), Cancel, then the delete and collapse icons. A collapsed lesson row also shows "Edit lesson".
- **C. Edit lesson page redesign.**
  - Top bar: "Curriculum" (back link), the lesson title editable in place, a status dot, "Preview as learner", "Save lesson". No course or section breadcrumb.
  - Left rail: "Lesson parts" with Phosphor icons on solid tiles in each part's colour, counts, an unsaved dot, and the selected state. It collapses to icons only (64px) and expands back (about 232px). The state is remembered in localStorage.
  - Every part has a part header: an icon tile, the name, one line of facts, and the part's own actions on the right, including a button that toggles its right panel.
  - Part colours, solid: Content `#6fa6dc`, Description `#9babc2`, Resources `#4fb5a5`, Notes `#dfb04e`, Quiz `#a48ce6`, Practice `#62bd82`. The dark icon on each tile is per `PLAN.md`.
  - Right panels close fully (0px) and reopen from the part header. Inner lists (quizzes, labs) can be open, a narrow strip, or closed. The work area never closes. These states are remembered in localStorage, per part.
  - **Notes, option B.**
    - One right panel, "This note". At the top: status, "Publish note" (primary), Save, Preview, and a ⋯ menu holding Delete notes.
    - Below that, tabs: "Block" (the settings of the block under the cursor, from the T6 settings components) and "Outline".
    - With the panel closed, a floating pill at the top right of the note shows status, "Publish note" and "Open panel".
    - The tool rail is slim and vertical. The note column stays at reading width.
  - **Code colours in the editor.** Code blocks in the notes editor show the same Shiki github-dark/light colours the reader shows, while the author types.
    - Use ProseMirror decorations built from the reader's existing Shiki highlighter (`components/code/HighlightedCodeBlock.tsx`), loaded lazily per language.
    - Typing must stay smooth: re-highlight after a short pause, only the changed block.
    - The block header shows the file name and the language. Line numbers are shown when that setting is on.
  - **Quiz.**
    - Inner list "Quizzes in this lesson": a big "New quiz" at the top, then each quiz with its status. Clicking one switches the main area.
    - Quiz header: title, status, "N questions" and "N points" as separate facts, "Unpublished changes" when there is a draft, "Preview", "Publish changes" (or "Publish" before the first publish).
    - The questions are the main content: numbered, the type as an opaque pill, the points, and click to expand and edit.
    - "Add question" shows the question types as large choices.
    - "Quiz details" (description, instructions) is folded.
    - The right panel "Quiz settings" holds visibility, free preview, and where the quiz is used ("In this lesson" or "In a note", with a link to the note). It can be closed.
    - The same look applies inside the note's builder panel (`forNote`), without the inner list.
  - **Practice.**
    - The lab list can be open, a strip, or closed, with "New lab" as a plain secondary button.
    - Status is a dot plus a word ("Live", "Draft"). Difficulty is a solid pill. "Only in notes" shows with a small amber notes icon.
    - The lab header: "Try as student", "Check tests", "Publish version N" (the only accent button).
    - "Show in the lesson's lab list" is a full-width switch row.
    - The tint behind "Coding practice / Add lab" is gone. The part tile is solid green.
  - **Content, Description, Resources.**
    - Each has its own part header.
    - Content shows the player, the file row, the thumbnail row (as built by PR #490; until that merges, show the existing control), and a closable "Content settings" panel (content type, visibility, free preview).
    - Description is an inline editor. Resources has a drop zone and a list.
- **Chips everywhere on these screens:**
  - status: a dot plus a word;
  - level and question type: solid pills with dark text;
  - no translucent tinted chips.

## 3. Non-goals

- No new data or API, except two optional code-block fields (§9a.1).
- No change to the learner reader's look, except the code block's file name and line numbers (§9a.1).
- No thumbnails work; that belongs to PR #490.
- No change to the coding lab's tabs or editor internals beyond the header, chips and list.
- No new quiz question types.

## 4. Anti-goals

- Anything that looks templated: gradients, glows, ALL-CAPS eyebrows, translucent chips, the same card and shadow on everything.
- Motion on page load. Motion that ignores reduced motion.
- Losing unsaved work when a panel closes or a part switches.
- Slower typing in the notes editor because of colouring.

## 5. Constraints

- Design and motion rules: `.superpowers/sdd/2026-12-04-lesson-edit-page/design-and-motion.md` still binds, plus the frontend-design rules in this redesign's `BRIEF.md` (copied into `PLAN.md`).
- Motion: from `motion/react`, or CSS transitions on the app's curve `cubic-bezier(0.16,1,0.3,1)` at 220-280ms, as the watch page does. Reduced motion turns it off.
- Tokens: the app's CSS variables (`--surface`, `--text`, `--accent` and the rest). Part colours become new CSS variables in one place, with light-theme values that pass contrast.
- Icons: Phosphor, imported per icon as the app does.
- Repo rules: `apps/web/AGENTS.md` (data through services), contracts from `@veolms/contracts`, no frontend unit tests.
- Browser tests are journeys only, finding elements by role, label or text.
- Tests: change only what the owner approved (§9).
- The memory suite named in `apps/web/AGENTS.md` does not exist in this repo. Report it as not run.

## 6. Approaches considered (notes actions)

- **A: a slim action bar above the note, plus a closable settings panel.** Rejected: a second bar takes height from the note, and the actions sit apart from the settings.
- **B (chosen): one right panel holding actions and block settings, closing fully to a floating pill.** One rule for every part; the full width on demand; Publish always one click away.
- **C: a floating toolbar next to the selected block.** Rejected: it needs a toolbar per block type, and it covers the text above.

## 7. Branches

- A + C on `feat/lesson-edit-page`, on top of 9d063e34.
- B on `feat/curriculum-card-cleanup`, stacked on A+C, because it removes the curriculum tabs that covered tests use.
- Nothing is pushed. The hand check comes before any PR.

## 8. Behaviour details

- **Saving and the version check:** unchanged from the first spec. Every lesson write keeps sending `expectedDetailsVersion`.
- **Curriculum card Description and Resources:**
  - The card's Save sends them with the other card fields through the existing `useLessonSave` path.
  - A resource upload behaves as it does in today's Resources tab.
  - Cancel discards the unsaved description.
- **Where Quiz, Practice and Notes went:** after B, the curriculum card has no way into them other than "Edit lesson". On the Edit lesson page they open at `?part=quiz|practice|notes`.
- **Panel states:**
  - localStorage keys `veolms-lesson-edit-rail`, then `veolms-lesson-edit-panel-<part>` and `veolms-lesson-edit-list-<part>`.
  - Below 1200px the right panel starts closed on Quiz and Practice.
  - Below 1024px the rail becomes a menu button, as built.
- **Keyboard:** the rail is usable with the arrow keys and Enter, as built. The panel toggles are buttons with `aria-expanded` and `aria-controls`.

## 9. Tests (owner approved)

Changes forced by the redesign:

- **Browser tests 19, 24, 25:** the "open Notes" step opens the Edit lesson page on Notes instead of the card's Notes tab.
- **Browser test 27:** the note's Save and Publish are pressed in the right panel.

Additions (approved):

- **Browser test 27:** press "Publish changes" in the quiz panel, then check the learner sees the edited question.
- **Browser test 24:** make a quiz and a lab with "New quiz" and "New lab" from inside the note editor.

New browser tests:

- Staff open "Edit lesson" from a lesson card's ⋮ menu, and the Edit lesson page opens on Content.
- Staff press "Edit notes" over the note viewer, and the page opens on Notes ready to type.
- Staff edit a lesson's description and add a resource on the Curriculum card (no tabs), then save. A learner sees both.

Re-run unchanged: browser tests 04, 07, 13, plus 05 (its known failure: "moves between course editing steps").

## 9a. Answers to the builder check

1. **Code block file name and line numbers are new data.** Today `NoteCodeBlock` holds only `language`, `caption`, `wrap` and `code`. The approved mock-up shows "File name" and "Line numbers: Learners see a number on each line", so both are added:
   - Optional fields `fileName?: string` (up to 80 characters) and `lineNumbers?: boolean` (default off) go on the contract, the API validation, the editor attributes, CodeSettings and the reader.
   - The reader shows the file name in the code header, before the language, and line numbers when they are on. This is the one change to the reader's look. Older notes without the fields look exactly as before.
   - Flow and journey coverage: a field round-trip case is added to the notes flow test that already covers note blocks. This is a new case only; no existing assertion changes.
2. **Resources stay immediate,** as today: uploads and removals save at once, and Cancel does not undo them. Only the Description waits for the card's Save, and Cancel discards an unsaved description. (This corrects §8.)
3. **When "Edit notes" shows:** it uses the same gate as today's Edit button (the curriculum permission, never in Student view). It reads "Edit notes" while the lesson's notes are on screen. The builder uses the watch page's existing notes-open state; if none is exposed, a small read of the current panel is fine.
4. **A deep link to `?part=notes`:**
   - Puts the cursor in the editor.
   - Panels follow the remembered state for that part.
   - Switching parts never loses unsaved work (as built).
5. **Notes panel parts:**
   - The "Block" tab shows the existing `NotesSettingsPanel` content, moved into the new right panel. Its outline becomes the "Outline" tab.
   - `NotesLayoutPanel` stays as the curriculum card's layout only.
   - `NoteBuilderPanel` stays the overlay that opens for a quiz or lab, restyled per §2 Quiz.
6. **Thumbnail:** build against the existing control only, leaving one clear place for PR #490's row to slot in.
7. **Light theme:** the builder picks light-theme part colours that pass 4.5:1 for text and 3:1 for the tiles. This is my call; it is listed in §10.

## 10. Calls I made (not shown in the mock-ups)

1. "Edit lesson" from the learner-side ⋮ menu and "Edit notes" open in the same tab, like today's header "Edit" button. The curriculum card's "Edit lesson" keeps opening a new tab, as built.
2. The floating pill and the closed panels are remembered per part across visits.
3. Code colours re-highlight after a short pause, only for the changed block. Line numbers and the file name follow the block's existing settings.
4. The quiz look inside the note's builder panel uses the same header and question list as the Quiz part, without the inner quiz list.
5. The light-theme part colours are picked by the builder, to pass contrast.
6. Resources on the curriculum card keep saving immediately (§9a.2).
