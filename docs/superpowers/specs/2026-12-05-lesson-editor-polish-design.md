# Lesson editor polish — design

Status: the owner approved the mock-ups in three rounds on 2026-12-05 ("Yes, write it up"), and then approved this doc the same day ("Yes, approve all"): both forced test changes in §9.2 and both offered tests in §9.3. It builds on `2026-12-04-lesson-editor-redesign-design.md`, which is built on `feat/lesson-edit-page` (tip 7f7333d4) and `feat/curriculum-card-cleanup` (tip b187a6ba) and has not been hand-checked or pushed yet.

**Visual source of truth:** the mock-ups in `2026-12-05-lesson-editor-polish/`. Open each file in a browser (they load the Manrope font and Phosphor icons from the web). Where this doc and a mock-up disagree, the mock-up wins for looks and this doc wins for behaviour. Only these parts of each file are approved:

| File                                   | What is approved in it                                                                                                                                                                                      |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `1-colour-practice-notes-content.html` | Everything. Screen 1 is the Practice lab (click each tab), screen 2 is Notes, screen 3 is Content settings, Resources and the dropdown. It is the newest file and wins over the others where they overlap.  |
| `2-quiz-layouts.html`                  | Layout 1 only ("One reading sheet, settings on the right"). Layout 2 was rejected.                                                                                                                          |
| `3-buttons.html`                       | Version E only (helper buttons), with the deep blue main button and the "All saved" state. D and F were rejected.                                                                                           |
| `4-lab-rows.html`                      | Version K only (status on the right).                                                                                                                                                                       |
| `5-other-parts.html`                   | The purpose line in each part header, sentence-case button words, the Description editor, "first lab opens by itself". Its Content type switch, its Resources box and its note card are replaced by file 1. |

The mock-ups for files 2 to 5 were drawn with few icons. **Every icon that exists in the app today stays.** A missing icon in those four files is not a request to remove it.

## 1. Why

The owner looked at the redesigned Edit lesson page before the hand check and found it close, but not finished:

- The "Publish changes" and "Save lesson" buttons use dark text on light blue, which "does not complement the background". "Preview as learner" looks naked beside them.
- The whole page "looks a bit washed off": the page, the cards, the fields and the code boxes are four greys that are almost the same, and helper text is nearly as bright as titles. The only strong colours are in the left rail, so the eye stays there and "the editor is not catching my eye".
- The Quiz part "is behind all the other sections" and has too much in it. "Proper structure matters in the quiz section the most."
- The Practice lab's tabs (Settings most of all) are plain and squeezed. The line that says what a tab is for is too small "because the editor or the creator needs to know what that section actually does".
- Dropdowns look "very plain and a bit old fashioned".
- The Content type switch in Content settings is squeezed. Resources does not use the full width.
- In Notes, the quiz and lab cards and the right panel have colours that "do not complement each other", and too few icons.

The owner's test for every screen: "it should look more like the left side", which they call "really polished".

How the owner works on a quiz, in their words: write the questions, fix mistakes, then read the whole quiz once to check it. So the quiz must be easy to scan, and the author should only pick the right answer and never think about the order of the wrong ones.

## 2. Goals

### 2.1 One colour rule for the whole Edit lesson page

- **Five depth steps**, each clearly different from the next, in place of today's near-equal greys. Values for the dark "ocean" theme:

  | Step | Used for                              | Colour                                                                                                                          |
  | ---- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
  | 1    | Left rail, inner lists, right panels  | As today (`--header` `#161a20`, `--canvas` `#171b22`). The mock-up's `#151920` is a hair darker; that difference is not wanted. |
  | 2    | Work area behind the cards            | `#1a1f27`                                                                                                                       |
  | 3    | Card                                  | `#232a35`, with a 1px outline `rgba(255,255,255,.07)`                                                                           |
  | 4a   | Field that sits on a rail or panel    | `#161b22`                                                                                                                       |
  | 4b   | Field or code box that sits on a card | `#1b212a`                                                                                                                       |
  - Field outline `#2d3644`, on hover `#3b4759`. When typing: outline `#7193ff` plus a 3px ring `rgba(113,147,255,.22)`.
  - A field is always one small step darker than what it sits on. Nothing on the page is near-black. The owner rejected a `#0e1218` code box as "extreme black".
  - The toolbar strip on top of a text or code box is `#202733`.
  - Today these surfaces come from the site-wide theme tokens (`--main-surface` `#1e242d` for the work area, `--surface` `#282f39` for cards, `--track` `#1d232c` for fields). The new values apply inside the Edit lesson page only (§10.5).

- **The left rail stays exactly as it is.** It is the model for the rest.
- **Text has three clear levels.** Titles use `--text` (`#f4f8ff`). Purpose lines and field values use `#cdd8ea`. Helper text under a setting uses `#a3b3ca`; quiet facts use `#93a5c0`.
- **Colour lives in icon tiles, status dots and the one main button.** Surfaces stay quiet.
- **Solid icon tiles everywhere**, like the rail: the tile is filled with its colour and the icon on it is dark (`--part-glyph`, `#0d1219`). The owner chose solid over a soft tint.
  - The six part colours stay as built: Content `#6fa6dc`, Description `#9babc2`, Resources `#4fb5a5`, Notes `#dfb04e`, Quiz `#a48ce6`, Practice `#62bd82`.
  - Two more join the family: indigo `#8c9cf7` and danger red `#e5675f`.
  - **No pink anywhere.** The owner rejected an orchid Editorial tile and tinted pink strip.
  - Status dots: live or published `#4ade80`, draft or unpublished changes `#fbbf24`.
- **Number tiles** (lab list, quiz switcher, test rows, hint rows, the outline) are the grey tile from the lab list (`#303843`, light number). The selected row's tile is deep blue. The owner rejected numbers in coloured boxes.

### 2.2 Buttons

- **One main action per screen:** deep blue `#4a6be0` with white words, hover `#5577ea`. This replaces light blue with dark words.
- **Helper buttons (version E):** blue-grey `#2c3a52`, white words, light blue icon `#b4c6ff`, hover `#35476a`. "Preview as learner", "Preview", "Try as student", "Check tests", "New lab", "New quiz", "Add a test", "Add a hint", "Add a route", "Choose files", "Edit quiz", "Open in Practice", "Run all tests" are helpers.
- **Nothing to do looks like plain text, not a faded button.** "Save lesson" with nothing to save reads "✓ All saved". A lab or quiz with nothing to publish shows "Published" with its icon, with no fill. The blue button comes back only when there is something to save or publish. See §8.3 for what these are underneath.
- **Danger** is a red outline button with red words ("Delete lab").
- Icon-only buttons are 34px squares with an `aria-label`.
- Button words use sentence case ("Change video", not "Change Video").
- The main button is the shared `Button` component's `primary` variant (`apps/web/src/components/Button.tsx`), which 105 files use. So every main button on the site gets the new colours. The owner was told and did not object. See §10.1 for how the other colour themes are handled.

### 2.3 Top bar

Unchanged from today: the "Curriculum" back link, the title, the pencil, the status dot and word. The owner tried three other arrangements and rejected them all ("keep the previous version that we had"). Only the two buttons on the right change, per §2.2.

### 2.4 Every part header

- One plain purpose line under the part name, 12.5 to 13.5px, folding the facts in where they fit:
  - Content: "The video, audio, image or document learners open first."
  - Description: "What learners read under the lesson."
  - Resources: "Files learners can download with this lesson." plus the file count.
  - Notes: "What learners read beside the video." plus the counts of ideas, quizzes and labs.
  - Quiz: "Check what learners understood."
  - Practice: "Coding labs learners solve in this lesson." plus the counts.
- The status, the main button and the panel toggle sit on one line on the right, all 34 to 36px high.

### 2.5 Content

- **Content settings panel** (file 1, screen 3):
  - Panel title with a solid sky tile.
  - **Content type is four tiles in two rows** (Video, Audio, Image, Doc), each with its own solid tile and a second line: "Added" with a green dot when that type has content, "Empty" when it does not. The selected tile is filled `--selected` with a blue outline and a tick.
  - Visibility uses the new dropdown (§2.11), with a small eye icon beside its label.
  - Free preview: icon, name, one line, and the switch on the same line as the name.
- File rows: "Change video" and "Add thumbnail" become helper buttons.

### 2.6 Description

The formatting tools sit visibly at the top of the box (today they hide behind a small arrow at the bottom). The box grows with the text.

### 2.7 Resources

- The drop area and the file list use the full width of the work area, empty or full.
- Empty: a tall dashed drop area with a teal tile, "Drop files here", one line, and a "Choose files" helper button.
- With files: a short drop strip on top, then one card listing the files. Each row: a solid tile coloured by kind of file, the name, the facts a file row has today (type, size, status), then today's row actions as icons. The mock-up's "Added 3 Dec" is not built: a resource has no date today (§9a.3).

### 2.8 Notes

- **The note editor itself does not change.** The owner calls it "really good now".
- **Quiz and lab cards inside a note** (file 1, screen 2, "New"):
  - A quiz card has the Quiz tile (purple, list-checks icon). A lab card has the Practice tile (green, code icon). These are the rail's tiles, so the author sees where each one lives.
  - The card is faintly tinted with its colour (about 7% over the card colour) with a thin outline in the same colour.
  - The capital-letter labels go. "CHECK YOURSELF" becomes a small coloured "Check yourself"; "LAB" becomes "Lab".
  - Second line: the facts and the status with its dot ("2 questions", "Published"; "Function · Easy", "Unpublished changes").
  - The text links become helper buttons with icons: "Edit quiz" (pencil) in place of "Open in quiz builder", and "Open in Practice" (arrow).
- **Top-right of the Notes part:** today the Publish button spills over its pill. Status, "Publish note" and the panel toggle now sit on one line in the part header, the same height.
- **"This note" panel:**
  - Title with a solid amber tile.
  - Status line, then "Publish note" as the main button, full width.
  - Then "All saved" (plain text when nothing changed, a helper "Save" when something did), "Preview" and "⋯" as helpers.
  - Block and Outline are a two-way switch with icons.
  - The Block tab names the block with a tile ("Paragraph", "The block your cursor is in.").
  - **Block colour is a row of swatches**, not a dropdown: none, then the colours the block supports today.
  - The Outline tab shows what today's outline shows, restyled: grey number tiles for the ideas, and the coloured Quiz or Practice icon wherever it lists a quiz or lab today. It gains no new rows.

### 2.9 Quiz

Layout 1 of `2-quiz-layouts.html`: one reading sheet, settings on the right.

- **The sheet (middle).** Every question is open to read: its number, its words, its kind and points, and all its options with the right answer in green. Checking the quiz is reading it top to bottom.
  - Click a question to edit it in place. One question is in edit mode at a time. Edit mode shows the fields, "Add explanation", "Delete" and "Done".
  - In edit mode, clicking an option makes it the right answer. A line under the options says: "Click an option to make it the right answer. Order does not matter: learners see the options shuffled."
    - That second sentence shows only when it is true: always for a note quiz, and for a lesson quiz while its "Shuffle answer options" setting is on (the default). With the setting off it reads "Learners see the options in this order." The setting stays (§9a.4).
  - A question with no right answer shows an amber line: "No right answer marked yet".
  - One "Add a question" row sits at the bottom of the sheet with the kinds as buttons (Single choice, Multiple choice, True or false, Short answer). Note quizzes have no Short answer, as built.
  - "Quiz details" (title and description) open from a link at the top of the sheet.
- **The quiz list becomes a small switcher** above the sheet: the current quiz's name with a dropdown, and a "New quiz" helper beside it. The rows in the dropdown use the lab row style (§2.10).
- **The right column,** top to bottom, each block with a small heading:
  1. Where it stands: the status, the count of changes not published, "Preview" (helper) and "Publish changes" (main).
     - While the column is open, status and Publish show here only.
     - While the column is closed (the author closed it, or the window is under 1200px), they show in the part header beside the panel toggle, as in the Notes part. They never show in both places at once (§9a.1).
  2. Who sees it: Visibility (new dropdown), Free preview, and the line "Learners see the quiz only while it is published."
  3. How it runs: today's "Delivery" settings (shuffle questions, shuffle answer options, and the rest of that section).
  4. Where it is used: "At the end of this lesson." or the note it sits in.
  - These are the four sections `QuizSettingsBody` has today (Visibility, Free preview, Delivery, Where it is used), regrouped and renamed. The mock-up's "Attempts" and "Pass mark" rows are examples; show only settings that exist today.
- The reading sheet is the `look="part"` path of the quiz builder (the Edit lesson page) and the note's builder panel. The quiz builder's other homes (`QuizBuilderPage`, `CourseCreatePage`, `CurriculumStepPanel`) keep today's look.
- **Note quizzes shuffle answer options for learners too.** Today only lesson quizzes do. See §8.1.
- **"Edit quiz" from a note** opens the same reading sheet in the note's builder panel, without the switcher. This is my proposal; the owner did not object. See §10.3.
- The quiz builder file (`QuizAuthoringPanel`, about 3,900 lines) is split into small pieces while the sheet is built, as the last review asked.

### 2.10 Practice

File 1, screen 1. Click each tab in the mock-up.

- **Lab list rows (version K).** Three columns: number tile, title, status dot at the far right. A second line in plain words under the title: "Function · Easy", plus "· Only in notes" in amber when it applies. The selected row is filled `--selected` with a deep blue number tile. The green level pill goes. The same row style serves the quiz switcher and any similar list.
- **The first lab opens by itself** in place of the empty "Choose a lab" area.
- The lab editor (`ExerciseWorkbench`) is also used by the labs builder outside the Edit lesson page. The new tabs, bars and Settings layout show there too; the new depth colours do not (§10.5).
- **Lab header.** Title, then the facts line as today (status dot and word, version, kind, language). On the right: "✓ All changes saved" as plain text, "Try as student" and "Check tests" as helpers, then the publish button: today's words "Publish version N" as the main button, or "Published" in its quiet look (§2.2).
- **"Show in the lesson's lab list"** is a card with a green tile, the name, the line under it, and the switch.
- **Tabs look like the left rail.** Each tab has a small solid tile and its name. The open tab is filled `--selected`, like the open lesson part. No underline. Tests and Hints show their counts.

  | Tab          | Tile colour      | Icon (Phosphor)    |
  | ------------ | ---------------- | ------------------ |
  | Problem      | sky `#6fa6dc`    | article            |
  | Starter code | teal `#4fb5a5`   | code               |
  | Answer       | green `#62bd82`  | key                |
  | Tests        | violet `#a48ce6` | test-tube          |
  | Hints        | amber `#dfb04e`  | lightbulb          |
  | Editorial    | indigo `#8c9cf7` | book-open-text     |
  | Settings     | slate `#9babc2`  | sliders-horizontal |

- **Each tab opens with a bar like "Try it":** a 32px solid tile, the tab's name at 15px, and its purpose line at 13.5px in `#cdd8ea`, then a hairline, then the body. The purpose lines:
  - Problem: "What the learner is asked to do. They read this first."
  - Starter code: "The code learners start from."
  - Answer: "A correct answer. Only you see this; learners never receive it."
  - Tests: "Each test calls `fileExtension(…)` with your arguments and checks what comes back." (with the lab's own function name)
  - Hints: "Learners open hints one at a time. Write them from a nudge to a near-answer. Markdown works."
  - Editorial: "How the answer works: the idea, the steps, the code, its cost, common mistakes."
  - Settings has no bar of its own; its groups carry the same kind of bar.
- **Problem.** The text box shows its formatting tools at the top and the character count on the right.
- **Starter code.** The two fields get small icons. The code box matches the Problem box in colour (step 4b), with a file tab strip on top; the open file's tab has a thin coloured line above it.
- **Answer.** The same code box. The "Only you see this" notice becomes a plain grey strip with a green lock icon: "Write it here, not in the starter code. Your tests must pass on it and fail on the starter code." See §10.6.
- **Tests.** One line of help ("Write arguments as JSON, separated by commas. With no tests, learners just run their code and mark it done."). Each test is an outlined block: grey number tile, name, a "Hidden" switch with an eye-slash icon, a delete icon; then Arguments, Expected and Compare. Compare is two buttons with today's choices, "Exactly" and "Number ±0.000001".
- **Hints.** Each hint is an outlined block: grey number tile, the hint's text, today's "Opens after N failed submits" number, and a delete icon. With no hints, the tab shows the lightbulb, one line and "Add a hint". The mock-up's drag handle and its amber lines ("A nudge", "Nearly the answer") are not built: hints cannot be reordered today and have no title (§9a.2).
- **Editorial.** A plain grey strip says when learners can open it ("Learners can open it **after 3 failed submits, or a pass**.") with a "Change in Settings" link that opens the Settings tab. The text box has its tools at the top. The mock-up's Write/Preview switch is built only if the page that shows the editorial to learners has a renderer that can be reused as it is; otherwise it is left out and the builder says so (§9a.6).
- **Settings.** One setting per line: its name and a short reason on the left, the control on the right. Six groups, stacked, each opening with a tile, a name and a purpose line:

  | Group (tile)                                 | Purpose line                                                                          | Settings, with the reason shown under each name                                                                                                                                                                                                                |
  | -------------------------------------------- | ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | About this lab (sky, info)                   | What learners see on the lab's card.                                                  | Title: "The lab's name." Difficulty: "Shown as a label on the card." (three buttons: Easy, Medium, Hard, with green, amber and red dots). Minutes it takes: "A rough guess for one learner." Topics: "Learners filter the lab list by these. Up to 8." (chips) |
  | How it runs (amber, timer)                   | Free practice, or a timed round.                                                      | Format: "Practice has no clock. A machine coding round is timed." (two buttons: "Practice", "Machine coding round (timed)"; the time limit field shows for the timed round, as today)                                                                          |
  | Editorial and answer (indigo, lock-key-open) | When learners may open them.                                                          | Learners can open them: "Pick the rule that unlocks both." (dropdown, today's four choices). Failed submits first: "How many failed tries before they unlock." (minus, number, plus)                                                                           |
  | Help for learners (teal, lifebuoy)           | Small aids while they work.                                                           | Show what hidden tests check: "After a failed submit." Suggest a bigger screen: "Tell phone learners it is easier there." (switches, in place of checkboxes)                                                                                                   |
  | Network requests (violet, globe)             | Code in this lab has no internet. List the requests it may make and what they answer. | Allowed requests: "None yet. Anything not listed fails with a clear message." with "Add a route"                                                                                                                                                               |
  | Delete this lab (red, trash)                 | You are asked to confirm first.                                                       | Delete: "Removes the lab and learners' attempts on it." with "Delete lab"                                                                                                                                                                                      |

- **"Try it" keeps its layout.** The owner called it "really polished": a green tile, "Try it", the two-way switch, "Run all tests" as a helper with a green play icon.

### 2.11 Dropdowns and short choices

- **The new dropdown.** The closed box shows the chosen value with its status dot or icon and a small chevron chip. The open list is a raised panel; each choice has a name and a second line that explains it, and the chosen one is filled `--selected` with a tick.
  - Visibility: "Published" ("Learners can open this lesson.") and "Draft" ("Only staff can see it."), with the quiz's and lab's own words where they differ.
- **Two to four fixed short choices are buttons side by side, not a dropdown:** Difficulty, Format, Compare. Block colour is swatches.
- Longer or open lists stay dropdowns in the new style ("Learners can open them", "File with the function").

## 3. Non-goals

- The left rail, the top bar's title area and the note editor's writing surface do not change.
- No change to what learners see, except that note quiz options arrive shuffled (§8.1).
- No change to what any setting does, how saving works, or the version check.
- No new settings. Every field in the mock-ups exists today.
- The curriculum card's layout does not change. It only picks up the shared button colours.
- Themes other than ocean dark were not mocked up. They follow §9a.5.

## 4. Anti-goals

- A page that is colourful but busy. Colour is for tiles, dots and the main button; if a surface is tinted, it is wrong (the two note cards are the one exception).
- Near-black boxes, pink, or numbers in coloured boxes.
- Boxes inside boxes inside boxes. Settings rows sit on the tab's card with hairlines between them.
- Losing an icon the app has today.
- A second place to publish a quiz.
- Tests changed, skipped or deleted to get a green run.

## 5. Constraints

- Follow `apps/web/AGENTS.md` for frontend structure and component reuse, and `apps/api/AGENTS.md` for the API change in §8.1. API shapes come from `@veolms/contracts`.
- Phosphor icons, imported one per file as the code does today.
- Locators in browser tests use role, label or visible text, never a CSS class.
- No frontend unit tests. Browser tests cover journeys only, never looks.
- Private test databases only. Nothing is pushed; the owner hand-checks first.
- Keyboard and screen reader behaviour must not get worse: every control keeps a label, visible focus (`:focus-visible`), and `aria-expanded`/`aria-controls` on toggles. Button groups that replace a dropdown are radio groups. Motion respects `prefers-reduced-motion`.

## 6. Approaches

1. **Polish now, then one hand check (chosen).** The polish is added to the redesign branches before the owner's hand check, so one hand check covers the finished page. The main button's new colour changes the shared button. The Quiz reading sheet is built as small new pieces, which also splits the 3,900-line quiz builder file. Cost: the hand check waits a few more days.
2. **Hand-check today's version first, then polish as a second change.** Smaller steps, and the button change could stay limited to the Edit lesson page. Rejected: two hand checks, and the first would be spent on a Quiz layout already known to be replaced.
3. **Colour only, no structure.** Change the tokens and buttons and leave the Quiz and Settings layouts. Rejected: the owner's strongest complaints are about structure ("proper structure matters in the quiz section the most").

The owner did not answer the question directly and carried on with design feedback on the not-yet-checked page; under their standing rule that sessions pick the recommended option, approach 1 is taken. See §10.2.

## 7. Branches

- All polish commits go on `feat/lesson-edit-page`, after 7f7333d4.
- `feat/curriculum-card-cleanup` is then rebased onto the new tip, and `local/lesson-edit-check` (hand-check branch, never pushed) is rebuilt on top of that.
- Nothing is pushed. The hand check comes before any PR, and PRs go through the fork.

## 8. Behaviour details

### 8.1 Note quizzes shuffle answer options

The owner's decision: "Yes, shuffle them". The author picks the right answer and never thinks about the order of the wrong ones.

- **Today.** Lesson quizzes shuffle options per attempt (`attempts/attempt.service.ts`, `stableShuffle` keyed on the attempt id and option id; true-or-false questions are not shuffled). Note quizzes do not: `loadNoteQuiz` in `apps/api/src/modules/quizzes/notes/note-quiz.service.ts` returns options in their saved `position` order.
- **Change.** `loadNoteQuiz` returns each question's options in a shuffled order when a learner loads the quiz.
  - The order is stable for one learner on one quiz: the same learner sees the same order on every load, so a refetch never reorders options on screen. Note quizzes have no attempt, so the shuffle is keyed on the learner's id, the quiz id and the option id.
  - True-or-false questions keep True then False, as in lesson quizzes.
  - Always on for note quizzes. There is no setting for it (§10.12).
  - Staff editing the quiz still see options in their saved order.
- **Grading is not affected.** The reader (`NoteQuizBlock.tsx`) sends option ids, and `checkNoteQuestion` grades by id. The saved position is read from the database only to pick which wrong option's feedback to show.
- **No contract change.** The response shape stays `{ id, text }` per option.
- The reader must not show anything that depends on position (a letter or number in front of an option that the feedback then refers to). If it does, the builder removes the dependency and says so.

### 8.2 The Quiz reading sheet

- Opening the Quiz part shows the quiz the lesson has, or the last one opened when there are several.
- Clicking a question puts it in edit mode and takes any other question out of edit mode, saving it first. "Done" and clicking outside both leave edit mode.
- Starting the first edit on a published quiz still starts the "Unpublished changes" copy, as today. The sheet does not fold the question when that happens: the question stays in edit mode with the cursor where it was.
- The snapshot guard and the `active` prop added in 4e62ca12 (the stale-copy fix) stay. Browser test 27's stale-copy case must keep passing.
- The right column's count ("2 changes not published") counts changed questions and changed settings since the last publish. If that number is not cheap to get, the builder may show "Unpublished changes" without a count.
- Below 1200px the right column starts closed and opens from the part header's toggle, as built.

### 8.3 Buttons that turn into text

- "All saved" and "Published" are the same button as "Save lesson" and "Publish version N" / "Publish changes", in its resting state: disabled, drawn with no fill, with a tick or its icon. It stays a `button` with that name, so nothing that looks for the button breaks.
- The change of state is also announced once in a polite live region.
- While a save is running the main button stays in place, disabled, with "Saving…".

### 8.4 Motion

Small and only in answer to an action: a tab body fades and rises 3px over about 180ms; the dropdown panel fades in over about 120ms; colour changes on hover take 150ms. Only `opacity` and `transform` move. All of it is off under `prefers-reduced-motion`.

### 8.5 Panel and list states

Unchanged from the redesign spec (§8 there). The quiz switcher replaces the inner quiz list, so the `veolms-lesson-edit-list-quiz` key is no longer written.

## 9. Tests

The owner approved everything in this section on 2026-12-05 ("Yes, approve all"): the two forced changes in §9.2 and the two new tests in §9.3. That yes covers these items only. Any other change to a test that guards a feature still needs to be asked, per `AGENTS.md`.

### 9.1 Built so that these tests need no change

The new pieces keep today's roles and names, so these locators keep working:

- **Notes panel (tests 19, 24, 27):** the "This note" panel stays a `complementary` region with that name; "Save" and "Publish note" stay buttons with those exact names; the "Published" status text stays.
- **Quiz (tests 24, 27):** "New quiz", "Publish changes", "Edit quiz here", the text "Unpublished changes", the option fields named "Option 1", "Option 2"…, and the button named "Done editing question" (its visible word may be "Done"; its accessible name stays).
- **Quiz visibility (tests 24, 27):** the new dropdown keeps the button name "Quiz visibility: Draft (Hidden)" / "Quiz visibility: Published" and the option names. The explaining line under each option is tied to it with `aria-describedby`, so the option's name stays exact.
- **Lab (tests 24, 27):** "New lab"; the tabs stay `tab` roles named exactly "Starter code", "Answer", "Tests" (the count beside "Tests" and "Hints" is hidden from the name); "Add a test"; the fields "Problem statement", "Test N arguments", "Test N expected value"; "Publish version N"; and "Published" stays a button with that exact name (§8.3).
- **Content type (test 13):** the four tiles stay radios whose names start "Video", "Audio", "Image", "Doc", and read "Doc, has content" when that type has content. "Added" and "Empty" are the visible words only.
- **Resources (test 29):** the "Choose files" label keeps its exact name.
- **Rail (tests 27, 28):** untouched.

### 9.2 Changes this design forces (need the owner's yes)

1. **API flow test `apps/api/test/flows/52-notes-quiz-and-lab.flow.test.ts`.** Four places (around lines 350, 377, 407, 413) pick `question.options[0]` from what a learner loads. Once options are shuffled, the first option is no longer a fixed one. Each pick changes to find the option by its text, with the helper the file already has (line 177). What each test checks does not change.
2. **Browser test 27, the stale-copy case** ("a quiz question changed from the note is not undone by the copy left open in the Quiz part"). It was written around today's behaviour, where starting the unpublished copy folds the open question and the test opens it again. In the reading sheet the question stays in edit mode (§8.2). If the "open it again" click no longer fits, that one step changes; the check at the end (the new words survive a reload) stays. The builder runs it first, and only asks if it fails.

### 9.3 New tests offered (the owner chooses)

1. **Flow test 52, new case:** a learner loads a note quiz twice and gets the options in the same order; every option is there exactly once; an answer picked by id from the shuffled list is graded right; a true-or-false question keeps True then False.
2. **Browser test 27, new case:** on the Quiz part, staff click another option to make it the right answer, publish, and a learner who picks that option is told it is right.

No tests for colours, spacing or layout.

### 9.4 Re-run unchanged

Browser tests 04, 05 (its known failure at line 156), 07, 12, 13, 19, 24, 25, 27, 28, 29; API unit tests; flow tests; player tests (`pnpm test:all`).

## 9a. Answers to the builder check

A reviewer read this doc as the builder would and asked six questions. Five are answered here; the sixth (the owner's yes for §9.2 and their pick in §9.3) is the owner's.

1. **Quiz status and Publish with the right column closed.** They move to the part header while the column is closed and back into the column when it opens. One place at a time, so there is never a second Publish. Browser tests find "Publish changes" by role and name, which works in either place.
2. **Hints.** Each hint keeps its "Opens after N failed submits" number. There is no drag handle and no reordering. The amber title lines in the mock-up were decoration and are not built.
3. **Resources date.** Left out. The resource contract (`lessonResourceSchema`) has no date, and this design makes no API change for it.
4. **The "options are shuffled" line.** It follows the truth: see §2.9. No setting is removed. For a signed-out visitor loading a note quiz, the shuffle is keyed on the quiz id and option id only, so every visitor sees one fixed shuffled order.
5. **Colour themes.** The app has 16 dark and 16 light themes. Only ocean dark, the owner's theme, was mocked up, and the hex values in §2.1 are for it.
   - Other dark themes get the same steps by formula from their own tokens (a `color-mix` of the theme's surface tokens toward black by the same share as in ocean), not hand-made palettes.
   - Light themes keep their own surface tokens on the page; the builder only makes sure cards, fields and text stay clearly apart.
   - The rules "no pink" and "nothing near-black" are about colours this design adds. They do not override a theme the user picked (`rose`, `barbie`, `codex`, `midnight`).
   - The main button's two new tokens are also set by formula per theme, and a script checks white words at 4.5:1 or better on every theme. A theme that fails gets its own value.
   - The hand check covers ocean dark in full, and one light and one other dark theme for "nothing is broken".
6. **Editorial preview.** See §2.10: only with a reusable renderer.

## 10. Calls I made (not decided by the owner)

1. The deep blue main button changes the shared `Button` `primary` variant, used in 105 files. `--accent` itself does not change, because links, focus rings and selected states use it. The variant reads two new theme tokens, for the button's fill and its words. The dark ocean theme sets them to `#4a6be0` and `#ffffff` (hover `#5577ea`). Every other colour theme, light and dark, and the lesson themes get a value the builder derives the same way: a deeper shade of that theme's accent with white words at 4.5:1 or better. Only ocean dark was mocked up.
2. Approach 1 (polish before the hand check), because the owner did not answer and their standing rule is that sessions take the recommended option.
3. "Edit quiz" in a note opens the reading sheet in the note's builder panel.
4. Only ocean dark has hand-picked depth values. Every other theme is handled by formula or left on its own tokens, as §9a.5 says. Text passes 4.5:1 and tiles 3:1 in every theme.
5. The new depth colours apply inside the Edit lesson page only; the site-wide theme tokens keep their values everywhere else. The cheapest route is to set the surface tokens again on the page's root element, so every shared piece drawn inside the page picks them up; the builder may choose another route with the same result.
6. The Answer tab's green "Only you see this" box became a plain grey strip, to match the calmer look. The owner had called the Answer tab polished before this; they were told and can ask for the green box back.
7. "Delete exercise" becomes "Delete lab", because the page calls them labs everywhere else.
8. Format and Compare are button pairs; Difficulty is three buttons; block colour is swatches; Topics are chips over today's comma-separated list (same data, up to 8, 40 characters each); "Failed submits first" and the hint's number are steppers over today's number fields.
9. The short reason under each setting in the lab's Settings is my wording.
10. Danger red moved from a pinkish rose to `#e5675f`, because the owner dislikes pink.
11. Web Interface Guidelines ask for Title Case on buttons. The owner agreed sentence case, so sentence case stays.
12. Note quiz options are always shuffled, with no setting, and the order is fixed per learner per quiz.
13. The note panel's "Edit quiz here" button keeps its name; only the card's "Open in quiz builder" link becomes "Edit quiz".
14. The quiet "All saved" and "Published" stay real, disabled buttons underneath (§8.3), which also keeps browser tests 24 and 27 unchanged.
15. The answers in §9a.1 to §9a.6.

## 11. Left to the builder

- Exact spacing, radii and font sizes not written here: take them from file 1's CSS.
- How to split `QuizAuthoringPanel`, as long as each piece has one job and the stale-copy fix survives.
- Whether the new dropdown is a restyle of `ThemedSelect` with an optional description per option, or a wrapper around it.
- Whether the settings rows and the tab bar become shared pieces in `components/lesson-editor/`. Reuse is expected wherever two parts draw the same thing (tiles, number tiles, section bars, setting rows, the outlined item block).
- The file-kind colours in Resources.
- The formula for other themes (§9a.5).
