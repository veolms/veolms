# Edit lesson page and note-made quizzes and labs: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Staff edit one lesson on its own full-screen page (side list of parts, each part full size, notes as a three-column editor), and create a new quiz or a note-only lab from inside the note editor.

**Architecture:** Two small API changes (a lesson `details_version` check; a `note_only` flag on coding assignments with learner-list filters), then web work in six tasks that moves the lesson form and save logic out of the curriculum files into shared pieces, mounts them on a new route, rearranges the notes editor for the full page, and opens the existing quiz and lab builders in a panel inside the notes area.

**Tech Stack:** Fastify + Kysely + Postgres (API), Zod contracts in `packages/contracts`, React Router + TanStack Query + Tiptap (web), `node --test` (API unit and flow tests), Playwright (journeys).

**Spec:** `docs/superpowers/specs/2026-12-04-lesson-edit-page-design.md` (approved 2026-12-04). Read it before any task; section numbers below (§) point into it.

## Global Constraints

- Branch `feat/lesson-edit-page`, worktree `.worktrees/lesson-edit-page`, base `feat/notes-idea-editor` c568a66a. Never commit or push to `dev` or `development`. Nothing is pushed until the owner's hand check passes.
- Follow `AGENTS.md` and `apps/web/AGENTS.md`: contracts from `@veolms/contracts`; web data through `services/<domain>/` (`*.service.ts`, `*.queries.ts`, `*.mutations.ts`); API layered as routes → controller → service → repository.
- No frontend unit tests, no unit-test runners under `apps/web`. Browser tests are journeys, found by role, label or visible text, never CSS class.
- Do not change, skip or delete any existing test. If an existing test fails, stop and report whether the app or the test is wrong.
- Test DBs: flows use a private DB prefix (`veolms_flow_lessonpage`), journeys `veolms_e2e_lessonpage`. Never migrate or seed `veolms`. Journey ports via `JOURNEY_*_PORT` env vars; check ports are free before a browser run. Do not touch ports 43950, 4400, 4491, 43980.
- Committing files under `docs/superpowers/` needs `git add -f`. If the pre-commit hook leaves a "lint-staged automatic backup" stash, drop only your own, by SHA.
- Copy (exact): 409 message "This lesson was changed in another tab or by someone else. Reload to see it."; draft offer "You have unsaved changes from <time>, made before someone else saved. Restore them?"; builder rule line "For a note: up to 5 questions, choice questions only, and publish it."; markers "Only in notes", "Only in notes · not in any note yet", "In a note"; switch "Show in the lesson's lab list"; disabled button title "Save the lesson first".
- Error code names (exact): `LESSON_CHANGED` (409), `NOTE_ONLY_HAS_SUBMISSIONS` (409).
- New route: `/courses/:courseId/edit/lessons/:lessonId`, route id `course-lesson-edit`, query `?part=content|description|resources|notes|quiz|practice`.
- Commit trailer: `Co-Authored-By: <your model> <noreply@anthropic.com>`.

## Review Focus

1. A save in one tab, then a save in the other tab with the old version → 409 and the message, nothing written; then reload → the newer data shows. (Task 1 flow test; Task 3 manual check.)
2. The page's own upload or a reorder in the curriculum tab between two saves on the page → the second save succeeds. (Task 1 flow test.)
3. A note-only lab never shows in any learner list or count, but the note and `/practice/<course>/<assignment>` still open it and a pass is accepted. (Task 2 flow test; Task 9 journey.)
4. Closing the page tab with unsaved notes or unsaved lesson fields asks first; switching parts never loses unsaved work. (Task 5 manual check list in the hand-check guide.)
5. A quiz created from the note but not published → the note's Publish refuses with the existing `NOTE_LINK_INVALID`, and the block's warning card says so as soon as the builder panel closes. (Task 7 journey step in Task 9.)

---

### Task 1: Lesson details version check (API)

**Files:**

- Create: `packages/database/migrations/20261204100000-lesson-details-version.ts`
- Modify: `packages/database/src/schema/` (the `course_lessons` table interface: `details_version: Generated<number>`)
- Modify: `packages/contracts/src/course/course.ts` (`courseLessonSchema`, `updateCourseLessonRequestSchema`)
- Modify: `packages/contracts/src/course/lesson-content.ts` (`setLessonContentRequestSchema`, `lessonContentsResponseSchema`)
- Modify: `apps/api/src/modules/courses/curriculum/` (routes, service, repository for `updateCourseLesson` and `setLessonContent`)
- Modify: the editor data mapping behind `GET /courses/:id/editor` so each lesson carries `detailsVersion`
- Test: `apps/api/test/flows/54-lesson-edit-page.flow.test.ts` (new), unit test next to the curriculum service

**Interfaces:**

- Produces: `courseLessonSchema.detailsVersion: z.number().int().nonnegative().optional()`; `updateCourseLessonRequestSchema.expectedDetailsVersion: z.number().int().nonnegative().optional()`; `setLessonContentRequestSchema.expectedDetailsVersion` (same); both responses carry `detailsVersion: number`; error `409 { code: "LESSON_CHANGED" }`.

- [ ] **Step 1: Write the failing flow test** `54-lesson-edit-page.flow.test.ts`, describe "lesson details version":
  - `PATCH` with `expectedDetailsVersion: 0` on a new lesson → 200, response `detailsVersion === 1`.
  - second `PATCH` with `expectedDetailsVersion: 0` → 409, `code === "LESSON_CHANGED"`, title unchanged in `GET /courses/:id/editor`.
  - `PUT .../contents/document` with `{ body: "x", expectedDetailsVersion: 1 }` → 200, `detailsVersion === 2`.
  - `PUT .../contents/video` with only `mediaId` → version unchanged (still 2); reorder lessons → still 2; next `PATCH` with `expectedDetailsVersion: 2` → 200.
  - `PATCH` without `expectedDetailsVersion` → 200 (old callers work).
- [ ] **Step 2: Run** `pnpm --filter @veolms/api test:flows` with the private DB prefix, only file 54. Expected: FAIL (unknown field / no version).
- [ ] **Step 3: Implement.** Migration adds `course_lessons.details_version integer not null default 0`. The update and set-content repository calls run `update ... set details_version = details_version + 1 where id = ? and (? is null or details_version = ?) returning details_version` inside the existing transaction; zero rows with a given expected version → throw the app's conflict error with code `LESSON_CHANGED`. Set-content bumps only when `body` is present. Reorder and media-only writes do not touch it.
- [ ] **Step 4: Run** file 54 and `pnpm test:api`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(lessons): lesson saves carry a details version and refuse an older one`.

### Task 2: Note-only labs (API)

**Files:**

- Create: `packages/database/migrations/20261204110000-coding-assignment-note-only.ts`
- Modify: `packages/database/src/schema/coding-practice.schema.ts` (`note_only: Generated<boolean>`)
- Modify: `packages/contracts/src/coding-practice.ts` (`codingAssignmentSchema`, `courseCodingExerciseSchema.lectures[]`, `createCodingExerciseRequestSchema`, new `updateCodingAssignmentPlacementRequestSchema`)
- Modify: `apps/api/src/modules/coding-practice/authoring/authoring.service.ts`, `coding-practice.routes.ts`, `coding-practice.controller.ts`
- Modify: `apps/api/src/modules/coding-practice/shared/coding.repository.ts`: every learner-facing list and count (`listCoursePractice`, `listLecturePractice`, `listPublishedAssignments`, `listCoursesWithPractice`, `listMyStates`, `listPracticeDetails`, and any other query that builds a learner list or count; grep `coding_assignments`)
- Modify: the notes link routes (`link-options`, `links`) to return `noteOnly` for labs
- Modify: any course-level lesson payload that marks a lesson as having labs (grep the course learner service)
- Test: `apps/api/test/flows/54-lesson-edit-page.flow.test.ts` (describe "note-only labs"), unit test next to `authoring.service.ts`

**Interfaces:**

- Produces: `createCodingExerciseRequestSchema.noteOnly: z.boolean().optional()`; `codingAssignmentSchema.noteOnly: z.boolean()`; `courseCodingExerciseSchema.lectures[].noteOnly: z.boolean()` and `.linkedFromNote: z.boolean()` (a published or draft note of that lesson links it); `PATCH /coding-assignments/:assignmentId/placement` body `{ noteOnly: boolean }` → `codingAssignmentSchema`, `409 NOTE_ONLY_HAS_SUBMISSIONS` when turning on with submissions; link-options/links lab items gain `noteOnly: boolean`.

- [ ] **Step 1: Write the failing flow test** (describe "note-only labs"):
  - staff create an exercise with `{ lessonId, noteOnly: true, ... }` and publish it → assignment `noteOnly === true`, `required === false`.
  - learner: lesson lab list, course practice list, Progress practice data → the lab is absent and totals do not include it.
  - learner: `GET /coding-assignments/:id` → 200; submit a passing solution → accepted; Progress counts still exclude it; activity/streak days include the submission day.
  - staff `PATCH .../placement { noteOnly: false }` → learner lists now include it, `required === false`.
  - staff `PATCH .../placement { noteOnly: true }` after that submission → 409 `NOTE_ONLY_HAS_SUBMISSIONS`.
  - `link-options` for that lesson lists the lab with `noteOnly`.
- [ ] **Step 2: Run** file 54. Expected: FAIL.
- [ ] **Step 3: Implement.** Column `note_only boolean not null default false`. Create sets `required = false` whenever `noteOnly`. Placement PATCH under `coding.manage` on the course; turning off sets `required` to what create would give (`false` today, `authoring.service.ts:277`). Learner lists and counts add `where note_only = false`; single-assignment routes do not.
- [ ] **Step 4: Run** file 54, `pnpm test:api`, and the full flow suite with the private prefix. Expected: PASS (report any failure in an unrelated file as pre-existing only after running it alone on the base commit).
- [ ] **Step 5: Commit** `feat(coding-practice): a lab can live only in a lesson's notes`.

### Task 3: Shared lesson save hook (web)

**Files:**

- Create: `apps/web/src/courses/lesson-edit/useLessonSave.ts`
- Modify: `apps/web/src/courses/course-editor/hooks/useLessonHandlers.ts` (`persistLesson` calls the shared hook's save)
- Modify: `apps/web/src/services/courses/` (service functions for PATCH lesson and set content pass `expectedDetailsVersion`; mutations expose `LESSON_CHANGED`)

**Interfaces:**

- Consumes: Task 1 contracts.
- Produces: `useLessonSave(courseId: string): { save(lesson: LessonDraftFields, base: { detailsVersion: number | undefined }): Promise<LessonSaveResult>; isSaving: boolean }` where `LessonDraftFields = { title; description; contentType; contentMediaId; isPreview; isPublished; readingBody?: string }` and `LessonSaveResult = { ok: true; detailsVersion: number } | { ok: false; changedElsewhere: true } | { ok: false; error: ApiError }`. It does the PATCH, then the reading `PUT` (with the old-reading-out-of-description move that `persistLesson` does today), threading the returned version from the first into the second.

- [ ] **Step 1: Move** the save part of `persistLesson` into `useLessonSave` with no behaviour change; the curriculum keeps the returned `detailsVersion` on the lesson in its state.
- [ ] **Step 2: Wire** the 409: the curriculum shows the exact 409 message in its existing toast and keeps the unsaved fields.
- [ ] **Step 3: Verify** `pnpm --filter @veolms/web typecheck`; run journeys 05 and 07 (they save lessons). Expected: PASS, unchanged.
- [ ] **Step 4: Commit** `refactor(web): one lesson save for the curriculum and the lesson page; it refuses an older version`.

### Task 4: Shared lesson parts (web)

**Files:**

- Create: `apps/web/src/courses/lesson-edit/parts/LessonContentPart.tsx` (content-type selector, media workspace, reading editor, document preview, thumbnail, Published, Free preview)
- Create: `apps/web/src/courses/lesson-edit/parts/LessonDescriptionPart.tsx`, `LessonResourcesPart.tsx`
- Modify: `apps/web/src/courses/curriculum/LessonStudioEditor.tsx` and `CurriculumStepPanel.tsx` to draw these parts in today's arrangement

**Interfaces:**

- Produces: each part takes `{ courseId: string; lesson: CourseLesson; draft: LessonDraftFields; onDraftChange(patch: Partial<LessonDraftFields>): void; layout: "card" | "page" }` plus the callbacks `LessonStudioEditor` already receives for media (pass them through unchanged). `layout="card"` reproduces today's look exactly; `layout="page"` is the two-column full-width form of §7.3.

- [ ] **Step 1: Extract** the three parts; the inline card uses `layout="card"`.
- [ ] **Step 2: Verify** typecheck; journeys 05, 07 and 19 pass; open the curriculum on the private hand-check stack and compare a lesson card before/after by eye (no visual change).
- [ ] **Step 3: Commit** `refactor(web): lesson content, description and resources as shared parts`.

### Task 5: The Edit lesson page (web)

**Files:**

- Create: `apps/web/src/courses/lesson-edit/LessonEditPage.tsx`, `LessonEditSideList.tsx`, `LessonEditTopBar.tsx`, `useLessonEditDraft.ts`
- Modify: `apps/web/src/routing/routeDescriptors.ts` and the route registration (route id `course-lesson-edit`, lazy)
- Modify: `CurriculumStepPanel.tsx` (Edit lesson link on each row and in the card header), course editor queries (refetch on window focus)

**Interfaces:**

- Consumes: Task 3 `useLessonSave`, Task 4 parts, existing `QuizAuthoringPanel`, `LessonPracticePanelLazy`, `NotesEditorLazy`, existing course editor query for `GET /courses/:id/editor`.
- Produces: `LessonEditPart = "content" | "description" | "resources" | "notes" | "quiz" | "practice"`; `useLessonEditDraft(courseId, lessonId, serverVersion): { draft; setDraft; outdatedDraft: { savedAt: string } | null; restore(); discard() }` with storage key `<card key>:page`.

- [ ] **Step 1: Route and shell**: top bar (course › section › editable title, status pill, Preview as learner, Save lesson), side list grouped "Lesson" / "Learn & practise" with counts, ✓ and an unsaved dot, work area filling the rest; `?part=` in the URL, default notes if the lesson has notes else content; parts stay mounted once opened; parts the user may not use are left out; below 1024 px the list becomes a menu button.
- [ ] **Step 2: Practice part** at page layout: labs list on the left, selected lab's editor on the right (pass a `layout` prop to `LessonPracticePanel`; card look unchanged).
- [ ] **Step 3: Leaving**: `beforeunload` prompt while lesson fields or notes are unsaved (use `hasUnsavedLessonNotes`). Draft key and outdated-draft offer with the exact copy.
- [ ] **Step 4: Entry points**: an `<a target="_blank" rel="noopener">` "Edit lesson" (pencil-square icon) on each lesson row and in the card header; unsaved lesson → disabled with title "Save the lesson first". The curriculum's editor query refetches on window focus; an open card with unsaved fields keeps them.
- [ ] **Step 5: Verify** typecheck; run journeys 05, 07, 19, 24, 25 (unchanged, must pass). Manually on the private stack: open a lesson in a new tab, edit each part, save, switch back, see the change.
- [ ] **Step 6: Commit** `feat(web): Edit lesson opens a lesson on its own full page`.

### Task 6: Notes as a full editor, with every block's settings (web)

**Files:**

- Modify: `apps/web/src/lesson-notes/editor/NotesEditorSession.tsx` (`layout: "card" | "page"` prop)
- Modify: `apps/web/src/lesson-notes/editor/NotesToolbar.tsx` (vertical rail form for `page`)
- Modify: `apps/web/src/lesson-notes/editor/NotesLayoutPanel.tsx` (split per block into `settings/` files as it grows)
- Create: `apps/web/src/lesson-notes/editor/settings/` one file per block family (text, idea, timeline, callout, code, table, columns, picture, embed-bookmark, math, list, quiz, lab, outline)

**Interfaces:**

- Consumes: existing `layoutTargets`, `setBlockAttrs`, Tiptap editor.
- Produces: `NotesSettingsPanel({ editor, onEditQuiz(quizId), onEditLab(assignmentId), onChangeLink(kind) })`; `onEditQuiz`/`onEditLab` are wired in Task 7.

- [ ] **Step 1: Page layout**: tool rail left (~52 px, labels on hover), note centred at reading width with the ideas look, settings panel right (~300 px); undo, redo, Preview, Publish at the top of the note column. `layout="card"` unchanged.
- [ ] **Step 2: Settings for every stored field**, per §7.5's list; plain text → outline of ideas and headings that jumps on click. Every change goes through Tiptap commands so undo works.
- [ ] **Step 3: Verify** typecheck; `pnpm test:notes`; journeys 19, 24, 25 pass. Manually: change each listed setting on the page, save, reload, see it kept; Preview shows it.
- [ ] **Step 4: Commit** `feat(web): the lesson page's notes are a full editor with every block's settings`.

### Task 7: New quiz and lab from inside the note (web, small API part)

**Files:**

- Create: `apps/web/src/lesson-notes/editor/NoteBuilderPanel.tsx`
- Modify: `apps/web/src/lesson-notes/editor/NoteLinkPicker.tsx` (New quiz / New lab at the top)
- Modify: `apps/web/src/coding-practice/authoring/LessonPracticePanel.tsx` (create form reusable with `noteOnly`; "Only in notes" markers; "Show in the lesson's lab list" switch)
- Modify: quiz list API + `apps/web/src/quizzes/` list (`inNote: boolean`, marker "In a note")
- Test: extend file 54 (describe "quiz list in-note marker")

**Interfaces:**

- Consumes: Task 2 contracts and placement route; Task 6 `onEditQuiz`/`onEditLab`; `QuizAuthoringPanel` with `initialQuizId` and no lesson; the Practice question editor (`QuestionEditor` in `LessonPracticePanel.tsx`, exported).
- Produces: `NoteBuilderPanel({ target: { kind: "quiz"; quizId } | { kind: "lab"; exerciseId; assignmentId }, onDone() })`; quiz list items gain `inNote: boolean` (true when a published note's `published_doc` links the quiz).

- [ ] **Step 1: Failing flow test**: a quiz linked from a published note has `inNote: true` in the quiz list; an unlinked one `false`. Run → FAIL. Implement the field in the quizzes list query (match the quiz id in published notes' quiz blocks). Run → PASS.
- [ ] **Step 2: New quiz**: title prefilled from the idea's question or "<note title>: check yourself"; `POST /quizzes` (no assignment); insert the quiz block at the cursor; open the builder panel with the exact rule line. Hide New quiz without `quiz.create`.
- [ ] **Step 3: New lab**: the Practice create form (title, type, language) with `noteOnly: true`; insert the lab block; open the lab editor in the panel.
- [ ] **Step 4: Panel**: on the page ~60% of the width over the right side; in the card a large dialog. Done closes it, refetches `links` so warning cards update. "Edit quiz here" / "Edit lab here" from Task 6 open it too.
- [ ] **Step 5: Practice markers and switch**, with the 409 shown in words.
- [ ] **Step 6: Verify** typecheck; `pnpm test:api`; file 54; journeys 24, 25.
- [ ] **Step 7: Commit** `feat(web): make a quiz or a note-only lab from inside the note`.

### Task 8: Journey and test READMEs

**Files:**

- Create: `apps/web/tests/journeys/27-lesson-edit-page.spec.ts`
- Modify: `apps/api/test/flows/README.md` (row for 54), `apps/web/tests/journeys/README.md` (row for 27)

- [ ] **Step 1: Write the journey** per spec §10: staff on `/courses/:id/edit/curriculum` click "Edit lesson" (expect a new page at `/courses/:id/edit/lessons/:lessonId`); choose Notes; add an idea; Check yourself → New quiz; add two single-choice questions in the panel; press Publish in the panel; Done; Lab → New lab; write a function lab with a passing solution and failing starter; publish; Done; publish the note (Review Focus 5: first try Publish before publishing the quiz and expect the refusal, then publish). Learner opens the lesson's notes, sees the quiz and the lab, answers a question, and the lesson's lab list does not show the lab.
- [ ] **Step 2: Run** it alone on free ports with `veolms_e2e_lessonpage`. Expected: PASS. Then run 05, 07, 19, 24, 25, 26. Expected: PASS.
- [ ] **Step 3: Add the README rows.**
- [ ] **Step 4: Commit** `test(journeys): staff build a lesson's note quiz and lab on the Edit lesson page`.

---

## After the tasks

- Whole-branch review on the most capable model; one fix wave.
- Owner hand check: a local-only branch `local/lesson-edit-check` = this branch + `chore/local-admin-sign-in` (f3ff07d2, 78964ef9), private DB `veolms_lessonpage_check`, a seed with one course, a lesson with video, an idea note, a note quiz and a note-only lab, own ports (not 43950/4400/4491/43980). Guide in `reports/manual-checks/lesson-edit-page.md` in plain words, covering Review Focus 1–5 by hand.
- Nothing is pushed until the owner says the hand check passed. Rebase on the newest `dev` once `feat/notes-quiz-and-lab` and `feat/notes-idea-editor` have merged; if `feat/required-labs-certificate` merged first, add the `note_only` filter to its required-lab counts and a case in file 54.
