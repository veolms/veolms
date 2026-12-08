# Lesson editor redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the Edit lesson page the approved look (coloured part tiles, a rail that shrinks to icons, part headers, closable panels and lists, the notes "This note" panel, a clearer quiz part, a cleaner practice part), colour code while it is typed, add a code block's file name and line numbers, add staff ways in from the learner side, and then clean up the curriculum card.

**Architecture:** A small shared kit in `apps/web/src/components/lesson-editor/` (part tiles, part header, side panel, inner list, chips, remembered layout state, one CSS file with the tokens and motion) is built once in Task 3 and used by every part. Each part keeps its existing builder and save logic and only changes its frame and chrome; the quiz builder and the content form put their settings into a side panel (quiz through a portal, content through a render prop). Code colours are ProseMirror decorations from the reader's Shiki highlighter, moved into one shared module. Only Task 1 touches the contract and the API.

**Tech Stack:** React Router + TanStack Query + Tiptap/ProseMirror (web), `motion/react`, Phosphor icons, Shiki (`@shikijs/core`), Zod contracts in `packages/contracts`, `@veolms/lesson-notes` (doc <-> Tiptap mapping), Fastify (API), `node --test` (API unit and flow tests), Playwright (journeys).

**Spec:** `docs/superpowers/specs/2026-12-04-lesson-editor-redesign-design.md` (binding, including §9a and §10). Visual truth: `docs/superpowers/specs/2026-12-04-lesson-editor-redesign/` (`index.html`, `edit-*.html`, `curriculum-card.html`, `learner-entry.html`, `PLAN.md`, `README.md`, `TESTS.md`). Context: `docs/superpowers/specs/2026-12-04-lesson-edit-page-design.md`. Where the spec and a mock-up disagree, the mock-up wins on looks and the spec on behaviour.

## Global Constraints

- Branches: Tasks 1-7 commit on `feat/lesson-edit-page` (worktree `.worktrees/lesson-edit-page`, on top of `de52cd6d`). Task 8 commits on a new branch `feat/curriculum-card-cleanup`, made from the tip of `feat/lesson-edit-page` after Task 7. Never commit to `dev` or `development`. Push nothing: the owner's hand check comes first.
- Repo rules: `AGENTS.md`, `apps/web/AGENTS.md` (data through `services/<domain>/`), `apps/api/AGENTS.md`; request and response shapes from `@veolms/contracts`.
- No frontend unit tests, runners or setup files under `apps/web`. Browser tests are journeys only and find elements by role, label or visible text, never a CSS class.
- Tests: change only what the owner approved (spec §9 and §9a.1). Any other test change, including one that a redesigned control would force, is a STOP: ask the owner with the exact old and new step, and wait. Never skip, `.fixme` or delete a test.
- Keep the accessible names that existing journeys use unless a step here changes that journey with approval: "Lesson parts" (navigation), part buttons whose names start with the part label (`/^Notes/`), "Lesson notes" (textbox), "Edit lesson" (link), "Edit quiz here", "Edit quiz" and "Edit lab" (dialogs), "Done", "Question prompt", "Option 1", "Option 2", "Done editing question", "Quiz visibility" (select; options "Published" and "Draft (Hidden)"), "Publish version N", "Published", "Try as student", "Check tests", "Show in the lesson's lab list", the content type radios "Video", "Audio", "Image", "Doc", and the note save-state words in `NOTES_SAVE_STATE_WORDS` inside `role="status"`.
- The memory regression suite named in `apps/web/AGENTS.md` does not exist in this repo. Every commit report says "memory suite: not run (does not exist in this repo)". Never claim it ran.
- Part colours (solid fills, dark theme, from spec §2 C): Content `#6fa6dc`, Description `#9babc2`, Resources `#4fb5a5`, Notes `#dfb04e`, Quiz `#a48ce6`, Practice `#62bd82`; glyph on the tile `#0d1219`.
- Light-theme part colours (builder's call, spec §9a.7 and §10.5; white glyph `#ffffff`, each about 4.5:1 with the glyph and above 4:1 against `#f4f6f9`): Content `#2f78c0`, Description `#5f779b`, Resources `#368175`, Notes `#976f1b`, Quiz `#8160dc`, Practice `#388452`. Re-check each against the ocean light palette's real `--canvas` and `--main-surface`: at least 3:1 for the tile, at least 4.5:1 for the glyph.
- Part colour appears only on the part's tile in the rail and in its part header. Never as text, never translucent.
- Part icons (Phosphor, imported per icon): Content `PlayCircle`, Description `TextAlignLeft`, Resources `Paperclip`, Notes `Notepad`, Quiz `ListChecks`, Practice `Code`.
- Chips: status is a dot plus a word, no fill ("Published" and "Live": green dot; "Draft": muted ring; "Unpublished changes": amber dot). Level and question type are solid pills with dark text `#0d1219`: Easy `#62bd82`, Medium `#dfb04e`, Hard `#ef8b9b`, question type `#b4c2d6`. No translucent tinted chips on these screens. The learner-facing `DifficultyLabel` and `DraftLabel` (`coding-practice/shared/ui.tsx`) stay as they are: learner screens use them.
- Layout values: rail 232px open, 64px icons; right panel 340px (Quiz settings 320px), 0px closed; inner lists 260px open, 60px strip, 0px closed; the work area never closes; top bar 56px; note column at reading width (`max-w-[40rem]`, as built).
- localStorage keys (spec §8): `veolms-lesson-edit-rail` (`"open"` | `"icons"`), `veolms-lesson-edit-panel-<part>` (`"open"` | `"closed"`), `veolms-lesson-edit-list-<part>` (`"open"` | `"strip"` | `"closed"`), `<part>` being one of `content`, `description`, `resources`, `notes`, `quiz`, `practice`. An unknown stored value, or storage that throws, means the default. Defaults: rail open, panels open, lists open.
- Below 1200px the Quiz settings panel opens closed when the page loads, whatever is stored; a toggle still writes the key. Below 1024px the rail is the existing parts menu button.
- Motion: CSS transitions on `cubic-bezier(0.16,1,0.3,1)`: rail 240ms, right panel 280ms with its content fading by opacity in 160ms, inner lists 240ms, all on `grid-template-columns` (as the watch page's split does; spec §5 and `PLAN.md` override the older "never animate width" line). The closed-panel pill: opacity plus 4px translate, 200ms, only after the person closes the panel (none when it is drawn closed on load). Nothing animates on page load. Every transition is off under `prefers-reduced-motion: reduce`; the page keeps `<MotionConfig reducedMotion="user">`. `motion` imports come from `motion/react`.
- Panel toggles are buttons with `aria-expanded` and `aria-controls`. A closed panel or list is `inert`.
- Copy (exact): "Curriculum", "Preview as learner", "Save lesson", "Lesson parts", "Learn and practise", "Shrink lesson parts to icons", "Show lesson part names", "Publish note", "Save", "Preview", "Delete notes", "More note actions", "Open panel", "Close panel", "Note panel", "This note", "Block", "Outline", "Settings follow the block the cursor is in.", "Quizzes in this lesson", "New quiz", "Quiz list", "Quiz settings", "Publish changes", "Publish", "Unpublished changes", "Add question", "Single choice", "Multiple choice", "True or false", "Short answer", "One right answer", "One or more right answers", "A statement to judge", "Learner types a word", "Quiz details", "Description and instructions for learners", "In this lesson", "In a note", "Labs in this lesson", "New lab", "Lab list", "Shrink the list", "Show the list", "Close the list", "Only in notes", "Show in the lesson's lab list", "Content settings", "Close settings", "Edit lesson", "Edit notes", "File name", "Line numbers", "Learners see a number on each line.".
- Checks for every web task: `pnpm --filter @veolms/web typecheck`; `pnpm exec eslint <touched files>` and `pnpm exec prettier --check <touched files>` from the repo root.
- API and flow checks (Task 1 only, plus any task that touches `packages/` or `apps/api`): `pnpm test:api`; one flow file, from `apps/api`, with `OPENAI_API_KEY` unset: `env -u OPENAI_API_KEY FLOW_TEST_DATABASE_URL=postgresql://veolms:veolms@localhost:5433/veolms_flow_lessonpage_test sh -c 'node test/flows/setup/prepare-database.ts && node --test --test-concurrency=1 test/flows/<file>'`.
- Journeys: run only when ports 43917, 4100, 4190 and 4191 are all free (`netstat -ano | grep -E ':(43917|4100|4190|4191) '` prints nothing); otherwise report "journeys not run: port busy" and name the port. From `apps/web`: `JOURNEY_TEST_DATABASE_URL=postgresql://veolms:veolms@localhost:5433/veolms_e2e_lessonpage_test pnpm exec playwright test tests/journeys/<file>`. Journey 05 already fails on "moves between course editing steps"; report it, do not fix it.
- Hand check: each task adds its manual steps to the owner's guide `reports/manual-checks/lesson-editor-redesign.md` (owner's checkout, local only, never committed), in plain words.
- Commit trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

No new automated test may be added without the owner's yes, so each line is pinned by a hand-check step in the task that owns the code.

1. **Unsaved work when a panel, list, quiz or part closes.** Typing in a note, a quiz question or the description, then closing "This note", closing or shrinking a list, choosing another quiz in "Quizzes in this lesson" or another part: nothing typed is lost, the unsaved dot stays, and "Publish note" is still one click away in the pill. (Tasks 3, 4, 5.)
2. **Typing lag from code colours.** Typing quickly in a 2,000-line code block: every key shows at once, colours follow after the pause, and a change of language or theme recolours the block. (Task 2.)
3. **A remembered closed panel or list hiding things for good.** A panel or list stored closed always leaves its reopen control on screen ("Note panel", "Quiz settings", "Content settings", "Quiz list", "Lab list", "Open panel"); a garbage stored value or blocked storage gives the defaults with no error. (Task 3, and each part task.)
4. **Reduced motion.** With reduced motion on, the rail, panels, lists and the pill change at once; nothing slides or fades. (Tasks 3 and 4.)
5. **A deep link with a closed panel.** `?part=notes` with the note panel stored closed opens with the cursor in the note and the pill showing "Publish note"; `?part=quiz` in a window under 1200px opens with Quiz settings closed and its toggle visible. (Tasks 4 and 5.)

---

### Task 1: Code block file name and line numbers

**Files:**

- Modify: `packages/contracts/src/course/lesson-notes.ts:232-238` (`NoteCodeBlock`) and `:490-496` (the `code` branch of the block schema)
- Modify: `packages/lesson-notes/src/tiptap/fromDoc.ts:135-146`, `packages/lesson-notes/src/tiptap/toDoc.ts:642-653`
- Modify: `apps/web/src/lesson-notes/editor/extensions/blockAttributes.ts:119-135` (the `codeBlock` attributes)
- Modify: `apps/web/src/lesson-notes/editor/extensions/codeBlock.tsx` (header and gutter)
- Modify: `apps/web/src/lesson-notes/editor/settings/CodeSettings.tsx`
- Modify: `apps/web/src/components/code/HighlightedCodeBlock.tsx` (props and header)
- Modify: `apps/web/src/lesson-notes/blocks/NoteCodeBlock.tsx`
- Test: `apps/api/test/flows/39-lesson-notes.flow.test.ts` (one new `test(...)`; no existing assertion changes)

**Interfaces:**

- Produces: `NoteCodeBlock` gains `fileName?: string` and `lineNumbers?: boolean`; schema `fileName: z.string().max(80).optional()`, `lineNumbers: z.boolean().optional()`. Tiptap `codeBlock` attrs `fileName: string | null` (default `null`, HTML `data-note-file-name`) and `lineNumbers: boolean` (default `false`, HTML `data-note-line-numbers="true"`). `toDoc` writes `fileName` only when it is non-empty after trimming and `lineNumbers` only when `true`, so a note without them round-trips unchanged. `HighlightedCodeBlock` gains `fileName?: string` and `lineNumbers?: boolean`.

- [ ] **Step 1: Write the failing flow test** in `39-lesson-notes.flow.test.ts`, `test("a code block keeps its file name and line numbers", ...)`:
  - `const code = { type: "code", language: "javascript", caption: [], wrap: false, code: "const a = 1;\nconst b = 2;", fileName: "math.js", lineNumbers: true }`; `saveDraft(course, { doc: doc(code) })` answers 200, and `GET .../draft` `.doc` `deepEqual(doc(code))`.
  - `publish(course)`; `readNotes(visitor, course).doc` `deepEqual(doc(code))`.
  - The same block with `fileName: "x".repeat(81)` gives `failsWith(..., 400, "NOTES_INVALID")`.
  - A block without the two keys reads back without them: `assert.equal("fileName" in block, false)` and `assert.equal("lineNumbers" in block, false)`.
- [ ] **Step 2: Run the flow file** (Global Constraints command, `39-lesson-notes.flow.test.ts`). Expected: the new test FAILS with 400 `NOTES_INVALID` (the strict schema refuses the keys); the others pass.
- [ ] **Step 3: Add the two fields** to the contract interface and schema, `fromDoc`, `toDoc` and `blockAttributes` as in Interfaces.
- [ ] **Step 4: Run the flow file, `pnpm test:api` and `pnpm test:notes`.** Expected: all PASS.
- [ ] **Step 5: Editor view and settings.** `CodeSettings` adds, after Language: a text field labelled "File name" (`maxLength={80}`, sets `fileName`, empty string becomes `null`) and a switch row "Line numbers" with the hint "Learners see a number on each line." (sets `lineNumbers`). `CodeBlockView` shows the file name in the header before the language, and when `lineNumbers` is on, a `contentEditable={false}` `aria-hidden` gutter with one number per line of `node.textContent`.
- [ ] **Step 6: Reader.** `HighlightedCodeBlock` shows `fileName` in the header before the language label and, when `lineNumbers`, a number column on each line (`aria-hidden`, not copied by Copy). `NoteCodeBlock` passes both. Without them the card's markup is as before.
- [ ] **Step 7: Checks.** Web typecheck, eslint and prettier on touched files. Hand-check guide: set a file name and line numbers in the editor, publish, and read them as a learner; an old note's code looks as before.
- [ ] **Step 8: Commit** `feat(notes): a code block can show a file name and line numbers`.

### Task 2: Code colours in the notes editor

**Files:**

- Create: `apps/web/src/components/code/shikiTokens.ts`
- Modify: `apps/web/src/components/code/HighlightedCodeBlock.tsx` (imports the moved helpers; no visible change)
- Create: `apps/web/src/lesson-notes/editor/extensions/codeColours.ts`
- Modify: `apps/web/src/lesson-notes/editor/extensions/index.ts` (adds the extension)
- Modify: `apps/web/src/lesson-notes/editor/extensions/codeBlock.tsx` (drops the "text stays plain" comment)

**Interfaces:**

- Consumes: Task 1's `codeBlock` attrs (the language attr already exists).
- Produces, from `shikiTokens.ts` (moved out of `HighlightedCodeBlock.tsx`, same behaviour, same cache): `type CodeTheme = "github-dark" | "github-light"`; `interface HighlightedToken { content: string; color?: string; fontStyle?: number }`; `resolveShikiLanguage(language?: string): ShikiLanguage | undefined`; `highlightCode(code: string, language: ShikiLanguage, theme: CodeTheme): Promise<HighlightedToken[][]>`; `currentCodeTheme(): CodeTheme`; `useResolvedCodeTheme(): CodeTheme`; `watchCodeTheme(onChange: (theme: CodeTheme) => void): () => void`.
- Produces, from `codeColours.ts`: `NoteCodeColours` (a Tiptap `Extension`) with option `delayMs` (default `200`); plugin key `codeColoursKey`.

- [ ] **Step 1: Move** the highlighter helpers into `shikiTokens.ts` and import them in `HighlightedCodeBlock.tsx`. Discussions, chat and the notes reader must colour exactly as before.
- [ ] **Step 2: Write `codeColours.ts`.** A ProseMirror plugin whose state is a `DecorationSet`. On a doc change it maps the set through the transaction and records the code blocks the change touched (positions whose node is `codeBlock` and whose range meets a changed range of the step maps). After `delayMs` with no further change it highlights only those blocks: `highlightCode(node.textContent, resolveShikiLanguage(node.attrs.language), currentCodeTheme())`. It applies the result only if that block's text and language are unchanged at that moment, as `Decoration.inline` spans (`style="color:…"`, italic and bold from `fontStyle` 1 and 2) in a transaction with `addToHistory: false`. On editor creation it colours every code block once. A change of language recolours that block; `watchCodeTheme` recolours all. A block with no known language gets no decorations. Nothing is computed while a key is handled: the plugin only records positions.
- [ ] **Step 3: Register** `NoteCodeColours` in `extensions/index.ts`, so the card and the page both colour.
- [ ] **Step 4: Checks.** Web typecheck, eslint and prettier on touched files; journey 19 and 25 (they type into the notes editor; unchanged files). Expected: PASS.
- [ ] **Step 5: Hand check (Review Focus 2).** In a note, paste a 2,000-line JavaScript block and type 30 characters fast in its middle: every key appears at once, and the Chrome Performance panel shows no long task over 50ms during the typing. Colours match the reader's for the same code in github-dark and, after a theme switch, github-light. Changing the language recolours. Undo does not step through colouring.
- [ ] **Step 6: Commit** `feat(notes): code is coloured in the editor while it is typed`.

### Task 3: The page shell

**Files:**

- Create: `apps/web/src/components/lesson-editor/lesson-editor.css` (tokens for dark and light, motion, reduced motion)
- Create: `apps/web/src/components/lesson-editor/partIdentity.ts`, `PartTile.tsx`, `PartHeader.tsx`, `PartFrame.tsx`, `SidePanel.tsx`, `InnerList.tsx`, `chips.tsx`, `useStoredLayoutState.ts`
- Modify: `apps/web/src/courses/lesson-edit/lessonEditParts.ts` (`LessonEditPart = LessonPartKind`)
- Modify: `apps/web/src/courses/lesson-edit/LessonEditSideList.tsx` (tiles, icons-only state, toggle)
- Modify: `apps/web/src/courses/lesson-edit/LessonEditTopBar.tsx` (no breadcrumb)
- Modify: `apps/web/src/courses/lesson-edit/LessonEditWorkspace.tsx` (rail state, each part in a `PartFrame` with a `PartHeader`)
- Modify: `apps/web/src/courses/lesson-edit/useLessonPartBadges.ts` (Content shows its type label; Quiz counts quizzes)

**Interfaces:**

- Produces (`components/lesson-editor/`):
  - `type LessonPartKind = "content" | "description" | "resources" | "notes" | "quiz" | "practice"`; `PART_ICONS: Record<LessonPartKind, Icon>`.
  - `PartTile({ part, size }: { part: LessonPartKind; size: "sm" | "md" | "lg" }): JSX.Element`: 24/32/40px, radius 7/9/11, icon 14/16/20, `aria-hidden`.
  - `type RailState = "open" | "icons"; type PanelState = "open" | "closed"; type ListState = "open" | "strip" | "closed"`.
  - `LESSON_EDIT_STORAGE = { rail: "veolms-lesson-edit-rail", panel: (part: LessonPartKind) => string, list: (part: LessonPartKind) => string }`.
  - `useStoredLayoutState<T extends string>(key: string, allowed: readonly T[], fallback: T, options?: { forceOnLoad?: T }): [T, (next: T) => void]`: `useSyncExternalStore` over localStorage and the `storage` event; reads and writes in `try`; `forceOnLoad` is the value used until the first set (the below-1200px rule).
  - `PanelToggleProps = { panelId: string; open: boolean; onToggle: () => void; label: string; icon: Icon }`.
  - `PartHeader({ part, title, facts, actions, panelToggle }: { part: LessonPartKind; title: string; facts: ReactNode; actions?: ReactNode; panelToggle?: PanelToggleProps }): JSX.Element`: a large tile, an `h2` title, a facts line, actions on the right, the toggle last.
  - `PartFrame({ header, list, panel, children }: { header: ReactNode; list?: { state: ListState; node: ReactNode }; panel?: { open: boolean; width: 320 | 340; node: ReactNode }; children: ReactNode }): JSX.Element`: two columns (work, panel); the work column is the header above a `list | main` split; `main` scrolls on its own.
  - `SidePanel({ id, title, closeLabel, onClose, open, children }: { id: string; title: string; closeLabel: string; onClose: () => void; open: boolean; children: ReactNode }): JSX.Element`: `<aside id aria-labelledby>` with an `h2` title, `inert` when closed.
  - `InnerList({ title, state, onStateChange, newAction, children }: { title: string; state: ListState; onStateChange: (next: ListState) => void; newAction?: ReactNode; children: ReactNode }): JSX.Element`: `<section aria-label={title}>`; head: strip toggle ("Shrink the list" or "Show the list"), `h3` title, "Close the list"; `inert` when closed.
  - `StatusWord({ tone, children }: { tone: "live" | "draft" | "changes"; children: string }): JSX.Element`; `SolidPill({ tone, children }: { tone: "easy" | "medium" | "hard" | "kind"; children: ReactNode }): JSX.Element`.
- Produces (top bar): `LessonEditTopBarProps` loses `courseTitle` and `sectionTitle`.

- [ ] **Step 1: The kit and its CSS.** Tokens as CSS variables (`--part-content` … `--part-practice`, `--part-glyph`, the status and pill colours) under `:root` and `:root[data-theme="light"]` with the Global Constraints values; the grid transitions and the reduced-motion off-switch. `PartTile.tsx` and `chips.tsx` import the CSS.
- [ ] **Step 2: The rail.** `LessonEditSideList` reads `useStoredLayoutState(LESSON_EDIT_STORAGE.rail, ["open","icons"], "open")`. Head: the app's sidebar toggle (`shell/SidebarToggleIcon`) labelled "Shrink lesson parts to icons" / "Show lesson part names" with `aria-expanded`, then "Lesson parts". Items: `PartTile size="sm"`, name, count, unsaved dot. In icons mode the name and count move to `sr-only` and the item gets a `title`, so its accessible name still starts with the part label. Group label "Learn and practise" shows only when open. Arrow keys and Enter work as built. The selected state keeps the `layoutId` indicator.
- [ ] **Step 3: The top bar.** A quiet "Curriculum" link with `ArrowLeft` (keeps `confirmLeave`), the title edited in place as built, a `StatusWord` "Published" or "Draft", then "Preview as learner" (quiet) and "Save lesson" (primary, `FloppyDisk` icon). Height 56px. No course or section names, no "Free preview" pill.
- [ ] **Step 4: Frames and headers.** In `LessonEditWorkspace`, each part view is wrapped in `PartFrame` with a `PartHeader` (title = part label, facts from `useLessonPartBadges` until Tasks 4-6 give real facts). Parts stay mounted once opened, as built. Badges: Content shows its content type label ("Video", "Audio", "Image", "Doc") when filled; Resources shows the number; Quiz shows the number of quizzes in the lesson (Task 5's `useLessonQuizzes` replaces this count when it lands).
- [ ] **Step 5: Checks.** Web typecheck; eslint and prettier on touched files; journey 27. Expected: PASS (its part button and the notes' buttons keep their names).
- [ ] **Step 6: Hand check (Review Focus 3 and 4).** Shrink the rail, reload: it stays icons; set `localStorage["veolms-lesson-edit-rail"]="nonsense"`, reload: open, no error in the console; block storage in DevTools: the page works with defaults. With reduced motion emulated, shrinking is instant. Every part shows its tile and header; colours pass in light theme.
- [ ] **Step 7: Commit** `feat(web): the Edit lesson page gets part tiles, a rail that shrinks to icons, and part headers`.

### Task 4: Notes, option B

**Files:**

- Create: `apps/web/src/lesson-notes/editor/NotePanel.tsx` ("This note": actions, then Block and Outline tabs)
- Create: `apps/web/src/lesson-notes/editor/NoteActionsPill.tsx` (the floating pill)
- Modify: `apps/web/src/lesson-notes/editor/NotesPageLayout.tsx` (rail | note | panel in a `PartFrame`)
- Modify: `apps/web/src/lesson-notes/editor/NotesEditorSession.tsx` (builds `NoteActionsModel`; `autoFocus`; page chrome props)
- Modify: `apps/web/src/lesson-notes/editor/NotesEditor.tsx` (passes the new props)
- Modify: `apps/web/src/lesson-notes/editor/settings/NotesSettingsPanel.tsx` (`outline` prop)
- Modify: `apps/web/src/courses/lesson-edit/LessonEditWorkspace.tsx` (owns the notes panel state and header; `autoFocus` on a `?part=notes` load)
- Modify (approved, spec §9): `apps/web/tests/journeys/27-lesson-edit-page.spec.ts` (`notesButton` presses Save and Publish note in the right panel)

**Interfaces:**

- Consumes: Task 3 `PartFrame`, `PartHeader`, `SidePanel`, `StatusWord`, `useStoredLayoutState`, `LESSON_EDIT_STORAGE.panel("notes")`.
- Produces:
  - `interface NoteActionsModel { stateWords: string; state: NotesSaveState; busy: boolean; canSave: boolean; saving: boolean; onSave: () => void; canPublish: boolean; publishing: boolean; onPublish: () => void; previewing: boolean; onTogglePreview: () => void; canDelete: boolean; onDelete: () => void }`.
  - `interface NotesPageChrome { header: ReactNode; panelId: string; panelOpen: boolean; onPanelOpenChange: (open: boolean) => void }`.
  - `NotesEditorProps` and `NotesEditorSessionProps` gain `pageChrome?: NotesPageChrome` and `autoFocus?: boolean`.
  - `NotePanel({ id, editor, actions, onClose, onEditQuiz, onEditLab, onChangeLink }: NotesSettingsPanelProps & { id: string; actions: NoteActionsModel; onClose: () => void }): JSX.Element`.
  - `NoteActionsPill({ actions, onOpenPanel, animate }: { actions: NoteActionsModel; onOpenPanel: () => void; animate: boolean }): JSX.Element`: `role="group"` named "Note actions".
  - `NotesSettingsPanelProps` gains `outline?: "auto" | "never"` (default `"auto"`; `"never"` shows "Settings follow the block the cursor is in." in plain text instead of the outline).

- [ ] **Step 1: Change journey 27 (approved).** `notesButton(page, name: "Save" | "Publish note")` returns `page.getByRole("complementary", { name: "This note" }).getByRole("button", { name, exact: true })`; the three `notesButton(editPage, "Publish")` calls pass `"Publish note"`. `saveStatus` is unchanged. No other line changes.
- [ ] **Step 2: Run journey 27.** Expected: FAIL at the first `notesButton(editPage, "Save")` (no "This note" panel yet).
- [ ] **Step 3: Build `NotePanel`.** Top: the `role="status"` save-state words (`NOTES_SAVE_STATE_WORDS`, unchanged text) with a decorative dot; "Publish note" (primary; disabled as Publish is today); "Save"; "Preview" (`aria-pressed`, "Back to editing" while previewing); a ⋯ button "More note actions" opening a menu with "Delete notes" (only when saved, as today; it opens the existing confirm dialog). Below: a tablist "Panel view" with tabs "Block" (`NotesSettingsPanel outline="never"`) and "Outline" (`OutlineSettings`); the tab choice is not remembered. Header "This note" with "Close panel".
- [ ] **Step 4: Build `NoteActionsPill`.** Shown only while the panel is closed, top right of the note column: status word, "Publish note", "Open panel". It fades and moves 4px over 200ms only when `animate` is true (the person just closed the panel).
- [ ] **Step 5: Re-lay `NotesPageLayout`.** `PartFrame` with `pageChrome.header`, the slim vertical tool rail and the note in the work column, `NotePanel` as the panel (340px). Undo and redo stay at the top of the note column; the old actions row and the "Block settings" popover go. Below 960px of work width the panel starts closed. `NotesEditorSession` builds one `NoteActionsModel` for both the panel and the pill; the card layout keeps its actions row unchanged. Ctrl or Cmd + S keeps working with the panel closed.
- [ ] **Step 6: Wire the page.** `LessonEditWorkspace` owns `useStoredLayoutState(LESSON_EDIT_STORAGE.panel("notes"), ["open","closed"], "open")` and passes `pageChrome` with the Notes `PartHeader` (facts: ideas, quizzes and labs of the saved draft, plus `StatusWord tone="changes"` "Unsaved changes" while `notesUnsaved`; panel toggle "Note panel"). `autoFocus` is true when the page loaded with `?part=notes`; the session then runs `editor.commands.focus("start")` once the editor exists.
- [ ] **Step 7: Run journey 27, then 19, 24 and 25** (the card's notes). Expected: PASS.
- [ ] **Step 8: Checks and hand check (Review Focus 1, 4, 5).** Web typecheck, eslint, prettier. Type in a note, close the panel: the text and the unsaved state stay, the pill shows "Publish note", and it publishes. Store the panel closed, open `?part=notes` directly: the cursor is in the note and the pill shows. Reduced motion: no pill animation.
- [ ] **Step 9: Commit** `feat(notes): the note's actions and block settings sit in one closable panel`.

### Task 5: Quiz part

**Files:**

- Create: `apps/web/src/courses/lesson-edit/useLessonQuizzes.ts`
- Create: `apps/web/src/courses/lesson-edit/parts/LessonQuizPart.tsx`
- Create: `apps/web/src/quizzes/part/QuizPartHeader.tsx`, `QuizQuestionRows.tsx`, `AddQuestionChoices.tsx`, `QuizDetailsFold.tsx`, `QuizSettingsBody.tsx`
- Modify: `apps/web/src/quizzes/QuizAuthoringPanel.tsx` (the `look="part"` render path; the classic path is unchanged)
- Modify: `apps/web/src/lesson-notes/editor/NoteBuilderPanel.tsx` (quiz: `look="part"` with a settings column)
- Modify: `apps/web/src/courses/lesson-edit/LessonEditWorkspace.tsx` (Quiz part uses `LessonQuizPart`)
- Modify (approved addition, spec §9): `apps/web/tests/journeys/27-lesson-edit-page.spec.ts`

**Interfaces:**

- Consumes: Task 3 kit; `useCourseQuizAssignments`, `useQuiz`, `useLessonNoteDraft`, `useNoteLinks` (existing services).
- Produces:
  - `interface LessonQuizItem { quizId: string; title: string; questionCount: number | null; status: "published" | "draft"; usedIn: "lesson" | "note" }`; `useLessonQuizzes(courseId: string, lessonId: string, enabled: boolean): { items: LessonQuizItem[]; hasLessonQuiz: boolean; isLoading: boolean }`: the lesson's assigned quiz first (`usedIn: "lesson"`), then each quiz the saved note draft links, once, in note order (`usedIn: "note"`, status `"draft"` when its link problem is `"unpublished"`).
  - `type QuizUsedIn = { kind: "lesson" } | { kind: "note"; onOpenNote: () => void }`.
  - `QuizAuthoringPanel` props gain `look?: "classic" | "part"` (default `"classic"`), `settingsContainer?: HTMLElement | null` (part look: the settings render into it through `createPortal`; `null` renders none), `usedIn?: QuizUsedIn`, `previewHref?: string | null`.
  - `LessonQuizPart({ courseId, courseSlug, lessonId, lessonNumber, lessonTitle, onOpenNotes }: { courseId: string; courseSlug: string; lessonId: string; lessonNumber: number; lessonTitle: string; onOpenNotes: () => void }): JSX.Element`.

- [ ] **Step 1: Add to journey 27 (approved).** After `saveStatus(editPage, "Published")` and before `editPage.close()`: click `notes.getByText(QUESTION)`, press "Edit quiz here", in `quizPanel` click the row "Who answers a request?" to open it, replace its "Question prompt" with "Who answers a request first?", press "Done editing question", press `quizPanel.getByRole("button", { name: "Publish changes" })`, expect `quizPanel.getByText("Unpublished changes")` to have count 0, press "Done". In the learner part, after the notes open: `await expect(page.getByText("Who answers a request first?")).toBeVisible()`.
- [ ] **Step 2: Run journey 27.** Expected: FAIL at the question row click (questions are not rows that open yet) or at "Publish changes".
- [ ] **Step 3: STOP, ask the owner.** The approved Add question look (four large choices) removes the "Add question" button that journey 27 presses twice (lines 108-111). Ask: "The quiz redesign shows the question types as four large buttons under 'Add question'. Journey 27 presses an 'Add question' button. Should I change those two steps to press 'Single choice'?" Wait for a yes before Step 4's Add question change; until then keep a button named "Add question" that adds a single-choice question.
- [ ] **Step 4: Build the part look** of `QuizAuthoringPanel` from the new `quizzes/part/` pieces, using the panel's existing state and mutations:
  - `QuizPartHeader`: the title edited in place (`aria-label="Quiz title"`); facts: `StatusWord` Published or Draft, "N questions", "N points" as separate elements, `StatusWord tone="changes"` "Unpublished changes" while a draft waits; actions "Preview" (a link to `previewHref`, new tab; left out when null) and the one primary "Publish changes" (or "Publish" before the first publish), reusing `renderPublishChangesButton`.
  - `QuizQuestionRows`: numbered rows with the prompt, the type as `SolidPill tone="kind"` (labels "Single choice", "Multiple choice", "True or false", "Short answer"), the points, and a caret; clicking a row opens today's question editor inside it ("Question prompt", "Option N", "Done editing question" keep their names).
  - `AddQuestionChoices`: heading "Add question", four large buttons with the Global Constraints labels and lines (subject to Step 3).
  - `QuizDetailsFold`: a `<details>` "Quiz details" / "Description and instructions for learners", closed by default, holding description and instructions.
  - `QuizSettingsBody` (portalled into `settingsContainer`): "Quiz visibility" select unchanged, the free preview note (`lessonPreviewElsewhere`), the assignment settings the classic card shows for a lesson quiz, and where it is used: "In this lesson", or "In a note" with a button that calls `onOpenNote`.
  - Translucent chips, the "Quiz builder" eyebrow and the "Active quiz" select are not drawn in the part look.
- [ ] **Step 5: Build `LessonQuizPart`.** `PartFrame` with header (facts "N quizzes", "N published"; actions "Quiz list" while the list is closed, and the "Quiz settings" toggle), `InnerList` "Quizzes in this lesson" (`LESSON_EDIT_STORAGE.list("quiz")`) with a large "New quiz" on top and one row per `LessonQuizItem` (number, title, "N questions", status word), and the "Quiz settings" `SidePanel` (320px, `LESSON_EDIT_STORAGE.panel("quiz")`, `forceOnLoad: "closed"` below 1200px, close label "Close settings"). The chosen quiz is local state; every quiz opened once stays mounted and hidden, so switching never drops an edit. The lesson quiz renders with `courseId`, `lessonId`; a note quiz with `initialQuizId` and `forNote`. "New quiz" opens the lesson's quiz builder in create mode when `hasLessonQuiz` is false; otherwise it is disabled with the title "This lesson has its quiz. Make more quizzes from a note's Check yourself." (see the spec gap report). `previewHref`: the lesson quiz gets `getCoursePlayerPath(courseSlug, lessonNumber, { view: "quiz" })`, a note quiz `getCoursePlayerPath(courseSlug, lessonNumber, { view: "notes" })`; in the note's builder panel `previewHref` is `null`.
- [ ] **Step 6: Restyle `NoteBuilderPanel`.** The quiz body uses `look="part"` with `forNote`, no inner list, and a 320px settings column on the right of the dialog that is always open (no toggle, nothing stored), passed as `settingsContainer`. The rules line "For a note: up to 5 questions, choice questions only, and publish it." and the "Done" button stay. The lab body is unchanged here.
- [ ] **Step 7: Run journeys 27, 24 and 17.** Expected: PASS.
- [ ] **Step 8: Checks and hand check (Review Focus 1, 3, 5).** Web typecheck, eslint, prettier. Edit a question in quiz 1, switch to quiz 2 and back before the save shows: the edit is there and saved. Close the list and the settings, reload: "Quiz list" and the settings toggle are on screen. At 1100px wide, `?part=quiz` opens with settings closed.
- [ ] **Step 9: Commit** `feat(quizzes): the Quiz part lists the lesson's quizzes and puts questions first`.

### Task 6: Practice, Content, Description and Resources

**Files:**

- Modify: `apps/web/src/coding-practice/authoring/LessonPracticePanel.tsx` (page layout: `InnerList`, chips, no tinted header)
- Modify: `apps/web/src/coding-practice/authoring/ExerciseWorkbench.tsx` (`renderHeading` gets structured facts)
- Modify: `apps/web/src/courses/lesson-edit/LessonEditWorkspace.tsx` (Practice, Description and Resources headers)
- Modify: `apps/web/src/courses/lesson-edit/LessonEditContentPart.tsx` (header, "Content settings" panel)
- Modify: `apps/web/src/courses/lesson-edit/parts/LessonContentPart.tsx` (`renderSettings`)
- Modify: `apps/web/src/courses/curriculum/LessonContentTypeSelector.tsx` (`variant="compact"`)

**Interfaces:**

- Consumes: Task 3 kit.
- Produces:
  - `ExerciseWorkbench` `renderHeading` argument gains `facts: { kind: string; language: string; state: "draft" | "live"; versionNumber: number; liveVersionNumber: number | null }` (the `status` string stays for other callers).
  - `LessonPracticePanelProps` gains `listState?: ListState` and `onListStateChange?: (next: ListState) => void` (page layout).
  - `LessonContentPartProps` gains `renderSettings?: (settings: ReactNode) => ReactNode`; in page layout the content type, visibility and free preview controls go to it instead of the right column.
  - `LessonContentTypeSelector` gains `variant?: "cards" | "compact"` (default `"cards"`); compact is a segmented row with the same `role="radio"` items and labels.

- [ ] **Step 1: Practice.** In page layout: no "Coding practice" header and no tint behind "Add lab"; an `InnerList` "Labs in this lesson" (`LESSON_EDIT_STORAGE.list("practice")`) with "New lab" as a `Button variant="quiet"` (opens today's create form; "Create with AI" stays beside it when available); each row: number, title, `KIND_SHORT`, `SolidPill` for difficulty, `StatusWord` "Live" or "Draft" ("Live" with `tone="changes"` and "Unpublished changes" when `hasUnpublishedChanges`), and "Only in notes" with a small amber `Notepad` icon. The lab header (via `renderHeading`): title, status word, kind, language; actions "Try as student", "Check tests", "Publish version N" (the only accent button). `LabPlacementSwitch` becomes a full-width switch row "Show in the lesson's lab list". The Practice part header shows "N labs", "N live", "N draft" and "Lab list" while the list is closed. Practice has no right panel.
- [ ] **Step 2: Content.** `PartHeader` facts: the content type label, the duration when known, the status word; panel toggle "Content settings". The work column holds the player, the file row and the thumbnail row (the existing control, in one place PR #490's row can replace). A "Content settings" `SidePanel` (340px, `LESSON_EDIT_STORAGE.panel("content")`, close label "Close settings") holds the compact content type selector, Visibility (Published, Draft) and Free preview, through `renderSettings`. All still save with "Save lesson".
- [ ] **Step 3: Description and Resources.** Description: header facts "N words" and "Saved" or "Unsaved changes"; the inline editor as built. Resources: header facts "N files" and the total size; the drop zone and list as built. Neither has a panel.
- [ ] **Step 4: Checks.** Web typecheck, eslint, prettier; journeys 27, 13 and 26. Expected: PASS.
- [ ] **Step 5: Hand check (Review Focus 1, 3).** Change the content type with the settings panel open, close the panel: the unsaved dot stays and "Save lesson" saves it. Close the lab list and the content settings, reload: "Lab list" and "Content settings" are on screen. No translucent chip left on Practice.
- [ ] **Step 6: Commit** `feat(web): Practice, Content, Description and Resources get part headers and the approved chips`.

### Task 7: Ways in

**Files:**

- Modify: `apps/web/src/learning/workspace/hooks/useLessonEditPath.ts` (the Edit lesson page, with a part)
- Modify: `apps/web/src/learning/workspace/hooks/useLessonHeader.tsx` ("Edit" or "Edit notes")
- Modify: `apps/web/src/learning/LearningWorkspace.tsx` (passes `notesStageShown`; builds the menu's edit link per lesson)
- Modify: `apps/web/src/learning/LessonCardActionsMenu.tsx`, `apps/web/src/learning/CurriculumLessonCard.tsx`, `apps/web/src/learning/CurriculumLessonRows.tsx`, `apps/web/src/learning/Curriculum.tsx` (thread `editLessonOf`)
- Modify: `apps/web/src/courses/course-editor/CurriculumStepPanel.tsx` (card button order) and `apps/web/src/courses/lesson-edit/EditLessonLink.tsx` (look)
- Create: `apps/web/tests/journeys/28-edit-lesson-ways-in.spec.ts`
- Modify (approved addition, spec §9): `apps/web/tests/journeys/24-notes-quiz-and-lab.spec.ts` (one new `test(...)`)
- Modify: `apps/web/tests/journeys/README.md` (rows for 28 and the 24 addition)

**Interfaces:**

- Consumes: `getLessonEditPath(courseId, lessonId, part?)` (`courses/courseEditorRouting.ts:40`).
- Produces:
  - `useLessonEditPath({ user, course, lessonId }): ((part: "content" | "notes") => string) | null`: the same gate as today (a curriculum permission on the course, never in Student view); the function returns `getLessonEditPath(course.id, lessonId, part)`. `sectionId` is no longer needed.
  - `UseLessonHeaderArgs` gains `notesOpen: boolean`; `lessonEditPath` becomes `lessonEditHref: ((part: "content" | "notes") => string) | null`.
  - `LessonCardActionsMenuProps` gains `editLesson?: { onOpen(): void } | null`; `CurriculumLessonCardProps` gains `editLesson?: { onOpen(): void } | null`; `CurriculumLessonRowsProps` and the `Curriculum` props gain `editLessonOf?: (lessonNumber: number) => { onOpen(): void } | null`.

- [ ] **Step 1: Write journey 28** `28-edit-lesson-ways-in.spec.ts`, two tests, as admin on a course whose lesson 1 has published notes (written through the control server as journey 19 does):
  - "staff open Edit lesson from a lesson card's More menu": `openLesson(page, course, 1)`, hover `lessonInList(page, 1)`, press "More for Lesson 1"; the first `menuitem` is "Edit lesson"; press it; expect URL `/courses/<id>/edit/lessons/<lessonId>?part=content` in the same page, and `navigation "Lesson parts"` button `/^Content/` has `aria-current="page"`.
  - "staff press Edit notes over the note viewer": open the lesson, open Notes from the More menu, press `getByRole("link", { name: /^Edit notes/ })`; expect `?part=notes` in the same page and `getByRole("textbox", { name: "Lesson notes" })` to be focused; `page.keyboard.type("Ready.")` shows "Ready." in the note.
- [ ] **Step 2: Add to journey 24** `test("staff make a note's quiz and lab with New quiz and New lab", ...)`: open the card's Notes tab (the file's `openNotesTab`), click into the note, press "Check yourself", in "Add a quiz" press "New quiz", "Create and write it"; in "Edit quiz" add one single-choice question, set "Quiz visibility" to Published, press "Done"; press "Lab", "New lab", fill "Lab title", "Create and write it"; in "Edit lab" write the starter, answer and one test as journey 27 does, "Publish version 1", "Done"; expect both titles in the note, then Save and Publish the notes.
- [ ] **Step 3: Run journeys 28 and the new 24 test.** Expected: 28 FAILS (no "Edit lesson" menu row); the 24 test PASSES (the flow exists on this branch; it is new coverage the owner approved).
- [ ] **Step 4: Implement.** `useLessonEditPath` as in Interfaces. The header link reads "Edit notes" (`aria-label` `Edit notes: <title>`) while `notesOpen`, going to `part("notes")`, else "Edit" to `part("content")`; same tab through `onOpenLessonEditor`, as today. `LearningWorkspace` builds `editLessonOf` from the same function and `getLessonUuid`, navigating in the same tab. `LessonCardActionsMenu` draws "Edit lesson" (`PencilSimpleLine` icon) as its first row when `editLesson` is set, and counts it in `showMenu`. Curriculum card: the buttons read "Edit lesson", Save (primary), Cancel, then delete and collapse; "Edit lesson" keeps opening a new tab (spec §10.1).
- [ ] **Step 5: Run journeys 28, 24, 18, 19 and 27.** Expected: PASS (18 signs in as a learner and sees no new row).
- [ ] **Step 6: Checks.** Web typecheck, eslint, prettier. Add the two rows to the journeys README.
- [ ] **Step 7: Commit** `feat(web): staff open the Edit lesson page from the lesson menu and the note viewer`.

### Task 8: Curriculum card clean-up (branch `feat/curriculum-card-cleanup`)

This task runs on its own branch, stacked on A + C: `git switch -c feat/curriculum-card-cleanup feat/lesson-edit-page` after Task 7 is committed. Nothing in it goes on `feat/lesson-edit-page`.

**Files:**

- Modify: `apps/web/src/courses/curriculum/LessonStudioEditor.tsx` (no tabs; Description full width under the video; Resources under Free preview)
- Modify: `apps/web/src/courses/course-editor/CurriculumStepPanel.tsx` (drop `quizSection`, `practiceSection`, `notesSection` from both card call sites; the collapsed row's "Edit lesson")
- Modify: `apps/web/src/courses/lesson-edit/parts/LessonContentPart.tsx` (card layout: compact content type row, Resources slot)
- Modify (approved, spec §9): `apps/web/tests/journeys/19-lesson-notes.spec.ts`, `24-notes-quiz-and-lab.spec.ts`, `25-notes-ideas.spec.ts` (their "open Notes" helpers only)
- Create: `apps/web/tests/journeys/29-curriculum-card.spec.ts`
- Modify: `apps/web/tests/journeys/README.md`

**Interfaces:**

- Consumes: Task 6 `LessonContentTypeSelector variant="compact"`; Task 7 card button order.
- Produces: `LessonStudioEditorProps` loses `quizSection`, `practiceSection`, `notesSection`; `descriptionSection` and `resourcesSection` are drawn always, without tabs.

- [ ] **Step 1: Write journey 29** `test("staff edit a lesson's description and add a resource on the curriculum card, and a learner sees both", ...)`: as admin open `/courses/<id>/edit/curriculum`, open "1. Lesson 1"; expect no `tab` and no button named "Notes", "Quiz" or "Practice" in the card; write "Steep for three minutes." in the Description editor; add a resource file through the Resources "Choose files" input (`setInputFiles`), expect its name in the list; press "Save"; then as a learner with the course, open lesson 1: the description text is visible and the More menu's "Resources (1)" lists the file.
- [ ] **Step 2: Change the "open Notes" helpers (approved)** of 19, 24 and 25 to `page.goto(\`/courses/${course.id}/edit/lessons/${lessonId}?part=notes\`)` and wait for the "Lesson notes" textbox; nothing else in those files changes.
- [ ] **Step 3: Run journeys 29, 19, 24 and 25.** Expected: 29 FAILS (the card still has tabs). 19, 24 and 25 will also fail where they press the notes' "Publish" beside the status and where 19 leaves through the "Pricing" tab (see the gap report): STOP and ask the owner, with the exact steps, before touching any other line.
- [ ] **Step 4: Implement the card.** Remove the tabs row and its state. Description full width below the video, edited in place, saved with the card's Save; Cancel discards an unsaved description (`handleCancelLessonDescriptionEdit`). Resources (drop zone and list) in the right column under Free preview; uploads and removals save at once and Cancel does not undo them (§9a.2). Content type is the compact Video, Audio, Image, Doc row. Buttons: "Edit lesson", Save (primary), Cancel, delete, collapse; a collapsed row shows "Edit lesson" too (it already does; keep it visible, not hover-only).
- [ ] **Step 5: Run journeys 29, 19, 24, 25, then re-run 04, 07, 13 and 05.** Expected: PASS, except 05's known "moves between course editing steps" failure.
- [ ] **Step 6: Checks.** Web typecheck, eslint, prettier; journeys README rows for 29 and the changed open step of 19, 24, 25.
- [ ] **Step 7: Commit** `feat(web): the curriculum lesson card loses its tabs; Description and Resources are edited in place`.
