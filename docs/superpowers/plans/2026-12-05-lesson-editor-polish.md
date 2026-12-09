# Lesson editor polish Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the Edit lesson page the approved polish: clear depth colours, solid icon tiles, one deep blue main button, calmer helper buttons, a Quiz reading sheet, a Practice lab editor with rail-like tabs and readable settings, modern dropdowns, and note quizzes whose options reach learners shuffled.

**Architecture:** Colour comes from tokens, never from hard-coded hex in components. Two site-wide token groups are added to the theme contract (the main button and the helper button), and one page-scoped group in `components/lesson-editor/lesson-editor.css` (the five depth steps and three text levels). A scope class on the Edit lesson page's root points the shared surface tokens at the page's depth steps, so every shared piece drawn inside the page picks them up; the rail, inner lists and right panels are set back to the theme's own values. Small shared pieces (icon tile, number tile, section bar, setting row, outlined item, choice buttons, stepper, swatch row, described dropdown, state button) are each built in the task that first needs them and reused after. The quiz builder file is first split by pure moves, then the reading sheet is built on the pieces. The one API change is a stable shuffle in `loadNoteQuiz`.

**Tech Stack:** React Router, TanStack Query, Tailwind v4 (`bg-(--token)` syntax), `motion/react`, Phosphor icons (one import per icon), Base UI (`ThemedSelect`), Fastify and Kysely (API), `node --test` (API unit and flow tests), Playwright (journeys).

**Spec:** `docs/superpowers/specs/2026-12-05-lesson-editor-polish-design.md` (binding, including §9a and §10). Visual truth: `docs/superpowers/specs/2026-12-05-lesson-editor-polish/` and only the parts of each file that the spec's first table approves. Where the spec and a mock-up disagree, the mock-up wins on looks and the spec on behaviour. Context: `docs/superpowers/specs/2026-12-04-lesson-editor-redesign-design.md`.

## Global Constraints

- **Branches.** Tasks 1 to 11 commit on `feat/lesson-edit-page` (worktree `.worktrees/lesson-edit-page`), on top of the plan's own commit. Task 12 rebases `feat/curriculum-card-cleanup` and rebuilds `local/lesson-edit-check`. Never commit to `dev` or `development`. Push nothing: the owner's hand check comes first. Never run a bare `git stash`, never switch branches in a shared folder.
- **Repo rules.** `AGENTS.md`, `apps/web/AGENTS.md`, `apps/api/AGENTS.md`. Request and response shapes come from `@veolms/contracts`; this plan changes no contract.
- **Tests.** The owner approved exactly four things (spec §9.2 and §9.3): the four by-text picks in flow test 52, the "open it again" step of journey 27's stale-copy case (only if it fails), one new flow test and one new journey case. Any other change to an existing test is a STOP: report the exact old and new step and wait for the owner. Never skip, `.fixme` or delete a test. No frontend unit tests, runners or setup files under `apps/web`. Journeys find elements by role, label or visible text, never by CSS class, and test what a person does, never looks.
- **Names that journeys use must stay exactly as they are** (role and accessible name): the "This note" `complementary` region; buttons "Save", "Publish note", "New quiz", "Publish changes", "Edit quiz here", "Done editing question", "New lab", "Add a test", "Publish version N", "Published" (lab); text "Unpublished changes" and the "Published" status text; text fields "Option 1", "Option 2"…, "Problem statement", "Test N arguments", "Test N expected value"; tabs "Starter code", "Answer", "Tests"; the dropdown button "Quiz visibility: Draft (Hidden)" / "Quiz visibility: Published" with options "Published" and "Draft (Hidden)"; radios whose names start "Video", "Audio", "Image", "Doc" and read "Doc, has content" when filled; the label "Choose files"; the navigation "Lesson parts"; the heading "Practice".
- **Colour rule (spec §2.1), dark ocean values.** Work area `#1a1f27`; card `#232a35` with a 1px outline `rgba(255,255,255,.07)`; field on a rail or panel `#161b22`; field or code box on a card `#1b212a`; toolbar strip `#202733`; field outline `#2d3644`, hover `#3b4759`, focus `#7193ff` plus a 3px ring `rgba(113,147,255,.22)`. Text: titles `--text` (`#f4f8ff`), purpose lines and field values `#cdd8ea`, helper text `#a3b3ca`, quiet facts `#93a5c0`. Status dots: live or published `#4ade80`, draft or unpublished changes `#fbbf24`. Number tile `#303843` with a light number; the selected row's tile is the main button's blue.
- **Tiles are solid:** the tile is filled with its colour and the icon on it uses `--part-glyph`. Family: sky `#6fa6dc`, slate `#9babc2`, teal `#4fb5a5`, amber `#dfb04e`, violet `#a48ce6`, green `#62bd82`, indigo `#8c9cf7`, red `#e5675f`. No pink. Nothing near-black. No number in a coloured box. No tinted surface except the two note cards.
- **Buttons (spec §2.2).** Main: `#4a6be0`, white words, hover `#5577ea`; one per screen. Helper: `#2c3a52`, white words, icon `#b4c6ff`, hover `#35476a`. Danger: red outline, red words. Resting state: no fill, plain words, still a real disabled `button` (spec §8.3). Icon-only buttons are 34px squares with an `aria-label`. Button words use sentence case.
- **The left rail, the top bar's title area and the note editor's writing surface do not change.** Every icon the app has today stays.
- **Accessibility.** Every control keeps a label and a visible `:focus-visible` outline. Toggles carry `aria-expanded` and `aria-controls`. A button group that replaces a dropdown is a `radiogroup` of `radio` buttons with arrow-key movement (`accessibility/rovingTabFocus`). Decorative icons carry `aria-hidden="true"`.
- **Motion (spec §8.4).** Only `opacity` and `transform` move. A tab body fades and rises 3px in about 180ms; the dropdown panel fades in about 120ms; hover colour changes take 150ms. Everything is off under `prefers-reduced-motion: reduce` (`motion-reduce:` classes; the page keeps `<MotionConfig reducedMotion="user">`). Nothing animates on page load.
- **Checks for every web task.** From the repo root: `pnpm --filter @veolms/web typecheck`; `pnpm exec eslint <touched files>`; `pnpm exec prettier --check <touched files>`.
- **Preview loop for every web task.** After the task's commit, in `.worktrees/lesson-edit-check` run `git merge --no-edit feat/lesson-edit-page` (that branch is local only and is rebuilt in Task 12). The hand-check app at `http://lessonpage.localhost:43960` reloads by itself. Open `/courses/33d2f99b-1837-41c8-8564-c3dec23c669e/edit/lessons/741365ab-f3da-4510-9dcf-1fc10c7c4aa1?part=<part>` and compare with the mock-up at 1:1 (set the viewport to about 1500px wide; screenshots are scaled down). Only ports 43960, 4440, 4530 and 4531 may be restarted. Never touch ports 43950, 43970, 43980, 43990, 4400, 4420, 4491, 4510, 4511.
- **API and flow checks (Task 1, and any task that touches `apps/api` or `packages/`).** `pnpm test:api`; one flow file, from `apps/api`: `env -u OPENAI_API_KEY FLOW_TEST_DATABASE_URL=postgresql://veolms:veolms@localhost:5433/veolms_flow_lessonpage_test sh -c 'node test/flows/setup/prepare-database.ts && node --test --test-concurrency=1 test/flows/<file>'`. Private test databases only; never migrate or seed the main `veolms` database.
- **Journeys.** Run only when ports 43917, 4100, 4190 and 4191 are all free (`netstat -ano | grep -E ':(43917|4100|4190|4191) '` prints nothing); otherwise report "journeys not run: port busy" and name the port. From `apps/web`: `JOURNEY_TEST_DATABASE_URL=postgresql://veolms:veolms@localhost:5433/veolms_e2e_lessonpage_test pnpm exec playwright test tests/journeys/<file>`. Journey 05 already fails at line 156 ("moves between course editing steps"); report it, do not fix it.
- **Hand check.** Each task adds its steps, in plain words, to `reports/manual-checks/lesson-editor-polish.md` in the owner's checkout (local only, never committed).
- **Reports.** Every task report says "memory suite: not run (does not exist in this repo)". Never print keys, codes or cookies.
- **Commit trailer:** `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`. `docs/superpowers/` is in `.git/info/exclude`, so files there are added with `git add -f`.

## Rulings made while planning

These settle what the spec leaves open. Each is the planner's call, not the owner's; the closing report lists them.

1. **Main button on themes whose accent has no hue.** Spec §10.1 asks for "a deeper shade of that theme's accent with white words". A theme whose accent is white, black or a navy grey has no deeper shade worth the name, so it keeps today's pair: the three button tokens fall back to `--accent`, `--accent-hover` and `--on-accent`. Cost if wrong: those themes keep their old button until someone sets a value.
2. **Main button hover.** The spec's hover `#5577ea` gives white words 4.0:1. It is kept as written; the contrast script checks the resting fill (4.7:1) and prints the hover as a note.
3. **Resting buttons keep their old accessible name where a journey uses it.** The notes panel's button is named "Save" in both states and shows "All saved" when clean. The quiz's is named "Publish changes" in both states and shows "Published" when nothing waits. The lab's shows and is named "Published", as today. The top bar's is named "Save lesson" in both states and shows "All saved".
4. **Notes shows "Publish note" in the part header and in the open "This note" panel**, as the approved mock-up draws it. The floating pill goes; the header line replaces it.
5. **The note-quiz endpoint always shuffles.** Staff see the saved order because they edit through the quiz builder's own endpoint, which this plan does not touch. Staff who read a note as a learner would see the shuffled order.
6. **No count of unpublished changes in the quiz column.** The spec allows "Unpublished changes" without a number when the number is not cheap; nothing returns it today.
7. **Editorial gets its Write and Preview switch.** The learner page renders the editorial with `DiscussionMarkdown` (`coding-practice/learner/ProblemPane.tsx`), which can be reused as it is.
8. **File-kind tile colours in Resources:** documents (pdf, doc, docx, txt, md) sky; archives (zip, rar, 7z, tar, gz) amber; code and data (js, ts, json, html, css, py, sql, csv) green; images violet; audio and video indigo; anything else slate. Red is never a file colour.
9. **The four flow-test picks in spec §9.2.1 only check status codes**, so they would most likely still pass unchanged. They are changed anyway, as approved, so that no pick depends on the shuffle.

## Review Focus

No new automated test may be added beyond the two the owner approved, so each line is pinned by a hand-check step in the task that owns the code.

1. **Depth colours leaking out of the page or into the rail.** The rail, the inner lists and the right panels must have the same computed background and hover colours before and after; a dialog or dropdown menu opened from the page (drawn outside the page's root) must still be readable; the labs builder and the quiz builder outside the page must keep the site's own surfaces. (Task 3.)
2. **A theme other than ocean dark.** On ocean light and on two other dark themes (`rose`, `midnight`): the main button's words are readable, a card is clearly apart from the work area and from a field, tiles keep 3:1, and nothing is invisible. (Tasks 2 and 11.)
3. **Typing in a quiz question, then leaving it any way but "Done".** Click another question, click outside, pick another quiz in the switcher, open another part, close the right column: the words are saved, never lost, and a published quiz that just started its unpublished copy keeps the question in edit mode with the cursor where it was. (Task 10.)
4. **Keyboard on the new controls.** Tab reaches every button group, tile group and swatch row; arrow keys move inside it; Space or Enter picks; focus is visible on each; "All saved" and "Published" are announced once when the state changes and not on page load. (Tasks 2, 4, 5, 7, 8.)
5. **A narrow window.** Under 1200px the quiz column starts closed and status and "Publish changes" show in the part header, in exactly one place at every width; under 1024px the lab's tab strip scrolls sideways with no vertical scrollbar and no clipped tab. (Tasks 6 and 10.)

---

### Task 1: Note quizzes shuffle answer options

**Files:**

- Create: `apps/api/src/modules/quizzes/shared/stable-shuffle.ts`
- Modify: `apps/api/src/modules/quizzes/attempts/attempt.service.ts:56-71` (remove the two private functions, import them)
- Modify: `apps/api/src/modules/quizzes/notes/note-quiz.service.ts:45` (`loadNoteQuiz`)
- Modify: `apps/api/src/modules/courses/course/course.service.ts:1996-2004` (`getLessonNoteQuiz`)
- Test: `apps/api/test/flows/52-notes-quiz-and-lab.flow.test.ts`

**Interfaces:**

- Produces: `stableHash(value: string): number` and `stableShuffle<T extends { id: string }>(items: T[], seed: string): T[]`, moved unchanged. `loadNoteQuiz(db: DatabaseExecutor, quizId: string, shuffleSeed: string): Promise<NoteQuiz>`. The response shape stays `{ id, text }` per option.

- [ ] **Step 1: Write the failing flow test** after the test at line 209, named `"a learner gets a note quiz's options shuffled, the same way every time"`:

  ```ts
  const { course, learner } = await courseWithLearner();
  // Eight options: a shuffle that leaves them in saved order is 1 in 40,320.
  const texts = ["a", "b", "c", "d", "e", "f", "g", "h"];
  const created = ok(
    await admin.post<Quiz>("/v1/quizzes/complete", {
      title: "Shuffled",
      questions: [
        {
          questionType: "single_choice",
          prompt: "Pick c",
          points: 1,
          options: texts.map((text) => ({ text, isCorrect: text === "c" })),
        },
        {
          questionType: "true_false",
          prompt: "Water is wet.",
          points: 1,
          options: [
            { text: "True", isCorrect: true },
            { text: "False", isCorrect: false },
          ],
        },
      ],
    }),
    201,
  );
  const { quiz } = await publishQuiz(created.id);
  await publishNoteWithQuizzes(course, [quiz.id]);
  const first = ok(await readQuiz(learner, course, quiz.id));
  const second = ok(await readQuiz(learner, course, quiz.id));
  const order = (read: NoteQuiz) =>
    read.questions[0]!.options.map((option) => option.text);
  assert.deepEqual(order(second), order(first), "the same order on every load");
  assert.deepEqual(
    [...order(first)].sort(),
    texts,
    "every option exactly once",
  );
  assert.notDeepEqual(order(first), texts, "not the saved order");
  assert.deepEqual(
    first.questions[1]!.options.map((option) => option.text),
    ["True", "False"],
    "true or false keeps its order",
  );
  const single = first.questions[0]!;
  assert.equal(
    ok(
      await check(learner, course, quiz.id, single.id, [optionId(single, "c")]),
    ).correct,
    true,
    "an answer picked by id is graded right",
  );
  ```

- [ ] **Step 2: Run flow file 52** (Global Constraints command). Expected: the new test FAILS on "not the saved order"; every other test passes.
- [ ] **Step 3: Move `stableHash` and `stableShuffle`** to `shared/stable-shuffle.ts` as exports and import them in `attempt.service.ts`. No other change there.
- [ ] **Step 4: Shuffle in `loadNoteQuiz`.** Each question's options go through `stableShuffle(options, shuffleSeed)` unless the question's type is `true_false`. `getLessonNoteQuiz` passes `user ? `${user.id}:${quizId}` : quizId`. `checkNoteQuestion` is not touched.
- [ ] **Step 5: Run flow file 52 and `pnpm test:api`.** Expected: all PASS, with the four picks still unchanged. Write down in the report whether they passed unchanged.
- [ ] **Step 6: Apply the four approved picks.** Lines 350 and 377: `question.options[0]!.id` becomes `optionId(question, "4")`. Line 407: `old.options[0]!.id` becomes `optionId(old, "4")`. Line 413: `fresh.options[0]!.id` becomes `optionId(fresh, "4")`. Nothing else in the file changes. Run flow file 52 again. Expected: PASS.
- [ ] **Step 7: Check the reader.** Read `apps/web/src/lesson-notes/reader/NoteQuizBlock.tsx` and the components it draws options with. If an option shows a letter or number that feedback text then refers to, remove that dependency and say so in the report. If not, say "the reader shows nothing that depends on position".
- [ ] **Step 8: Hand-check lines** for the guide: a learner opens a note quiz twice and sees the same order; the order differs from the builder's; picking the right answer still says it is right.
- [ ] **Step 9: Commit:** `feat(notes): note quiz options reach learners in a stable shuffled order`.

### Task 2: Button colours and states

**Files:**

- Modify: `apps/web/src/styles/base/theme-contract.css:26-32`
- Modify: every file in `apps/web/src/styles/themes/dark/` and `apps/web/src/styles/themes/light/` (16 each), and the lesson themes in `apps/web/src/styles/features/lesson-themes.css`
- Create: `apps/web/scripts/check-button-contrast.mjs`; Modify: `apps/web/package.json` (script `check:button-contrast`)
- Modify: `apps/web/src/components/Button.tsx`
- Create: `apps/web/src/components/StateButton.tsx`
- Modify: `apps/web/src/courses/lesson-edit/LessonEditTopBar.tsx:14-15,123-149`

**Interfaces:**

- Produces (tokens, defaults in `theme-contract.css` so an unset theme looks exactly as today): `--button-primary: var(--accent)`, `--button-primary-hover: var(--accent-hover)`, `--on-button-primary: var(--on-accent)`, `--button-helper: var(--selected)`, `--button-helper-hover: color-mix(in srgb, var(--selected) 82%, var(--accent))`, `--button-helper-icon: color-mix(in srgb, var(--accent) 60%, var(--text))`, `--danger: #e5675f`.
- Produces (ocean dark, exact): `--button-primary: #4a6be0`, `--button-primary-hover: #5577ea`, `--on-button-primary: #ffffff`, `--button-helper: #2c3a52`, `--button-helper-hover: #35476a`, `--button-helper-icon: #b4c6ff`.
- Produces: `type ButtonVariant = "primary" | "quiet" | "danger" | "helper" | "dangerOutline" | "resting"` and `buttonClassName(options: { variant?: ButtonVariant; elevation?: "raised" | "flat"; className?: string }): string` exported from `Button.tsx`, for links that must look like buttons.
- Produces: `StateButton(props: { resting: boolean; busy?: boolean; activeLabel: string; restingLabel: string; busyLabel?: string; name?: string; activeVariant?: "primary" | "helper"; activeIcon: Icon; restingIcon: Icon; onClick: () => void; className?: string })`. It draws one `Button`: `variant="resting"` and `disabled` while `resting`; `disabled` with `busyLabel` while `busy`; otherwise `activeVariant` (default `"primary"`). `name`, when given, is the `aria-label` in every state. A visually hidden `role="status"` element beside it is empty on first render and says `restingLabel` once each time `resting` turns true.

- [ ] **Step 1: Write the contrast script.** `node scripts/check-button-contrast.mjs` reads every theme block (the 32 palette files and each `[data-lesson-theme]` block), resolves `--button-primary` and `--on-button-primary` (falling back to `--accent` and `--on-accent`), and exits 1 with one line per failure when the contrast is under 4.5:1. It prints the hover's contrast as a note, never a failure. `--suggest` prints, for each theme whose accent has a hue (HSL saturation of 0.15 or more), the value this rule gives: white words; the fill is the accent if white already has 4.5:1 on it, otherwise the accent mixed with black in sRGB in 2% steps until it does; the hover is the fill mixed 8% toward white on a dark theme and 8% toward black on a light one.
- [ ] **Step 2: Run it.** Expected: it runs and reports today's pairs (it may already fail on a theme; write those down).
- [ ] **Step 3: Add the default tokens** to `theme-contract.css`, the exact ocean dark values to `themes/dark/ocean.css`, and the `--suggest` values to every other theme with a hued accent. Themes without a hue get nothing (Ruling 1). A theme the script still fails gets a hand-picked value, named in the report.
- [ ] **Step 4: Run the script.** Expected: exit 0.
- [ ] **Step 5: Change `Button.tsx`.** `primary` reads `bg-(--button-primary) text-(--on-button-primary) hover:bg-(--button-primary-hover)`; its raised shadow keeps `--accent-shadow`. `helper`: `bg-(--button-helper) text-(--text) hover:bg-(--button-helper-hover) [&_svg]:text-(--button-helper-icon)`. `dangerOutline`: transparent fill, 1px border and words in `--danger`, hover fill `color-mix(in srgb, var(--danger) 12%, transparent)`. `resting`: no fill, no shadow, `text-(--text-secondary)`, `cursor-default`, and `disabled:opacity-100` so it never looks faded. `quiet` and `danger` do not change. Colour transitions take 150ms and are off under reduced motion.
- [ ] **Step 6: Build `StateButton`** as in Interfaces.
- [ ] **Step 7: Top bar.** "Preview as learner" becomes a link with `buttonClassName({ variant: "helper", elevation: "flat" })` at the same height as today; the local `QUIET_ACTION` stays for "Curriculum". "Save lesson" becomes a `StateButton`: `resting={!dirty && !isSaving}`, `busy={isSaving}`, `activeLabel="Save lesson"`, `restingLabel="All saved"`, `busyLabel="Saving…"`, `name="Save lesson"`, floppy-disk icon when active and a check icon when resting.
- [ ] **Step 8: Checks and preview loop.** In the browser: with nothing to save the top bar reads "✓ All saved" with no fill; typing in the lesson title brings the blue button back; while saving it reads "Saving…". Read the page with `read_page`: one `button` named "Save lesson" in all three states. Open one page outside the editor (the course list) and confirm main buttons are deep blue with white words. Switch to ocean light and to `rose`: words stay readable.
- [ ] **Step 9: Journeys 13 and 28** (they open the page and its top bar). Expected: PASS.
- [ ] **Step 10: Hand-check lines:** the three states of "Save lesson"; "Preview as learner" as a helper; a main button elsewhere on the site.
- [ ] **Step 11: Commit:** `feat(web): a deep blue main button, helper buttons and resting states`.

### Task 3: Depth colours, tiles and part headers

**Files:**

- Modify: `apps/web/src/components/lesson-editor/lesson-editor.css`
- Modify: `apps/web/src/courses/lesson-edit/LessonEditPage.tsx` (the portal's root, about line 154)
- Modify: `apps/web/src/lesson-notes/editor/NoteBuilderPanel.tsx` (its root)
- Modify: `apps/web/src/components/lesson-editor/SidePanel.tsx`, `InnerList.tsx`, `PartFrame.tsx`, `PartHeader.tsx`, `PartTile.tsx`, `partIdentity.ts`
- Modify: `apps/web/src/courses/lesson-edit/LessonEditSideList.tsx` (the rail's root only)
- Create: `apps/web/src/components/lesson-editor/IconTile.tsx`
- Modify: the six part files that draw a `PartHeader` (`courses/lesson-edit/parts/*.tsx`, `LessonEditWorkspace.tsx`, `coding-practice/authoring/LessonPracticePanel.tsx`, `quizzes/part/QuizPartHeader.tsx`, the notes part)

**Interfaces:**

- Produces (tokens, on `:root` in `lesson-editor.css`; the ocean dark block `:root[data-palette="ocean"]:not([data-theme="light"])` holds the exact values from Global Constraints):

  | Token                   | Formula for other dark themes                          | Ocean dark              |
  | ----------------------- | ------------------------------------------------------ | ----------------------- |
  | `--le-work`             | `color-mix(in srgb, var(--main-surface) 86.5%, #000)`  | `#1a1f27`               |
  | `--le-card`             | `color-mix(in srgb, var(--surface) 89%, #000)`         | `#232a35`               |
  | `--le-card-line`        | `color-mix(in srgb, var(--text) 7%, transparent)`      | `rgba(255,255,255,.07)` |
  | `--le-field`            | `color-mix(in srgb, var(--track) 94%, #000)`           | `#1b212a`               |
  | `--le-field-panel`      | `color-mix(in srgb, var(--canvas) 96%, #000)`          | `#161b22`               |
  | `--le-strip`            | `color-mix(in srgb, var(--surface) 84%, #000)`         | `#202733`               |
  | `--le-field-line`       | `color-mix(in srgb, var(--text) 13%, var(--le-field))` | `#2d3644`               |
  | `--le-field-line-hover` | `color-mix(in srgb, var(--text) 20%, var(--le-field))` | `#3b4759`               |
  | `--le-text-2`           | `color-mix(in srgb, var(--text) 80%, var(--muted))`    | `#cdd8ea`               |
  | `--le-text-3`           | `color-mix(in srgb, var(--text) 35%, var(--muted))`    | `#a3b3ca`               |
  | `--le-text-4`           | `var(--muted)`                                         | `#93a5c0`               |
  | `--tile-indigo`         | same in every theme                                    | `#8c9cf7`               |
  | `--tile-red`            | `var(--danger)`                                        | `#e5675f`               |

  Under `:root[data-theme="light"]` the surface tokens are the theme's own (`--le-work: var(--main-surface)`, `--le-card: var(--surface)`, `--le-field: var(--track)`, `--le-field-panel: var(--track)`, `--le-strip: var(--surface-strong)`), the lines are `color-mix(in srgb, var(--text) 14%, transparent)`, and the text levels are `--text-secondary`, `--muted`, `--muted`. `--status-changes` becomes `#fbbf24` on dark.

- Produces: three captured values on `:root`, `--le-theme-main-surface: var(--main-surface)`, `--le-theme-surface: var(--surface)`, `--le-theme-track: var(--track)`.
- Produces: class `lesson-editor-depth` (sets `--main-surface: var(--le-work); --surface: var(--le-card); --track: var(--le-field)`) and class `lesson-editor-chrome` (sets the three back to the captured values). Class `le-field` for a field on a card and `le-field-panel` for a field on a panel: fill, 1px `--le-field-line`, hover line, focus outline `--accent` plus the 3px ring.
- Produces: `type TileColour = "sky" | "slate" | "teal" | "amber" | "violet" | "green" | "indigo" | "red"`; `TILE_FILLS: Record<TileColour, string>` (full Tailwind class per colour, reading `--part-content`, `--part-description`, `--part-resources`, `--part-notes`, `--part-quiz`, `--part-practice`, `--tile-indigo`, `--tile-red`) in `partIdentity.ts`; `IconTile(props: { colour: TileColour; icon: Icon; size: "xs" | "sm" | "md" | "lg" })` with boxes of 20, 24, 32 and 40px. `PartTile` draws through `IconTile` and keeps its props.
- Produces: `PartHeader` gains `purpose: string`, drawn before `facts` on the line under the title at 13px in `--le-text-2`.

- [ ] **Step 1: Record today's chrome.** With the preview loop's page open, use `javascript_tool` to read the computed `background-color` of the rail, an inner list, a right panel, a hovered rail row and a hovered list row. Keep the values for Step 6.
- [ ] **Step 2: Add the tokens and classes** to `lesson-editor.css`. Extend the file's opening comment with the contrast of the new pairs.
- [ ] **Step 3: Apply the scopes.** `lesson-editor-depth` on the page's portal root and on `NoteBuilderPanel`'s root. `lesson-editor-chrome` on the rail's root, on `InnerList`'s root and on `SidePanel`'s `aside`.
- [ ] **Step 4: Cards and the work area.** `PartFrame` and `PartHeader` keep `bg-(--main-surface)`, which now resolves to the work colour. Cards on the page get the 1px `--le-card-line` outline: add it where the page draws its cards, not in the shared `ElevatedCard`.
- [ ] **Step 4b: Icon buttons are 34px.** `LESSON_EDITOR_ICON_BUTTON` becomes `h-8.5 w-8.5`; everything else in it stays.
- [ ] **Step 5: Build `IconTile`, refit `PartTile`, add `purpose`** and pass each part its line (exact words, spec §2.4): Content "The video, audio, image or document learners open first."; Description "What learners read under the lesson."; Resources "Files learners can download with this lesson."; Notes "What learners read beside the video."; Quiz "Check what learners understood."; Practice "Coding labs learners solve in this lesson." The counts each header shows today stay in `facts`, after the line. Status, the main button and the panel toggle sit on one line on the right, each 34 to 36px high.
- [ ] **Step 6: Checks and preview loop.** Repeat Step 1's readings: all five are identical. The work area reads `rgb(26, 31, 39)`, a card `rgb(35, 42, 53)`, a field on a card `rgb(27, 33, 42)`. Open a dropdown and a dialog from the page: both are readable. Open the labs builder and the quiz builder outside the page: their surfaces are the site's own values, unchanged. Ocean light: cards, fields and text are clearly apart.
- [ ] **Step 7: Journeys 27 and 28.** Expected: PASS.
- [ ] **Step 8: Hand-check lines:** the page no longer looks washed out; the rail looks exactly as before; each part's header says what the part is for.
- [ ] **Step 9: Commit:** `feat(lessons): depth colours, solid tiles and purpose lines on the Edit lesson page`.

### Task 4: Content settings, Description and Resources

**Files:**

- Modify: `apps/web/src/ThemedSelect.tsx`; Create: `apps/web/src/components/lesson-editor/DescribedSelect.tsx`
- Modify: `apps/web/src/courses/curriculum/LessonContentTypeSelector.tsx:100-160` (the `compact` variant)
- Modify: `apps/web/src/courses/lesson-edit/parts/LessonContentPart.tsx` (`SettingsSection` about :98, the selector at :203-210, Visibility at :223-224, Free preview at :245-251, the file rows)
- Modify: `apps/web/src/courses/CourseDescriptionEditor.tsx`; `apps/web/src/courses/lesson-edit/parts/LessonDescriptionPart.tsx`
- Modify: `apps/web/src/courses/lesson-edit/parts/LessonResourcesPart.tsx:41`; `apps/web/src/courses/lesson-resources/LessonResourceManager.tsx`

**Interfaces:**

- Consumes: `IconTile`, `TileColour`, `le-field`, `le-field-panel`, `Button` `helper` (Tasks 2 and 3).
- Produces: `DescribedSelect<T extends string>(props: { ariaLabel: string; value: T; onValueChange: (value: T) => void; options: { value: T; label: string; description?: string; tone?: "live" | "draft" | "changes" }[]; disabled?: boolean; onPanel?: boolean })`. The closed box shows the chosen label with its status dot and a small chevron chip. The open list is a raised panel that fades in over 120ms; each choice shows its label and, when it has one, its description on a second line; the chosen one is filled `--selected` with a tick. The trigger's accessible name stays `"<ariaLabel>: <label>"` and each option's name is exactly its label: the description is tied to the option with `aria-describedby` and is not part of its name. It is built on `ThemedSelect` (an optional `description` in the option's extra, plus class hooks), not a second select.
- Produces: `CourseDescriptionEditor` gains `toolsOnTop?: boolean` (default `false`, today's look). When true the formatting toolbar is always drawn, in a `--le-strip` strip above the text, the small arrow that opens it today is not drawn, and the box grows with its text.

- [ ] **Step 1: Read how `ThemedSelect` draws `extra.subtitle`** and how Base UI names an option. Decide the smallest change that gives the names in Interfaces; write it in the report.
- [ ] **Step 2: Build `DescribedSelect`.** Check with `read_page` that the open list's options are named by label only.
- [ ] **Step 3: Content type tiles.** Grep for other users of `variant="compact"`; if there is one outside the Content part, add a variant `"tiles"` instead of changing `compact`. Four tiles in two rows; each is a `radio` with today's `aria-label` (`"Doc"`, `"Doc, has content"`…), its own solid tile (colours from mock-up file 1, screen 3), its name, and a second line: "Added" with a green dot when filled, "Empty" when not. The selected tile is filled `--selected` with a 1px `--accent` outline and a tick. Arrow keys move between tiles as today.
- [ ] **Step 4: The rest of Content settings.** The panel title gets a sky tile. Visibility becomes a `DescribedSelect` (`onPanel`) with today's values and `ariaLabel`, a small eye icon beside its label, and the lines "Learners can open this lesson." and "Only staff can see it." Free preview: icon, name, one line, with the switch on the name's line. "Change video", "Add thumbnail" and their kin become `helper` buttons in sentence case.
- [ ] **Step 5: Description.** `LessonDescriptionPart` passes `toolsOnTop`.
- [ ] **Step 6: Resources.** Remove the `max-w-3xl` wrapper. In `LessonResourceManager`, change only the variant the Resources part uses (grep the other callers and leave their look alone). Empty: a tall dashed drop area with a teal tile, "Drop files here", today's limits line, and a "Choose files" helper whose label keeps its exact name. With files: a short drop strip, then one card of rows; each row has a tile coloured by kind (Ruling 8), the name, the facts a row has today, and today's actions as 34px icon buttons with `aria-label`s. No date.
- [ ] **Step 7: Checks and preview loop** against mock-up file 1, screen 3, and file 5 for Description. Keyboard: Tab into the tiles, arrows move, focus shows.
- [ ] **Step 8: Journey 13** (and journey 29 if it exists on this branch). Expected: PASS.
- [ ] **Step 9: Hand-check lines:** pick each content type; change visibility with the new dropdown; write a description with the tools on top; drop a file on Resources, empty and full.
- [ ] **Step 10: Commit:** `feat(lessons): roomier content settings, visible description tools, full-width resources`.

### Task 5: Notes cards, header and the "This note" panel

**Files:**

- Modify: `apps/web/src/lesson-notes/editor/NoteLinkCards.tsx` (`CardFrame` :48, the label at :71, `QuizCardBody` :106, the link at :146, `LabCardBody` :160, the link at :193)
- Modify: `apps/web/src/lesson-notes/editor/NotePanel.tsx` (panel :128-130, `NoteStateWord` :51, `PublishNoteButton` :60-75, Save :143-148, Preview :157, more actions :162-169, the Block and Outline tabs :195-196)
- Modify: `apps/web/src/lesson-notes/editor/NotesPageLayout.tsx:88` and `NoteActionsPill.tsx` (the pill goes), and the notes part's `PartHeader`
- Modify: `apps/web/src/lesson-notes/editor/settings/fields.tsx:144` (`ColorSelect`), `settings/OutlineSettings.tsx`
- Create: `apps/web/src/components/lesson-editor/SwatchRow.tsx`, `NumberTile.tsx`
- Modify: `apps/web/src/components/lesson-editor/SidePanel.tsx` (optional title tile)

**Interfaces:**

- Consumes: `IconTile`, `StateButton`, `Button` `helper`, `StatusWord`.
- Produces: `SidePanel` gains `tile?: { colour: TileColour; icon: Icon }`, drawn before the title.
- Produces: `NumberTile(props: { n: number; selected?: boolean; size?: "sm" | "md" })`: 24 or 32px, `bg-(--surface-strong)` with `--text-secondary`, or `bg-(--button-primary)` with `--on-button-primary` when selected.
- Produces: `SwatchRow<T extends string>(props: { label: string; value: T | null; onChange: (value: T | null) => void; options: { value: T; name: string; fill: string }[] })`: a `radiogroup` named by `label`; the first swatch is "None" (a ring with a slash); each swatch is a 26px `radio` named by `name`; the chosen one has a 2px `--accent` outline.

- [ ] **Step 1: Before removing the pill,** grep `apps/web/tests/journeys` for the names it carries today (its "Publish note", its panel button). A journey that reaches a control through the pill is a STOP: report it. Journeys that use `notesButton` are scoped to the "This note" region and are not affected.
- [ ] **Step 2: Note cards.** Quiz card: violet tile with the list-checks icon; lab card: green tile with the code icon. The card's fill is `color-mix(in srgb, <its part colour> 7%, var(--surface))` with a 1px outline of the same colour at 35%. The label is no longer upper case: a small coloured "Check yourself" or "Lab". Second line: the facts, then a `StatusWord`. "Open in quiz builder" becomes a helper button "Edit quiz" with a pencil icon; "Open in Practice" becomes a helper button with an arrow icon. Their click handlers do not change.
- [ ] **Step 3: Header.** The notes part's `PartHeader` shows, on the right, the status word, a "Publish note" main button and the panel toggle, all the same height. Remove `NoteActionsPill` and its mount.
- [ ] **Step 4: Panel.** Title with an amber tile. Then the status line; "Publish note" as the main button, full width; then a row with the Save `StateButton` (`name="Save"`, `activeLabel="Save"`, `restingLabel="All saved"`, `activeVariant="helper"`), "Preview" and the "⋯" menu as helpers. Block and Outline become a two-way switch with icons, keeping today's roles and names. The Block tab opens with a tile, the block's name and "The block your cursor is in."
- [ ] **Step 5: Block colour.** `ColorSelect` draws a `SwatchRow` over `NOTE_COLORS` (None first), keeping its props, so Text, List and Callout settings pick it up.
- [ ] **Step 6: Outline.** Same rows as today, restyled: a `NumberTile` for each idea, and the violet quiz icon or green practice icon wherever it lists a quiz or lab today. No new rows.
- [ ] **Step 7: Checks and preview loop** against mock-up file 1, screen 2 ("New"). The note's writing surface is unchanged.
- [ ] **Step 8: Journeys 19, 24, 25 and 27.** Expected: PASS.
- [ ] **Step 9: Hand-check lines:** the two cards; "Publish note" from the header with the panel closed and from the panel; pick a block colour by swatch; the outline.
- [ ] **Step 10: Commit:** `feat(notes): calmer quiz and lab cards, a one-line header and a clearer note panel`.

### Task 6: Practice, the list, the lab header and the tabs

**Files:**

- Modify: `apps/web/src/components/lesson-editor/InnerListItem.tsx`
- Modify: `apps/web/src/coding-practice/authoring/labPageParts.tsx` (`LabStatus` :14-24, `renderLabHeading` :51, `LabListItem` :83)
- Modify: `apps/web/src/coding-practice/authoring/LessonPracticePanel.tsx` (`LabPlacementSwitch` :57-95, "New lab" :277-284, the list :356-364, the "Choose a lab" area :557-564)
- Modify: `apps/web/src/coding-practice/shared/ui.tsx:33` (`PanelTabs`)
- Modify: `apps/web/src/coding-practice/authoring/ExerciseWorkbench.tsx` (`SaveBadge` :73-81, `TryIt` :92-126 (its run button only), the header :430-485, the tabs :541-554, the tab panel)
- Modify: `apps/web/src/courses/lesson-edit/parts/LessonQuizPart.tsx:237-260` (its two `InnerListItem` rows move to the new props until Task 10 replaces the list)
- Create: `apps/web/src/components/lesson-editor/SectionBar.tsx`

**Interfaces:**

- Consumes: `NumberTile`, `IconTile`, `StateButton`, `Button` `helper`.
- Produces: `InnerListItem(props: { number: number; title: string; line: ReactNode; status?: { tone: "live" | "draft" | "changes"; label: string }; selected: boolean; onSelect: () => void })`. Three columns: number tile, title, status dot at the far right (the label is visually hidden text beside the dot). `line` is the plain second line. Selected: `--selected` fill and a selected `NumberTile`. In the strip only the number shows, as today.
- Produces: `PanelTab<T>` gains `tile?: { colour: TileColour; icon: Icon }` and `count?: number`; `PanelTabs` gains `look?: "underline" | "rail"` (default `"underline"`, today's look, which the learner side keeps). `"rail"`: each tab is a pill with a 20px tile and its name; the open tab is filled `--selected`; no underline; the count is an `aria-hidden` chip, so the tab's name stays exactly its label; the strip scrolls sideways with `overflow-y: hidden`.
- Produces: `SectionBar(props: { colour: TileColour; icon: Icon; title: string; purpose: ReactNode; trailing?: ReactNode })`: a 32px tile, the title at 15px, the purpose at 13.5px in `--le-text-2`, then a hairline.

- [ ] **Step 1: Lab rows (version K).** `LabListItem` passes `line`: "Function · Easy" in plain words, plus "· Only in notes" in amber when it applies, and `status` from `LabStatus`. The green level pill leaves the row. If `SolidPill` has no user left, delete it and its tokens.
- [ ] **Step 1b: Quiz rows.** `LessonQuizPart`'s two rows pass the same props: `line` is today's facts in plain words, `status` from the quiz's state.
- [ ] **Step 2: The first lab opens by itself.** When the list has labs, none is chosen and nothing is being created, `LessonPracticePanel` opens the first lab. The "Choose a lab" area is no longer drawn; the no-labs state keeps today's words.
- [ ] **Step 3: Lab header.** Title, then today's facts line. On the right: the save state as plain text ("✓ All changes saved", or today's saving and error words); "Try as student" and "Check tests" as helpers; then a `StateButton` with `resting={!isDraft}`, `busy={checking}`, `activeLabel={`Publish version ${n}`}`, `restingLabel="Published"`, and no `name`.
- [ ] **Step 3b: "Run all tests"** in Try it becomes a `helper` button with a green play icon if it is not one already. Nothing else in Try it changes: the owner called it polished.
- [ ] **Step 4: "Show in the lesson's lab list"** becomes a card: green tile, the name, its line, the switch. Its accessible name does not change.
- [ ] **Step 5: Tabs.** `ExerciseWorkbench` passes `look="rail"` with the tiles from spec §2.10's table (Problem sky article; Starter code teal code; Answer green key; Tests violet test-tube; Hints amber lightbulb; Editorial indigo book-open-text; Settings slate sliders-horizontal) and counts for Tests and Hints.
- [ ] **Step 6: A bar on each tab** except Settings, with the tab's tile, its name and its purpose line (exact words, spec §2.10). The Tests line names the lab's own function; for a lab kind without one function, keep today's help text for that kind. The tab body fades and rises 3px in 180ms on change, off under reduced motion.
- [ ] **Step 7: Checks and preview loop** against mock-up file 1, screen 1, and file 4 (version K). Narrow the window to 1000px: the tab strip scrolls sideways, no vertical scrollbar. Open the labs builder outside the page: the new tabs and bars show there, on the site's own surfaces.
- [ ] **Step 8: Journeys 24, 26 and 27.** Expected: PASS.
- [ ] **Step 9: Hand-check lines:** the list rows; the first lab opening; each tab's bar; the three header buttons; "Published" as quiet text.
- [ ] **Step 10: Commit:** `feat(practice): roomier lab rows, rail-like tabs and a purpose line on every tab`.

### Task 7: Practice, the six tab bodies

**Files:**

- Modify: `apps/web/src/coding-practice/authoring/ExerciseWorkbench.tsx` (statement :562, `FilesEditor` :572 and :618, `AnswerTab` :626, `CasesTable` :632, `HintsEditor` :679, Editorial :685)
- Modify: `apps/web/src/coding-practice/authoring/FilesEditor.tsx`, `AnswerTab.tsx`, `CasesTable.tsx`, `ExtrasEditors.tsx` (`HintsEditor` :21)
- Create: `apps/web/src/components/lesson-editor/OutlinedItem.tsx`, `ChoiceButtons.tsx`, `Stepper.tsx`
- Create: `apps/web/src/coding-practice/shared/PracticeMarkdown.tsx`; Modify: `apps/web/src/coding-practice/learner/ProblemPane.tsx:43-46` (import it; no change in what it draws)

**Interfaces:**

- Consumes: `NumberTile`, `SectionBar`, `le-field`, `CourseDescriptionEditor` `toolsOnTop`, `Button` `helper`.
- Produces: `OutlinedItem(props: { number: number; title: ReactNode; trailing?: ReactNode; children: ReactNode })`: a 1px `--le-field-line` block with a `NumberTile`, a title line and its body.
- Produces: `ChoiceButtons<T extends string>(props: { label: string; value: T; onChange: (value: T) => void; options: { value: T; label: string; dot?: "green" | "amber" | "red" }[]; disabled?: boolean })`: a `radiogroup` named by `label`; the chosen `radio` is filled `--selected` with a 1px `--accent` outline; arrow keys move.
- Produces: `Stepper(props: { label: string; value: number; min: number; max: number; onChange: (value: number) => void })`: minus button, a number field named by `label`, plus button; values are clamped.
- Produces: `PracticeMarkdown(props: { text: string; label: string })`, moved from `ProblemPane`'s private `Markdown`.

- [ ] **Step 1: Problem.** The statement editor passes `toolsOnTop`; its counter stays on the right. Its field keeps the name "Problem statement".
- [ ] **Step 2: Starter code and Answer.** The two fields get small icons; "File with the function" becomes a `DescribedSelect` with its accessible name unchanged. The code box uses `--le-field` (never darker), with a file tab strip in `--le-strip`; the open file's tab has a thin coloured line above it. The Answer tab uses the same box; its notice becomes a plain grey strip with a green lock icon and the words "Write it here, not in the starter code. Your tests must pass on it and fail on the starter code."
- [ ] **Step 3: Tests.** One help line: "Write arguments as JSON, separated by commas. With no tests, learners just run their code and mark it done." Each test is an `OutlinedItem`: number, name, a "Hidden" switch with an eye-slash icon, a delete icon button; then Arguments, Expected and Compare. Compare is `ChoiceButtons` with today's two values and words, "Exactly" and "Number ±0.000001", named `Test N comparison`. Every field keeps its `aria-label`. "Add a test" is a helper.
- [ ] **Step 4: Hints.** Each hint is an `OutlinedItem`: number, the hint's text field, a `Stepper` named as today (`Hint N: failed submits before it opens`) beside the words "Opens after … failed submits", and a delete icon button. No drag handle, no title line. With no hints: the lightbulb, one line and an "Add a hint" helper.
- [ ] **Step 5: Editorial.** A plain grey strip says when learners can open it, from the lab's rule (for example "Learners can open it **after 3 failed submits, or a pass**."), with a "Change in Settings" link that opens the Settings tab. Under it a two-way Write and Preview switch (`ChoiceButtons`); Write shows the editor with `toolsOnTop`; Preview shows `PracticeMarkdown` over the same text.
- [ ] **Step 6: Checks and preview loop** against mock-up file 1, screen 1, tab by tab. Keyboard through a test row and a hint row.
- [ ] **Step 7: Journeys 24, 26 and 27.** Expected: PASS.
- [ ] **Step 8: Hand-check lines:** one per tab, including "the code box is not black" and the editorial's preview.
- [ ] **Step 9: Commit:** `feat(practice): clearer problem, code, tests, hints and editorial tabs`.

### Task 8: Practice, the Settings tab

**Files:**

- Modify: `apps/web/src/coding-practice/authoring/ExerciseWorkbench.tsx:702-826` (the `details` tab)
- Modify: `apps/web/src/coding-practice/authoring/PracticeFormatFields.tsx`, `ExtrasEditors.tsx` (`MocksEditor` :155)
- Create: `apps/web/src/components/lesson-editor/SettingRow.tsx`, `TopicChips.tsx`

**Interfaces:**

- Consumes: `SectionBar`, `ChoiceButtons`, `Stepper`, `DescribedSelect`, `Button` `helper` and `dangerOutline`, `SettingsToggle` (`settings/SettingsControls.tsx`).
- Produces: `SettingRow(props: { name: string; reason: string; controlId?: string; children: ReactNode })`: the name and its reason (in `--le-text-3`) on the left, the control on the right, a hairline between rows; under 640px the control drops below. The name is the control's label (`htmlFor={controlId}`, or the group's `label`).
- Produces: `TopicChips(props: { label: string; value: string; onChange: (value: string) => void; max: number; maxLength: number })`: chips over today's comma-separated string (same data, 8 topics, 40 characters each); Enter or comma adds, Backspace on an empty field removes the last, each chip has a remove button named "Remove <topic>".

- [ ] **Step 1: Lay out the six groups** from spec §2.10's table, stacked, each opening with a `SectionBar` (tile, name, purpose line) and holding `SettingRow`s with the reasons written there, word for word. About this lab: Title, Difficulty (`ChoiceButtons` Easy, Medium, Hard with green, amber and red dots), Minutes it takes, Topics (`TopicChips`). How it runs: Format (`ChoiceButtons` "Practice", "Machine coding round (timed)"; the time limit shows for the timed round, as today). Editorial and answer: "Learners can open them" (`DescribedSelect`, today's four choices, a one-line description each) and "Failed submits first" (`Stepper`, shown when today's field shows). Help for learners: two switches in place of the two checkboxes. Network requests: `MocksEditor`, with "Add a route" as a helper and its method dropdown as a `DescribedSelect` (names unchanged). Delete this lab: red tile; "Delete lab" as `dangerOutline`; the confirm step keeps today's flow with the words "Delete this lab?".
- [ ] **Step 2: No setting is added or removed and none changes what it saves.** Compare the `change({...})` calls before and after: the same keys, the same value types.
- [ ] **Step 3: Checks and preview loop** against mock-up file 1, screen 1, Settings. Rows sit on the tab's card with hairlines; no box inside a box.
- [ ] **Step 4: Journeys 24, 26 and 27.** Expected: PASS.
- [ ] **Step 5: Hand-check lines:** change each setting once, reload, and see it kept; delete a lab through the confirm step.
- [ ] **Step 6: Commit:** `feat(practice): one setting per line with its reason, in six named groups`.

### Task 9: Split the quiz builder file (no change in behaviour)

**Files:**

- Modify: `apps/web/src/quizzes/QuizAuthoringPanel.tsx` (4,017 lines; it ends as the entry only)
- Create, all under `apps/web/src/quizzes/authoring/`: `quizAuthoringModel.ts`, `AutoSaveIndicator.tsx`, `useQuizAuthoring.ts`, `PublishChangesButton.tsx`, `QuizRules.tsx`, `QuestionEditor.tsx`, `QuizPartLook.tsx`, `QuizClassicLook.tsx`

**Interfaces:**

- Produces: `QuizAuthoringPanel` keeps its export, its props (now also exported as `QuizAuthoringProps`) and `export type { QuizUsedIn }`, so its four importers do not change.
- Produces: `quizAuthoringModel.ts` holds the file's types and pure functions (today's lines 165 to 420: `OptionDraft`, `EditableQuestion`, `QuestionSaveExtra`, `QuestionSave`, `SavedQuestion`, `NOTE_QUESTION_TYPES`, `optionsForNewQuestion`, `questionSavePayload`, `withEditableQuestions`, `initialOptions`, `getQuestionTypeMeta`, `stripHtml`, `describeQuizIssue`, `quizErrorMessage`, `toDateTimeLocal`).
- Produces: `useQuizAuthoring(props: QuizAuthoringProps)` holds every state, query, mutation, effect and handler of today's component body (lines 420 to 1967), and `export type QuizAuthoring = ReturnType<typeof useQuizAuthoring>`.
- Produces: `PublishChangesButton` (from `renderPublishChangesButton`, :1968), `QuizDeliveryRules` and `QuizMoreRules` (`{ authoring: QuizAuthoring; compact: boolean }`, from :2077 and :2156), `QuestionEditor` (`{ authoring: QuizAuthoring; question: EditableQuestion; embedded: boolean }`, from :2263), `QuizPartLook` and `QuizClassicLook` (`{ authoring: QuizAuthoring }`, from :2835 and :3189).

- [ ] **Step 1: Run journeys 17, 24 and 27 and flow file 52 first** and keep the result as the baseline.
- [ ] **Step 2: Move, do not rewrite.** Cut each piece to its file and replace closure reads with `authoring.<name>`. No renamed state, no changed effect order, no changed JSX, no changed class. The `active` prop, the snapshot guard and the rest of the stale-copy fix from 4e62ca12 move with the hook, untouched.
- [ ] **Step 3: Checks.** Typecheck and eslint pass. `QuizAuthoringPanel.tsx` is under 150 lines; no new file but `useQuizAuthoring.ts` is over 900. If the hook separates cleanly into details, questions and publishing hooks without sharing a mutable ref, split it; if not, leave it whole and say why in the report.
- [ ] **Step 4: Journeys 05, 17, 24 and 27, and the preview loop** on the Quiz part, on a note's "Edit quiz here" and on the quiz builder page. Expected: the same results as Step 1, and every screen looks as before.
- [ ] **Step 5: Commit:** `refactor(quizzes): split the quiz builder into a hook and small views`.

### Task 10: The Quiz reading sheet

**Files:**

- Create: `apps/web/src/quizzes/part/QuizReadingSheet.tsx`, `apps/web/src/quizzes/part/QuizSwitcher.tsx`
- Modify: `apps/web/src/quizzes/authoring/QuizPartLook.tsx`, `QuestionEditor.tsx`
- Modify: `apps/web/src/quizzes/part/QuizPartHeader.tsx`, `QuizSettingsBody.tsx`, `AddQuestionChoices.tsx`, `QuizDetailsFold.tsx`; Delete: `apps/web/src/quizzes/part/QuizQuestionRows.tsx` once nothing imports it
- Modify: `apps/web/src/quizzes/QuizAuthoringPanel.tsx` (one new prop)
- Modify: `apps/web/src/courses/lesson-edit/parts/LessonQuizPart.tsx` ("New quiz" :206-214, the inner list :228-273, the panel :330-342)
- Modify: `apps/web/src/lesson-notes/editor/NoteBuilderPanel.tsx:128`, `NoteLinkCards.tsx` (nothing but what "Edit quiz" opens, if it differs today)
- Test: `apps/web/tests/journeys/27-lesson-edit-page.spec.ts`

**Interfaces:**

- Consumes: `QuizAuthoring`, `QuestionEditor` (Task 9); `InnerListItem`, `NumberTile`, `DescribedSelect`, `StateButton`, `Button` variants.
- Produces: `QuizAuthoringProps` gains `settingsOpen?: boolean` (default `true`): false means the right column is closed or absent, so status and the publish button are drawn in the sheet's header instead.
- Produces: `QuizReadingSheet(props: { questions: SheetQuestion[]; editingId: string | null; canEdit: boolean; shuffled: boolean; onEdit: (id: string) => void; onLeaveEdit: () => void; editor: ReactNode })`, with `type SheetQuestion = { id: string; number: number; prompt: string; questionType: QuizQuestionType; points: number; options: { id: string; text: string; isCorrect: boolean }[]; acceptedAnswers: string[] }`.
- Produces: `QuizSwitcher(props: { quizzes: { id: string; title: string; status: { tone: "live" | "draft" | "changes"; label: string }; line: string }[]; currentId: string | null; onSelect: (id: string) => void; onNew: () => void; canCreate: boolean })`.

- [ ] **Step 1: Write the new journey case** in file 27 (approved, spec §9.3.2), named `"staff change a quiz's right answer on the Quiz part, and a learner who picks it is told it is right"`. Build a published two-option quiz and a published note that holds it, through the control server, as the stale-copy case does. As admin on `?part=quiz`: open question 1 for editing, use the control named "Mark option 2 as correct", press "Done editing question", press "Publish changes". As the learner on the lesson: open the note, pick the second option's text, check it, and expect the reader's "right answer" words (take the exact words and the learner steps from the first test in this file). Use only role, label and text locators.
- [ ] **Step 2: Run it against today's page.** Expected: PASS or FAIL is written down either way. This journey guards behaviour the sheet must keep, so a pass here is the baseline, not a problem.
- [ ] **Step 3: The sheet.** Every question is drawn open to read: a `NumberTile`, its words, its kind and points in `--le-text-4`, and all its options with the right ones in green with a tick. A question with no right answer shows an amber line, "No right answer marked yet". A short-answer question lists its accepted answers. Clicking a question (a real `button` over its reading view, named by its words) puts it in edit mode; one question is in edit mode at a time; entering edit mode on another first saves the open one through today's handler. "Done" (accessible name "Done editing question") and a click outside the question both leave edit mode. The sheet uses the full reading width of the work area on a card.
- [ ] **Step 4: Edit mode.** `QuestionEditor` in the sheet shows the fields, "Add explanation", "Delete" (`dangerOutline`) and "Done". The control "Mark option N as correct" becomes the leading part of each option row (at least 36px wide, the row's full height), and the row turns green when it is right; the text field "Option N" still takes typing. Under the options, one line: "Click an option to make it the right answer. Order does not matter: learners see the options shuffled." when `shuffled` is true (`forNote`, or the lesson quiz's "Shuffle answer options" setting is on), otherwise "Click an option to make it the right answer. Learners see the options in this order."
- [ ] **Step 5: Starting the unpublished copy must not fold the question.** When the first edit on a published quiz starts the copy, the question stays in edit mode with the cursor where it was (spec §8.2). Keep the snapshot guard and `active` exactly as they are.
- [ ] **Step 6: Add a question and Quiz details.** One "Add a question" row at the bottom of the sheet with the kinds as helper buttons (no Short answer for a note quiz, as built); the AI writer stays where it is offered today. "Quiz details" opens from a link at the top of the sheet.
- [ ] **Step 7: The switcher.** In `LessonQuizPart`, the inner list is replaced by a `QuizSwitcher` above the sheet: a button showing the current quiz's name with a chevron, and a "New quiz" helper beside it. Its list is a non-modal popover of `InnerListItem` rows that closes on a press outside and never blocks a click outside it. The part opens on the lesson's quiz, or the one opened last on this visit when there are several. The `veolms-lesson-edit-list-quiz` key is no longer read or written, and the header's "Quiz list" button goes.
- [ ] **Step 8: The right column.** `QuizSettingsBody` draws four headed blocks, in this order: "Where it stands" (status, "Preview" as a helper, the publish `StateButton` named "Publish changes"), "Who sees it" (Visibility as a `DescribedSelect` named "Quiz visibility" with options "Published" and "Draft (Hidden)", Free preview, and "Learners see the quiz only while it is published."), "How it runs" (today's Delivery settings and the rest of that section), "Where it is used". Only settings that exist today are shown. `LessonQuizPart` passes `settingsOpen` from its panel state; while it is false the header draws the status and the publish button, and the column's block does not. In `NoteBuilderPanel` there is no column, so `settingsOpen={false}` and there is no switcher; Visibility stays where that panel has it today, as a `DescribedSelect`.
- [ ] **Step 9: Run journey 27.** The new case passes. If the stale-copy case fails only at its "open it again" step, change that one step to fit (approved, spec §9.2.2) and keep its last check. Any other failing step in any existing case is a STOP: report the step and wait.
- [ ] **Step 10: Checks and preview loop** against `2-quiz-layouts.html`, layout 1. Then Review Focus 3 and 5 by hand: type in a question and leave it each of the five ways; resize across 1200px and count the "Publish changes" buttons with `find` (always exactly one).
- [ ] **Step 11: Journeys 05, 17 and 24.** Expected: 17 and 24 PASS; 05 fails only at its known line.
- [ ] **Step 12: Hand-check lines:** read a quiz top to bottom; click a question, change the right answer, Done; add a question; switch quiz; publish from the column and, with the column closed, from the header; "Edit quiz" from a note.
- [ ] **Step 13: Commit:** `feat(quizzes): a reading sheet for the Quiz part, with settings on the right`.

### Task 11: Every theme, motion and a last sweep

**Files:**

- Modify: `apps/web/src/components/lesson-editor/lesson-editor.css` and theme files, only where a check below fails
- Modify: any file from Tasks 2 to 10 that a check below fails

- [ ] **Step 1: Themes.** On the preview page, switch through ocean light, `rose` dark, `midnight` dark and one more light theme. On each, open all six parts. Fix by token (never by a hard-coded colour in a component) anything where a card is not clearly apart from the work area or a field, text is under 4.5:1, or a tile is under 3:1 against what it sits on. Run `pnpm --filter @veolms/web check:button-contrast`. Expected: exit 0.
- [ ] **Step 2: Reduced motion.** With reduced motion emulated, change a tab, open a dropdown and hover a button: nothing fades or moves.
- [ ] **Step 3: Sweep for leftovers.** Grep the files this plan touched for upper-case label classes (`uppercase`), Title Case button words, `text-rose` or pink tints, hex colours written in a component, near-black fills, and a primary button beside another primary button. Fix what is this plan's.
- [ ] **Step 4: Web Interface Guidelines.** Fetch `https://raw.githubusercontent.com/vercel-labs/web-interface-guidelines/main/command.md` and check the new shared pieces against it (`components/lesson-editor/*`, `StateButton.tsx`, `quizzes/part/*`). Fix real findings; sentence case on buttons stays (spec §10.11).
- [ ] **Step 5: Old Safari.** `pnpm --filter @veolms/web check:old-safari`. Expected: PASS.
- [ ] **Step 6: Commit:** `fix(lessons): theme, motion and accessibility fixes from the polish sweep` (skip the commit when nothing changed, and say so).

### Task 12: Branches, the full run, the hand-check app and the guide

This task is the controller's, not a subagent's.

- [ ] **Step 1: The full run on `feat/lesson-edit-page`.** `pnpm test:api`; `pnpm --filter @veolms/video-player test`; `pnpm test:image-editor`; all flow tests (private flow database, `OPENAI_API_KEY` unset); journeys 04, 05, 07, 12, 13, 19, 24, 25, 26, 27, 28. Expected: all PASS except journey 05's known line. A new failure is diagnosed (app or test), reported, and never fixed by bending the test.
- [ ] **Step 2: Rebase the card branch.** In `.worktrees/curriculum-card-cleanup`: if `git status --porcelain` prints anything but the untracked `.superpowers/` folder, STOP and report. Otherwise `git rebase feat/lesson-edit-page`. Then typecheck, journeys 18 and 28 (and 29 if the branch has it) there, and a look at the curriculum card: only its button colours changed.
- [ ] **Step 3: Rebuild the hand-check branch.** The branch is local only and its preview-loop merges are throwaway. In `.worktrees/lesson-edit-check`: if `git status --porcelain` prints anything tracked, STOP and report. Keep a backup with `git branch local/lesson-edit-check-before-polish`, then `git reset --hard feat/curriculum-card-cleanup` and `git cherry-pick 394b8864 9b11246e b6f363e6` (the one-click sign-in link, the local admin row, the hand-check app). A conflict is resolved toward the polish branch's code and named in the report. Never push this branch or its backup.
- [ ] **Step 4: Restart the hand-check app** on ports 43960, 4440, 4530 and 4531 only, and re-seed its private databases if a migration changed (none is expected). Open the page and walk the guide once.
- [ ] **Step 5: Write the guide** `reports/manual-checks/lesson-editor-polish.md` in the owner's checkout from the tasks' hand-check lines: plain words, one numbered step per thing to look at, the address to open, how to sign in with the local sign-in, and what "right" looks like. It covers ocean dark in full, and ocean light plus one other dark theme for "nothing is broken".
- [ ] **Step 6: Report** to the owner: the branch tips, what the full run showed, the rulings above, and that nothing is pushed.
