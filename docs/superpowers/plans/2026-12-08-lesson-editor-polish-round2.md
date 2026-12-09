# Lesson editor polish, round 2 — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the owner-approved round-2 polish of the Edit lesson page (asks A to L): one dropdown look, a Video card, tidy Quiz settings, no wrapping labels, a cleaner question editor without stars, glowing categories, resizable and closable right panels, a calm "Add a quiz" window and a quiz overview with live hints.

**Architecture:** Web-only except for the AI question writer. The server keeps the `importance` column and still accepts and returns it; the web stops showing and sending stars; the AI stops asking for them. Shared parts (Button, Checkbox, list row, confirm frame, a new Notice) change once and reach other pages as listed in `AFFECTED-PAGES.md`. A new right-edge resize hook serves both right panels.

**Tech Stack:** React Router, TanStack Query, Tailwind v4 (`bg-(--token)` syntax), `motion/react`, Phosphor icons (one import per icon), Base UI (`Dialog`, `ThemedSelect` under `DescribedSelect`), Fastify (API), `node --test` (API unit and flow tests), Playwright (journeys).

**Spec:** `docs/superpowers/specs/2026-12-08-lesson-editor-polish-round2-design.md` (binding, including §9). Visual truth: `docs/superpowers/specs/2026-12-08-lesson-editor-polish-round2/review.html` (before and after for every ask). Test edits: `TESTS.md` in the same folder. Other pages touched: `AFFECTED-PAGES.md` there.

## Global Constraints

- **Branch.** Every task commits on `feat/lesson-edit-page` (worktree `.worktrees/lesson-edit-page`). Never commit to `dev` or `development`; never push. `docs/superpowers/` is in `.git/info/exclude`, so files there are added with `git add -f`.
- **Repo rules.** `AGENTS.md`, `apps/web/AGENTS.md`, `apps/api/AGENTS.md`. No contract change in `@veolms/contracts`.
- **Tests (owner approved on 2026-12-08, "Yes, approve both").** Allowed edits are exactly those in `TESTS.md`: two tests in `quiz-ai.convert.test.ts`; journey 17 lines 7, 149 (comments) and the `importance:` lines 45, 57, 69. New tests: those listed in each task below. Any other change to an existing test: stop and ask the owner. Never skip, loosen or delete a test to get a green run. No frontend unit tests.
- **Names journeys use must stay exactly as they are** (role and accessible name): dialog "Edit quiz"; buttons "Done" (exact), "Edit quiz here", "Done editing question", "New quiz", "Publish changes", "Upload video" (exact); the dropdown "Quiz visibility: Draft (Hidden)" / "Quiz visibility: Published" with options "Published" and "Draft (Hidden)"; radios starting "Video", read "Video, has content" when filled; label "Choose a video file"; region "Lesson video player…"; the navigation "Lesson parts". On the curriculum card (not the Edit lesson page) the strings "Change Video", "Add Thumbnail", "Change Thumbnail", "Remove video from lesson" stay: change only the `onLessonPage` branches.
- **Every icon that exists today stays.** "Publish changes" keeps `UploadSimpleIcon`. Boards that draw fewer icons are not a request to remove any.
- **Tokens (ocean dark).** Work `#1a1f27`; card `#232a35`; field on card `#1b212a`; field on panel `#161b22`; strip/panel `#202733`; line `#2d3644`, hover line `#3b4759`; text `#cdd8ea`, secondary `#a3b3ca`, caption `#93a5c0`; accent `#7193ff`; selected `#293b58`; danger `#e5675f`; success `#4ade80`. Use existing `--le-*` tokens in `components/lesson-editor/lesson-editor.css`; add a token there rather than hard-coding hex in a component.
- **Tiles.** Solid fill, glyph `--part-glyph`. Use `IconTile({colour, icon, size})` from `components/lesson-editor/IconTile.tsx` with `TileColour` from `partIdentity.ts`. Mapping from the boards: Video sky; Thumbnail teal; Quiz settings, Question details, Add a quiz, quiz part header violet; Additional settings indigo; Explanation amber.
- **Category glow (only here).** Must know (`core`): text `#ffc56a`, bar `#ffa53d`, glow strength 0.40, 3 bars. Important: text `#cdb6ff`, bar `#ad8bff`, 0.32, 2 bars. Extra practice (`optional`): text `#7cf0c4`, bar `#34e0a1`, 0.24, 1 bar. Glow appears only on the category control, learner category chips, and on board L's summary icons, active question tile and right answer. Nothing else glows. "Ready to watch" never glows.
- **Accessibility.** Every control keeps a label and a visible `:focus-visible` outline. Toggles carry `aria-expanded` and `aria-controls`. The category control stays a `radiogroup` with arrow keys. Decorative icons `aria-hidden="true"`. Text contrast at least 4.5:1.
- **Motion.** Only `opacity` and `transform` move (panel width changes are instant while dragging). Panels slide in 0.25 s and out a little faster; the Additional settings body fades and rises about 180 ms. All motion is off under `prefers-reduced-motion: reduce` (`useReducedMotion` from `motion/react`, or the CSS media query).
- **Checks for every web task.** From the repo root: `pnpm --filter @veolms/web typecheck`; `pnpm exec eslint <touched files>`; `pnpm exec prettier --check <touched files>`.
- **API checks.** `pnpm test:api`. One flow file, from `apps/api`: `env -u OPENAI_API_KEY FLOW_TEST_DATABASE_URL=postgresql://veolms:veolms@localhost:5433/veolms_flow_lessonpage_test sh -c 'node test/flows/setup/prepare-database.ts && node --test --test-concurrency=1 test/flows/<file>'`. Private test databases only; never migrate or seed the main `veolms` database.
- **Journeys.** Run only when ports 43917, 4100, 4190 and 4191 are all free (`netstat -ano | grep -E ':(43917|4100|4190|4191) '` prints nothing); otherwise report "journeys not run: port busy" and name the port. From `apps/web`: `JOURNEY_TEST_DATABASE_URL=postgresql://veolms:veolms@localhost:5433/veolms_e2e_lessonpage_test pnpm exec playwright test tests/journeys/<file>`. Journey 05 already fails at line 156; report it, do not fix it.
- **Preview loop for every web task.** After the commit, in `.worktrees/lesson-edit-check` run `git merge --no-edit feat/lesson-edit-page` (local branch, never pushed). The hand-check app at `http://lessonpage.localhost:43960` reloads by itself. Compare with `review.html` at about 1500px wide. Only ports 43960, 4440, 4530 and 4531 may be restarted. Never touch 43950, 43970, 43980, 43990, 4400, 4420, 4491, 4510, 4511.
- **Hand check.** Each task adds its steps, in plain words, to `reports/manual-checks/lesson-editor-polish-round2.md` in the owner's checkout (local only, never committed).
- **Reports.** Every task report says "memory suite: not run (does not exist in this repo)". Never print keys, codes or cookies.
- **Commit trailer:** `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Rulings made while planning

The file map found three spec premises that differ from the code. These are the planner's calls; the closing report lists them.

1. **Shuffle default.** The server already defaults `shuffle_options` to true; only `shuffle_questions` defaults to false (`assignment.service.ts:153`). Per spec §9.1 the server stays as is. The web flips its new-quiz state default for shuffle questions (`useQuizAuthoring.ts:229`, `useState(false)` to `useState(true)`). The assignment that loads for an existing quiz still overwrites both values (`:454`, `:530`), so existing quizzes keep theirs.
2. **The approved shuffle "flow" test becomes a journey.** `TESTS.md` lists "Flow: a quiz created without shuffle values starts with both shuffles on". With the default in the web, a server flow would test the wrong layer. Task 4 adds a journey instead: a new quiz shows both shuffles on, and a quiz whose saved assignment has them off still shows them off. This is a new test, not a change to an existing one.
3. **Category control.** The labels are already "Must know / Important / Extra practice" (`QUIZ_QUESTION_CATEGORY_LABELS`, contracts `quiz.ts:53`). There is no "Not set" button; there is a "Clear" button. It goes, and clicking the chosen category again clears it (value `null`, as today).
4. **"Required course assessment…"** is a raw checkbox today; it becomes a switch card using `SettingsToggle` (`settings/SettingsControls.tsx:151`).
5. **Classic quiz look.** `QuizClassicHeader.tsx` and `QuizClassicLook.tsx` keep `ThemedSelect` unless they render on the Edit lesson page; the implementer checks with a search for their importers and reports.

## Review Focus

1. **Shuffle default leaking into existing quizzes** — opening an existing quiz whose assignment has shuffle questions off must still show it off and save it off. Pinned by Task 4's journey (second case).
2. **Removing the explanation, then saving inside the undo window** — the saved question has no explanation, and the Undo control is gone after the save. Pinned by Task 5's journey (second case).
3. **Old questions with stars** — a question saved with `importance: 5` opens in the editor and on the learner pages with no stars and no error, and saving it keeps its other fields and its stored importance. Journey 17 no longer seeds importance (approved edit), so this is pinned by flow 34 (server still stores and returns it) plus a Task 6 hand-check step on a seeded starred question; Task 5 step 2 keeps `importance` passing through on save.
4. **Edit quiz drawer resized very wide, then the window is made narrower** — the drawer never covers "Lesson parts"; a stored width larger than the space is clamped on load. Pinned by Task 8's keyboard journey (resize, reload, check the drawer's left edge is right of the "Lesson parts" navigation).
5. **Wrong thumbnail file** — dropping or picking a non-image shows the message and leaves the old thumbnail. Pinned by Task 7's step on journey 28 (new case).

---

### Task 1: AI question writer stops asking for and giving stars

**Files:**

- Modify: `apps/api/src/modules/question-ai/quiz-ai.prompt.ts` (line 22 rule, `required` list near 49, `importance` property near 59)
- Modify: `apps/api/src/modules/question-ai/quiz-ai.convert.ts` (`AiQuestion.importance` at 13, `importance()` at 28, use at 111)
- Test: `apps/api/src/modules/question-ai/quiz-ai.convert.test.ts`

**Interfaces:**

- Produces: converted AI questions carry `importance: null` always. Nothing else changes shape.

- [ ] **Step 1: Edit the two tests exactly as `TESTS.md` says**

```ts
test("the AI's answer gives no importance, even when it sends one", () => {
  assert.equal(importanceOf(4), null);
  assert.equal(importanceOf(), null);
});

test("the AI is not asked for importance", () => {
  // keep the existing QUIZ_AI_SYSTEM.startsWith("You write quiz questions") assertion
  assert.ok(!required.includes("importance"));
});
```

`importanceOf` and `required` are the helpers the file already uses for the old tests (lines 33-40, 51-56). The two category tests stay.

- [ ] **Step 2: Run, expect both to fail.** `pnpm test:api` → the two tests above FAIL.
- [ ] **Step 3: Remove the importance rule from the prompt text, the schema `required` list and `properties`; make the converter always set `importance: null`** and delete the now-unused `importance()` helper.
- [ ] **Step 4: Run `pnpm test:api`.** Expected: all pass. Then flow 25 (`25-ai-quizzes-and-previews.flow.test.ts`) and flow 34 with the flow command. Expected: pass, no edits.
- [ ] **Step 5: Commit** `feat(question-ai): the AI no longer asks for or gives question stars`.

### Task 2: Shared parts — Button, Checkbox, list row, confirm frame, Notice

**Files:**

- Modify: `apps/web/src/components/Button.tsx` (`buttonClassName`, about 88-97)
- Modify: `apps/web/src/components/Checkbox.tsx`
- Modify: `apps/web/src/components/lesson-editor/InnerListItem.tsx` (row padding about 38)
- Modify: `apps/web/src/shell/ConfirmActionModal.tsx` (frame about 260), `apps/web/src/ConfirmDeleteModal.tsx`
- Create: `apps/web/src/components/lesson-editor/Notice.tsx`

**Interfaces:**

- Produces: `Notice({title, children, tone?: "info"}): JSX.Element` — blue note: background `#1f2b40`, border `#34476b`, radius 12px, padding 12px 14px, info icon `#9db4ff` 18px, bold title `#eef2f8` 14px, body `#cdd8ea` 13px / 1.5. Used by Tasks 9 and 4.

- [ ] **Step 1: Button.** Add `whitespace-nowrap` to the base class. Where a parent row cannot fit two buttons (Quiz settings panel at 320px, board D), the parent wraps buttons with `flex-wrap` so they stack; the label itself never wraps.
- [ ] **Step 2: Checkbox.** Box 18px, radius 5px, line `#3b4759`, ticked fill `#7193ff` with a dark tick; keeps its label and focus ring.
- [ ] **Step 3: InnerListItem.** Padding 12px all round (`p-3`). `NumberTile` unchanged: the active tile stays blue (`bg-(--button-primary)`), per owner.
- [ ] **Step 4: Confirm frame.** `ConfirmActionModal` and `ConfirmDeleteModal`: radius 16px, square 32px close button with 8px radius, buttons right-aligned. Props unchanged.
- [ ] **Step 5: Notice.** Create it with the interface above; `role="note"`.
- [ ] **Step 5b: "Back to editing".** In `lesson-notes/editor/NotePanel.tsx:176` and `NotesEditorSession.tsx:356`, the eye icon becomes `ArrowLeftIcon` (spec §2 D). Name unchanged.
- [ ] **Step 6: Checks** (typecheck, eslint, prettier). Run journeys 05 and 24 (they open confirm windows and quiz lists). Expected: pass, except journey 05:156 (known).
- [ ] **Step 7: Commit** `feat(web): one-line buttons, new checkbox, roomier list rows, one confirm-window frame, calm notice`. Preview loop. Hand-check lines: a long button label stays on one line; a confirm window from the course catalogue.

### Task 3: Every Edit lesson page dropdown copies Visibility

**Files:**

- Modify: `apps/web/src/quizzes/authoring/QuizRules.tsx` (111 version select, 128 feedback select)
- Modify: `apps/web/src/quizzes/authoring/quizAuthoringModel.ts` (`FEEDBACK_MODE_OPTIONS` at 195)
- Modify: `apps/web/src/quizzes/authoring/useQuizAuthoring.ts` (`versionOptions` at 1697)
- Modify: `apps/web/src/courses/lesson-edit/parts/LessonContentPart.tsx` (444, import at 7)
- Modify: `apps/web/src/ThemedDateTimePicker.tsx` (trigger only)

**Interfaces:**

- Consumes: `DescribedSelect<T>` (`components/lesson-editor/DescribedSelect.tsx`), `DescribedSelectOption<T> = {value, label, description?, tone?: "live"|"draft"|"changes", icon?}`.
- Produces: `FEEDBACK_MODE_OPTIONS: readonly DescribedSelectOption<FeedbackMode>[]` and `versionOptions: DescribedSelectOption<string>[]` (Task 4 reads their labels for the summary).

- [ ] **Step 1: Version select.** `DescribedSelect`, `ariaLabel="Published version"`. Live version: `tone: "live"` (green dot), description "What learners get now". Others: `tone: "draft"` (ring), description "Saved earlier".
- [ ] **Step 2: Feedback select.** `ariaLabel="Show answers"`. Options take an icon (eye for showing, crossed eye for hiding) and a one-line description each, as board C's open menu. Labels stay the current mode names.
- [ ] **Step 3: Content part select at 444** → `DescribedSelect` with the same option values.
- [ ] **Step 4: Date picker trigger.** Same height, field fill, line and chevron as the `DescribedSelect` trigger; empty value reads "Any time" (from) / "No end" (until). Its popup is unchanged. This also restyles Coupon builder and the Analytics date range (`AFFECTED-PAGES.md`).
- [ ] **Step 5: Classic look.** Search importers of `QuizClassicHeader` and `QuizClassicLook`; convert only if the Edit lesson page renders them. Report what you found.
- [ ] **Step 6: Checks.** Journeys 24 and 27. Expected: pass.
- [ ] **Step 7: Commit** `feat(lesson-editor): every dropdown on the Edit lesson page uses the Visibility menu`. Preview loop and hand-check lines.

### Task 4: Quiz settings — Required on top, "Additional settings" closed, shuffle on for new quizzes

**Files:**

- Modify: `apps/web/src/courses/lesson-edit/parts/LessonQuizPart.tsx` (SidePanel about 205-240)
- Modify: `apps/web/src/quizzes/part/QuizSettingsBody.tsx` (remove the "Where it is used" `usedIn` section and `QuizUsedIn`)
- Modify: `apps/web/src/quizzes/authoring/QuizPartLook.tsx` (composition about 330-370, portal about 510)
- Modify: `apps/web/src/quizzes/authoring/QuizRules.tsx` (`QuizDeliveryRules` Required checkbox 76-88; `QuizMoreRules`)
- Modify: `apps/web/src/quizzes/authoring/useQuizAuthoring.ts:229`
- Create: `apps/web/src/quizzes/part/AdditionalSettings.tsx`
- Test: `apps/web/tests/journeys/29-quiz-settings-shuffle-default.spec.ts` (new)

**Interfaces:**

- Consumes: Task 3's option lists; `SettingsToggle({checked, onChange, label, disabled})`; `IconTile`.
- Produces: `AdditionalSettings({summary, children}): JSX.Element` — a disclosure button (indigo tile, "Additional settings", one-line `summary`, chevron; `aria-expanded`, `aria-controls`), closed on every mount. `additionalSettingsSummary(input: {versionLabel: string; feedbackLabel: string; availableFrom: string | null; availableUntil: string | null; shuffleQuestions: boolean; shuffleOptions: boolean}): string` in the same file, joining with ", ": version label, feedback label lower-cased, "any time" when both dates are null else "from <date>" / "until <date>", then "shuffle on" when either shuffle is on, else "shuffle off".

- [ ] **Step 1: Write the journey (fails first).**

```ts
test("a new quiz starts with both shuffles on", async ({ page }) => {
  // staff opens a lesson's Quiz part, clicks "New quiz", opens "Quiz settings",
  // then "Additional settings"
  await expect(
    page.getByRole("switch", { name: "Shuffle questions" }),
  ).toBeChecked();
  await expect(
    page.getByRole("switch", { name: "Shuffle answer options" }),
  ).toBeChecked();
});

test("an existing quiz keeps its saved shuffle values", async ({ page }) => {
  // seed: a quiz assigned to the lesson with shuffleQuestions false, shuffleOptions false
  await expect(
    page.getByRole("switch", { name: "Shuffle questions" }),
  ).not.toBeChecked();
  await expect(
    page.getByRole("switch", { name: "Shuffle answer options" }),
  ).not.toBeChecked();
});
```

Seed and sign-in the way journey 27 does (`support/` helpers). Run it: expect FAIL (no switches, no "Additional settings").

- [ ] **Step 2: Panel layout.** Title row gets a violet tile. First, a switch card: `SettingsToggle` labelled "Required course assessment to complete lesson". Then pass %, attempts and time limit as today. Then `AdditionalSettings`, holding a 44px row list: Published version (green tile), Show answers (sky), Available from / until (teal), Shuffle questions and Shuffle answer options (amber, `SettingsToggle` with labels "Shuffle questions" and "Shuffle answer options"). Row labels one line with ellipsis.
- [ ] **Step 3: Remove "Where it is used"** and the `QuizUsedIn` type if nothing else uses it.
- [ ] **Step 4: Flip `useQuizAuthoring.ts:229` to `useState(true)`.** Leave `:231`, `:454`, `:530` and `quizBuilderDraft.ts:190-192` as they are.
- [ ] **Step 5: Run the new journey and journeys 24, 27.** Expected: pass.
- [ ] **Step 6: Commit** `feat(quiz-settings): required on top, additional settings folded, new quizzes shuffle`. Add the journey row to `apps/web/tests/journeys/README.md`. Preview loop and hand-check lines.

### Task 5: Question editor — details block, no stars, no helper texts, removable explanation

**Files:**

- Modify: `apps/web/src/quizzes/authoring/QuestionEditor.tsx` (state 32-36; `ImportancePicker` at 164; `CategoryPicker` at 181; Points about 200-250; explanation 260-285; helper 302 and 573; footer 586-594; AI rewrite 70-90)
- Modify: `apps/web/src/quizzes/QuestionCategory.tsx` (`CATEGORY_GUIDANCE` 12, `CategoryPicker` 34, `CategoryChip` 101)
- Create: `apps/web/src/quizzes/categoryLook.ts`
- Test: `apps/web/tests/journeys/30-question-explanation-undo.spec.ts` (new)

**Interfaces:**

- Produces: `CATEGORY_LOOK: Record<QuizQuestionCategory, {text: string; bar: string; glow: number; bars: 1 | 2 | 3}>` with the Global Constraints values. `CategoryBars({category}): JSX.Element` (decorative, `aria-hidden`). Tasks 6 and 10 use both.

- [ ] **Step 1: Write the journey (fails first).**

```ts
test("removing an explanation can be undone", async ({ page }) => {
  // staff opens a question with an explanation "Because modules are cached."
  await page.getByRole("button", { name: "Remove explanation" }).click();
  await expect(page.getByText("Because modules are cached.")).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText("Because modules are cached.")).toBeVisible();
});

test("a removed explanation stays removed after saving", async ({ page }) => {
  await page.getByRole("button", { name: "Remove explanation" }).click();
  await page.getByRole("button", { name: "Done editing question" }).click();
  await expect(page.getByRole("button", { name: "Undo" })).toHaveCount(0);
  // reopen the question: no explanation, "Add explanation" is offered
  await expect(
    page.getByRole("button", { name: "Add explanation" }),
  ).toBeVisible();
});
```

Run: FAIL (no "Remove explanation").

- [ ] **Step 2: Stars out of the editor.** Remove the `ImportancePicker` usage and stop the AI rewrite at 70-90 from applying `importance`. The question's saved `importance` is passed through unchanged on save (never set to null by the editor).
- [ ] **Step 3: Helper texts out.** Remove `CATEGORY_GUIDANCE` rendering, the short-answer text at 302 and the options hint at 573, plus any other helper the before screenshots 87-97 mark (compare with `review.html` E/F/G).
- [ ] **Step 4: "Question details" block.** Violet tile, title "Question details"; `CategoryPicker` and Points side by side (stack below 640px).
- [ ] **Step 5: CategoryPicker.** Segmented `radiogroup`, order Must know, Important, Extra practice; each segment shows `CategoryBars` and its name in `CATEGORY_LOOK.text`; the chosen one has the soft glow (`box-shadow` with the colour at `glow` alpha). Remove the "Clear" button; clicking or pressing Space on the chosen segment sets `null`. Arrow keys move as today.
- [ ] **Step 6: Explanation.** Block with an amber bulb tile. Header has "Remove explanation" (`Button variant="quiet"`). Removing keeps the text in component state and shows "Explanation removed" with an "Undo" button for 8 seconds or until the next save, whichever is first; Undo restores the text. "Add explanation" stays in the footer when there is none.
- [ ] **Step 7: Run the new journey, journeys 24 and 27.** Expected: pass.
- [ ] **Step 8: Commit** `feat(question-editor): question details block, removable explanation with undo, no stars or helper lines`. README row. Preview loop and hand-check lines.

### Task 6: Learners see glowing categories and no stars

**Files:**

- Modify: `apps/web/src/quizzes/attempt/QuizQuestionView.tsx:91`
- Modify: `apps/web/src/quizzes/attempt/QuizResultView.tsx` (`MOST_IMPORTANT` 47, `reviewOrder` 56, `mostImportantOnly` 111, `hasMostImportant` 115, filter button about 233-239, stars 363)
- Modify: `apps/web/src/quizzes/QuestionCategory.tsx` (`CategoryChip`)
- Delete if unused afterwards: `apps/web/src/quizzes/ImportancePicker.tsx`
- Test: `apps/web/tests/journeys/17-quiz-attempt.spec.ts` (approved edits only)

**Interfaces:**

- Consumes: `CATEGORY_LOOK`, `CategoryBars` (Task 5).
- Produces: `reviewOrder(results)` sorts by correctness (wrong first), then `categoryRank`, then question number. No importance.

- [ ] **Step 1: Apply the approved journey 17 edits.** Line 7 comment: "the review puts the missed "Must know" answer first". Line 149 comment: "The missed "Must know" question comes first". Remove `importance: 2`, `importance: 5`, `importance: 3` at lines 45, 57, 69. Change nothing else.
- [ ] **Step 2: Run journey 17.** Expected: PASS before the code change too (order rests on category). Record the result.
- [ ] **Step 3: Remove stars** from both views, `MOST_IMPORTANT`, the `mostImportantOnly` state and the "Revisit the most important" button. `reviewOrder` per the interface. Category filter chips stay.
- [ ] **Step 4: CategoryChip glow.** Chip text and bars from `CATEGORY_LOOK`, soft glow at the category's strength.
- [ ] **Step 5: Run journey 17 and flow 34.** Expected: pass. Flow 34 needs no edit.
- [ ] **Step 6: Commit** `feat(quiz-results): categories glow, stars and the most-important filter are gone`. Preview loop (take the quiz as the seeded learner) and hand-check lines.

### Task 7: Video card and thumbnail row

**Files:**

- Modify: `apps/web/src/courses/curriculum/LessonMediaWorkspace.tsx` (file row 845-910, status text 882 and 902, `CHANGE_FILE_LABELS` 107, change button 955, remove hidden for video 942 with confirm 913-940, thumbnail 976-1125, `applyThumbnail` 487-495, drop 522-529)
- Test: `apps/web/tests/journeys/28-lesson-thumbnail.spec.ts` (new case only)

**Interfaces:** none new outside the file. Only the `onLessonPage` branches change; the curriculum card keeps its strings.

- [ ] **Step 1: Write the new journey case (fails first).**

```ts
test("a file that is not a picture is refused with a message", async ({
  page,
}) => {
  // staff on the Edit lesson page, Content part, video lesson with a custom thumbnail
  await page.getByLabel(/thumbnail/i).setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("x"),
  });
  await expect(
    page.getByText("Pick a picture file: PNG, JPG, WebP or GIF."),
  ).toBeVisible();
  await expect(page.getByText("Custom thumbnail")).toBeVisible();
});
```

Use the file input the existing cases use. Run: FAIL.

- [ ] **Step 2: Video card (lesson page only).** Sky tile, title "Video", line "What learners watch first". Player preview at 16:9 on the left, details on the right: file name, "<size>, <length> long", status, "Replace video" (upload icon), and a ⋮ menu button (`aria-label="More video actions"`) whose only item is "Remove video…", opening the existing remove confirm.
- [ ] **Step 3: Status line.** "Ready to watch": 8px solid dot `#4ade80`, text `#cdd8ea` 13px semibold. While processing: 8px ring dot `#f2b84b` and "Processing video…". No pill, no glow, no pulse. The card layout keeps "Ready for students".
- [ ] **Step 4: Thumbnail row.** Teal tile. In `applyThumbnail` and the drop path, a non-image sets `thumbnailError` to "Pick a picture file: PNG, JPG, WebP or GIF." instead of returning silently (both layouts).
- [ ] **Step 5: Run journeys 28, 07 and 13.** Expected: pass.
- [ ] **Step 6: Commit** `feat(lesson-video): one Video card with a plain ready line; wrong thumbnail files are explained`. README row. Preview loop and hand-check lines.

### Task 8: Right panels — resize, close to a tab, reopen

**Files:**

- Create: `apps/web/src/components/lesson-editor/useEdgeResize.ts`
- Create: `apps/web/src/components/lesson-editor/ResizeGrip.tsx`
- Modify: `apps/web/src/lesson-notes/editor/NoteBuilderPanel.tsx` (`SLIDE` about 33, popup widths about 99, title about 113, Done about 124)
- Modify: `apps/web/src/components/lesson-editor/PartFrame.tsx` (`panel.width` type), `SidePanel.tsx`, `lesson-editor.css` (`.lesson-editor-panel-grid` 382)
- Modify: `apps/web/src/courses/lesson-edit/parts/LessonQuizPart.tsx:213`
- Test: `apps/web/tests/journeys/31-edit-quiz-panel.spec.ts` (new)

**Interfaces:**

- Produces: `useEdgeResize(options: {storageKey: string; min: number; max: () => number; defaultWidth: () => number; step?: number}): {width: number; reset: () => void; gripProps: {role: "separator"; "aria-orientation": "vertical"; "aria-valuemin": number; "aria-valuemax": number; "aria-valuenow": number; "aria-label": string; tabIndex: 0; onPointerDown; onKeyDown; onDoubleClick}}`. The panel is anchored right, so a drag sets `width = window.innerWidth - clientX`, clamped to `[min, max()]`. Arrow Left grows and Arrow Right shrinks by `step` (default 16). Home sets `min`, End sets `max()`, double-click and Enter reset to `defaultWidth()`. Width is stored in `localStorage[storageKey]`, read on mount and clamped again on mount and on window resize. `ResizeGrip(props: gripProps & {resizing: boolean})` draws the 12px grip.
- `PartFrame` `panel.width` becomes `number`.

- [ ] **Step 1: Write the journeys (fail first).**

```ts
test("the Edit quiz panel closes to a side tab and reopens with the same quiz", async ({
  page,
}) => {
  // open a note, "Edit quiz here" on the note's quiz
  const panel = page.getByRole("dialog", { name: "Edit quiz" });
  await panel.getByRole("button", { name: "Close panel" }).click();
  await expect(panel).toBeHidden();
  await page.getByRole("button", { name: "Open Edit quiz" }).click();
  await expect(page.getByRole("dialog", { name: "Edit quiz" })).toBeVisible();
  // the quiz title shown before closing is shown again
});

test("the Edit quiz panel grows with the keyboard and never covers Lesson parts", async ({
  page,
}) => {
  const grip = page.getByRole("separator", { name: "Resize Edit quiz panel" });
  const before = Number(await grip.getAttribute("aria-valuenow"));
  await grip.focus();
  await page.keyboard.press("ArrowLeft");
  expect(Number(await grip.getAttribute("aria-valuenow"))).toBe(before + 16);
  await page.keyboard.press("End");
  await page.reload();
  // reopen the panel; its left edge is right of the "Lesson parts" navigation's right edge
});
```

Run: FAIL.

- [ ] **Step 2: `useEdgeResize` and `ResizeGrip`** per the interface.
- [ ] **Step 3: Edit quiz drawer.** Keep the `Dialog` and its name "Edit quiz" and the "Done" button. Width from `useEdgeResize({storageKey: "lesson-editor.edit-quiz-width", min: 768, max: () => window.innerWidth - railWidth, defaultWidth: () => Math.round(window.innerWidth * 0.6)})`, where `railWidth` is 232, or 64 when the rail is icons only (read the stored rail state the workspace uses, `LESSON_EDIT_STORAGE.rail`). Grip label "Resize Edit quiz panel". Add a "Close panel" icon button beside "Done": it hides the drawer without ending editing (the quiz and scroll place stay mounted) and shows a slim tab on the right edge, vertically centred, named "Open Edit quiz". Below 1024px the drawer keeps today's full-width layout with no grip.
- [ ] **Step 4: Quiz settings panel.** Grip on its left edge, `useEdgeResize({storageKey: "lesson-editor.quiz-settings-width", min: 320, max: () => 560, defaultWidth: () => 320})`, label "Resize Quiz settings". Pass the width through `PartFrame` `panel.width`.
- [ ] **Step 5: Motion.** Drawer slide stays `SLIDE` (0.25 s), close a little faster; no slide under reduced motion. The width transition is off while dragging.
- [ ] **Step 6: Run the new journeys and journeys 24, 27.** Expected: pass.
- [ ] **Step 7: Commit** `feat(lesson-editor): right panels resize and the Edit quiz panel closes to a tab`. README rows. Preview loop and hand-check lines.

### Task 9: "Add a quiz" window and quiz alerts

**Files:**

- Modify: `apps/web/src/lesson-notes/editor/NoteLinkPicker.tsx` (`WARNING_LINE` 26, `ROW_CLASS` 29, `RowList` 162, popup 405, title 407-415, close 416, notice 424, buttons 449 and 454)
- Modify: `apps/web/src/quizzes/authoring/QuizAlerts.tsx` (amber unfinished notice)

**Interfaces:**

- Consumes: `Notice` (Task 2), `IconTile`.

- [ ] **Step 1: Window.** Violet tile beside "Add a quiz"; square 32px close. Replace the amber `<p>` with `<Notice title="This quiz is for practice">Learners can check their answers as often as they like, so don't reuse questions from a graded quiz.</Notice>`. "New quiz" stays the main button with its plus icon. The heading over the list reads "Or pick an existing quiz". Rows: 12px padding, 1px line `#2d3644`, field fill, radius 12px.
- [ ] **Step 2: QuizAlerts.** The amber unfinished notice becomes a `Notice` with the same words; the rose error stays an error.
- [ ] **Step 3: Checks; run journey 24.** Expected: pass ("New quiz" name unchanged).
- [ ] **Step 4: Commit** `feat(notes): calm "Add a quiz" window`. Preview loop and hand-check lines.

### Task 10: Quiz overview — header, summary strip, question list hints

**Files:**

- Modify: `apps/web/src/quizzes/part/QuizPartHeader.tsx`
- Modify: `apps/web/src/quizzes/part/QuizReadingSheet.tsx` (`SheetQuestion`, `NumberTile` at 95 and 128)
- Modify: `apps/web/src/quizzes/authoring/QuizPartLook.tsx` (`sheetQuestions` about 265, `primaryAction` 66-135)
- Create: `apps/web/src/quizzes/part/QuizSummaryStrip.tsx`

**Interfaces:**

- Consumes: `quizQuestionProblem(question): string | null` (`quizzes/quizBuilderDraft.ts:225`); `CATEGORY_LOOK`, `CategoryBars` (Task 5).
- Produces: `SheetQuestion` gains `category: QuizQuestionCategory | null` and `problem: string | null`. `QuizSummaryStrip({questions: number; points: number; mustKnow: number; required: boolean; needsWork: number})`.

- [ ] **Step 1: Header.** Violet tile; Preview (eye icon) and "Publish changes" (`UploadSimpleIcon`, unchanged name).
- [ ] **Step 2: Summary strip.** Five cards with round icon badges: Questions, Points (target icon, never a star), Must know (orange edge from `CATEGORY_LOOK.core`), Required ("Yes"/"No", from the Required switch), Needs work (count of `problem !== null`, amber when above zero).
- [ ] **Step 3: Question list.** Each row: number tile (active stays blue, plus a soft blue glow), prompt, category name in its colour with `CategoryBars`, then a green tick when `problem` is null, or an amber dot and the problem text with its first letter capitalised (for example "Mark the correct option").
- [ ] **Step 4: Right answer.** In the editor, the picked option's green outline gets a soft green glow; nothing else changes.
- [ ] **Step 5: Checks; run journeys 24 and 27.** Expected: pass.
- [ ] **Step 6: Commit** `feat(quiz-part): summary strip and live hints in the question list`. Preview loop and hand-check lines.

### Task 11: Full run and hand-check guide

- [ ] **Step 1:** `pnpm test:api`; all flow files; all journeys (port rule applies). Expected: everything that passed before passes; journey 05:156 known. Any new failure: find whether app or test is wrong and report it; do not change the test.
- [ ] **Step 2:** Flows README row for flow 34: no edit (owner's optional wording was not asked for).
- [ ] **Step 3:** Finish `reports/manual-checks/lesson-editor-polish-round2.md`: one section per ask (A to L) in plain words, with the page link and what to click. Copy it to the side-session notes folder.
- [ ] **Step 4:** Rebuild the hand-check branch (`.worktrees/lesson-edit-check`, `git merge --no-edit feat/lesson-edit-page`) and confirm the app at port 43960 loads the lesson.
- [ ] **Step 5:** Report to the owner: what changed, the rulings above, test results, "memory suite: not run (does not exist in this repo)". No push, no PR until the owner's hand check passes.
