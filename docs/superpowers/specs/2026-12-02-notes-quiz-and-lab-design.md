# A real quiz and a mini lab inside lesson notes

Date: 2026-12-02. Status: approved by the owner 2026-12-02, with the new tests in §14. Base: `dev` at 5fb14243.

Design inputs:

- the mock-up `reports/notes-design-2026-12-01/mockup.html` and the draft standard `note-standard.md` next to it (owner's checkout, not in git);
- the design overview `reports/design-review-2026-12-02/procodrr-designs.html`, section "Lesson notes: one idea at a time";
- the lesson notes design `2026-11-26-lesson-notes-and-quiz-upgrades-design.md` (built and merged in #454-#456);
- the server test runs design `2026-12-02-server-test-runs-design.md` (approved, branch `feat/server-test-runs`, not merged).

## 1. Why

Lesson notes now live in the app. The new note standard ends each note with two things the reader _does_, not reads:

- **Check yourself**: two or three multiple-choice questions, one at a time. The reader picks an answer, presses Check, sees right or wrong with a one-line reason, and tries again if wrong.
- **Practice**: a small coding task in a closed fold. The reader writes code, presses Run, and sees which tests pass, without leaving the note.

The mock-up fakes both in page script. This design makes them real, using the quiz and coding lab the app already has. It does not build a second quiz engine or a second lab engine.

## 2. Goals

- A staff member can put a **quiz block** and a **lab block** into a lesson note from the notes editor.
- A learner answers the quiz block's questions inside the note, one at a time, with Check, a one-line reason, Try again, and Next.
- A learner solves the lab block inside the note: edit, Run (visible tests), Submit. A pass in the note is the same pass as on the lab page: same draft, same submission, same credit.
- The questions and the lab are stored, authored and checked by the existing quiz and coding-practice modules.

## 3. Non-goals

- A new look for the existing note blocks (gap between ideas, grey takeaways, "2 of 5" counts, fold counts). The standard asks for it, but it is separate work in `apps/web/src/lesson-notes/blocks/`.
- Scores, attempts, progress or certificates from the note quiz. It is practice.
- Storing a learner's note quiz answers, or showing staff how learners did on them.
- Written-answer (short answer) questions in a note quiz. They have no answer key, so Check cannot say right or wrong.
- Web and React labs inside the note. They need a page preview. The note shows a card that opens them on the lab page.
- Labs with more than one file inside the note. Same card.
- Notion paste of quiz or lab blocks. Notion has no such blocks; staff add them in the editor.
- Quiz or lab blocks in learners' personal notes.

## 4. Anti-goals (a failure even if it works)

- The note leaks the answers of a graded quiz, or lets a learner try answers on a graded quiz without using an attempt.
- A lab passed in the note and the same lab on the lab page disagree (two drafts, two verdicts, a pass that counts in one place only).
- Opening a note gets slower because of the lab: the code editor and the test runner load before the reader opens Practice.
- A quiz or lab deleted after the note was published breaks the whole note.

## 5. What exists today (facts this design builds on)

**Lesson notes**

- Table `course_lesson_notes`, one row per lesson: draft `doc`, learner copy `published_doc`, `status` (migration `20261127230805-course-lesson-notes.ts`).
- Format: strict Zod schema `packages/contracts/src/course/lesson-notes.ts`, `{schemaVersion: 1, blocks}`, 15 block types. Unknown blocks are refused. The only block that points at another record is `image.mediaId`.
- Helpers: `packages/lesson-notes` (`tiptap/toDoc.ts`, `tiptap/fromDoc.ts`, `checkNoteDoc.ts`, `markdownDigest.ts`, Notion paste).
- Staff editor: Tiptap, `apps/web/src/lesson-notes/editor/`. Blocks are added from `NotesToolbar.tsx`. It is the "Notes" tab of the lesson studio.
- Reader: `NotesStage.tsx` (`?view=notes`) and `NoteRenderer.tsx`, which walks `blocks/NoteBlockList.tsx`, one component per block type.
- Routes: staff `GET/PUT/DELETE .../notes/draft` and `POST .../notes/publish` in `curriculum.routes.ts` (`lesson.content.update`); learner `GET /courses/:courseId/lessons/:lessonId/notes` in `course.routes.ts` (sign-in and lesson access; published copy only).
- Personal notes (`learning_notes.doc`) use the same doc format.

**Quiz**

- `quizzes` belong to an academy, not a lesson. Questions live in frozen `quiz_versions`. A lesson gets a graded quiz through `quiz_assignments` (one per lesson; pass mark, attempts, feedback mode, pricing).
- Question types: single choice, multiple choice, true/false, short answer. Each question has one `explanation`. Options have text and `is_correct` only; there is **no reason per option**.
- Learners answer only inside an attempt. The answer key never reaches the browser, and grading happens on submit (`attempts/attempt.service.ts`, `attempt.closing.ts`). There is no route that checks one answer.
- Staff write quizzes in `QuizAuthoringPanel.tsx` (lesson studio "Quiz" tab, and the stand-alone quiz builder page). A quiz can exist without being assigned to any lesson (`POST /quizzes`).
- Learner question UI: `attempt/QuizQuestionView.tsx`, presentational (question, selected options, toggle handler).

**Coding labs**

- `coding_exercises` (kinds `function`, `node`, `web`, `react`), frozen published versions, and `coding_assignments` that link an exercise to a lesson. A lesson can have several.
- Learner payload `GET /coding-assignments/:assignmentId`; drafts `.../draft`; submit `POST .../submissions`. Run happens in the browser (`runner/runner.ts`, sandboxed iframes). Submit stores the browser's report today.
- Learner UI: `CodingWorkspace.tsx`, a full-screen workspace mounted only by the `/practice/<course>/<assignment>` route. On the lesson page, labs are only an icon and a link.
- Staff: `LessonPracticePanel.tsx` (lesson studio "Practice" tab). `InlineLessonPractice.tsx` is only a button that reveals that panel on the compact lesson card.

## 6. The key question: link or write inline?

**Decision: link.** A quiz block and a lab block each hold the id of a record that the quiz and coding-practice modules own. Nothing quiz- or lab-shaped is stored in the note's JSON.

Approaches considered:

**A. Link to existing records (chosen).**

- Quiz block holds a `quizId`. Lab block holds a coding `assignmentId` of the same lesson.
- Staff write the questions in the quiz builder and the lab in the Practice tab, as today. In the notes editor they only pick one.
- Learners check answers and run tests through the existing modules.
- Cost: staff switch screens to write the questions or the lab once. The note can point at something later deleted (handled in §9).

**B. Write them inline in the note's JSON.**

- Questions, options, answer keys and tests stored inside `doc`.
- Rejected: it is a second quiz engine and a second lab engine. The answer key would sit in a document the learner downloads. Tests would skip versioning, publishing, the authoring check (solution passes, starter fails), submissions and credit.

**C. Inline editing that writes into the quiz and coding tables.**

- The notes editor gets its own small question and lab forms that save through the existing APIs.
- Rejected for version 1: `QuizAuthoringPanel.tsx` is 3,382 lines and tied to assignments; `ExerciseWorkbench.tsx` is a full workbench. Extracting compact editors from them is a project of its own. It can come later on top of A without changing the stored format.

## 7. Which quiz the note uses

**Decision: a note quiz is its own quiz, never the lesson's graded quiz.**

- The graded quiz hides its answer key and grades only inside a limited attempt. A per-question Check in the note would let a learner find every graded answer for free. That breaks the first anti-goal.
- So a note quiz is an ordinary quiz in `quizzes` (same tables, same builder, same question editor, same publish) that is **not assigned to any lesson**. Its questions test the note's ideas, which is what the standard asks for ("test the ideas of this note, one idea each").
- The server enforces this both ways at read time: if the quiz has any `quiz_assignments` row, the note's quiz routes answer `409 NOTE_QUIZ_GRADED` and the reader hides the block. Publish of the note refuses it too (§9).
- The builder's AI question writer works for note quizzes too.
- **Accepted risk:** staff could copy a graded question word for word into a note quiz, and learners could then check that answer freely. The code does not compare questions across quizzes. The notes editor's quiz picker shows one line instead: "Learners can check these answers as often as they like. Don't reuse graded quiz questions here."

Cost the owner accepts with this: two or three extra questions per lesson are written once, by hand or with the AI writer.

## 8. Reasons per option

The standard says every wrong option has its own one-line reason, and the right one says why it is right.

- New nullable column `quiz_question_options.feedback text`, at most 300 characters. It is part of the question version, so it follows the same draft and publish flow as the option text.
- The quiz builder shows one "Why this is wrong / right" line under each option, for every quiz.
- Note quiz: a right answer shows the question's `explanation`. A wrong answer shows one reason:
  - if any wrong option was picked: the `feedback` of the first one picked, in option order;
  - if no wrong option was picked but a right one is missing (multiple choice): `missedRight: true`, and the reader says "Not all the right answers are picked.";
  - if the chosen option has no feedback: the reader says "Not quite. Try again." with no reason.
- Graded quiz: the result screen shows a picked option's `feedback` next to the explanation, but only where it already shows explanations (the feedback mode rules are unchanged). The attempt payload never carries it.

## 9. Storage and contracts

**Note format** (`packages/contracts/src/course/lesson-notes.ts`). Two new block types, still `schemaVersion: 1` (old docs stay valid; web and API ship together):

```ts
export interface NoteQuizBlock {
  type: "quiz";
  quizId: string;
} // uuid
export interface NoteLabBlock {
  type: "lab";
  assignmentId: string;
} // uuid, a coding_assignments row
```

- Strict like every other block: no other keys.
- Allowed at the top level and inside toggles and toggle headings (so the lab can sit in the "Practice" fold). Not inside columns, tables or lists.
- At most 3 quiz blocks and 3 lab blocks per note.
- Personal notes refuse both types. The personal-note check in `apps/api/src/modules/learning/discussions/notes/note-doc.ts` gets this rule, with a shared helper in `packages/lesson-notes`.
- `markdownDigest` and `plain_text` skip both blocks.

**Draft save** checks only the shape. Staff may save a draft that points at a quiz they have not published yet.

**Publish** (`lesson-notes.service.ts`) also checks each reference and refuses with `400 NOTE_LINK_INVALID` and the error's `issues` list, one `{path: "/blocks/<i>[/children/<j>]", message: <problem>}` per broken block (problems as in §10's `links` route), when:

- quiz: not found or deleted, `status` is not `published`, no published version, has any assignment, has a short-answer question, or has more than 5 questions (the academy is instance-wide, so there is no course-academy check);
- lab: the assignment's `lesson_id` is not this lesson, or its exercise has no published version.
- either: the same quiz or the same lab is linked twice in one note (`duplicate`). Two editors on one lab draft would overwrite each other.

**Read time.** A reference can break after publish (quiz deleted, archived or set back to draft, assigned, exercise unpublished). The learner reader then hides that one block. The staff editor shows the block as a warning card: "This quiz can't be shown: it is now a graded quiz." The rest of the note is unaffected.

**Migration**: one file adding `quiz_question_options.feedback`. No change to `course_lesson_notes`.

**Contracts** (`packages/contracts/src/quiz.ts` and a new `packages/contracts/src/course/lesson-note-quiz.ts`):

- authoring option schemas get `feedback: z.string().trim().max(300).nullable().optional()`;
- graded result answers get option `feedback` where they already carry `explanation`;
- `noteQuizSchema`: `{quizId, title, questions: [{id, type, prompt, options: [{id, text}]}]}` (no key, no feedback);
- `noteQuizCheckRequestSchema`: `{questionId, optionIds: uuid[] (1-10)}`;
- `noteQuizCheckResponseSchema`: `{correct: boolean, reason: string | null, missedRight: boolean}`;
- `noteLinkOptionsSchema` and `noteLinksSchema` for the staff routes in §10.

## 10. API

New learner routes in `course.routes.ts`, next to the notes route, with the same gate (sign-in, `createLessonContentAccess`):

| Route                                                                   | Does                                                                                                                                                                                                                                                                                                                                                                           |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /courses/:courseId/lessons/:lessonId/notes/quizzes/:quizId`        | The quiz's latest published version as `noteQuizSchema`. 404 unless `quizId` is in this lesson's `published_doc` and the quiz is usable (published status, not deleted). 409 `NOTE_QUIZ_GRADED` if assigned.                                                                                                                                                                   |
| `POST /courses/:courseId/lessons/:lessonId/notes/quizzes/:quizId/check` | Grades one question on the server with the existing `gradeQuizQuestion` (exact set match). `reason` and `missedRight` as in §8. Same 404/409 rules. 409 `NOTE_QUIZ_CHANGED` if `questionId` is not in the quiz's latest published version (the quiz was republished); the reader then reloads the quiz and starts again. Rate limit 30 per user per minute. Nothing is stored. |

- The quiz module owns the grading code: a small `checkNoteQuestion` in `apps/api/src/modules/quizzes/` that the notes service calls. Notes do not read quiz tables directly.
- Republishing a note quiz changes what the published note shows without republishing the note. That is intended: the quiz has its own publish.
- Paid quizzes: a note quiz is never assigned, so course quiz pricing never applies. It follows the lesson's own access, like the note.
- The lab block needs **no new route**. The reader calls the existing `GET /coding-assignments/:assignmentId`, draft and submission routes, which already check access.

Staff side: two new routes in `curriculum.routes.ts`, under `lesson.content.update` like the other note routes. They are needed because the quiz list (`GET /quizzes/mine`) and `GET /quizzes/:id` only show a quiz to its creator or to staff with academy-wide `quiz.read`, while any course editor may edit notes.

| Route                                                                      | Does                                                                                                                                                                                                                                                                                                   |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /courses/:id/lessons/:lessonId/notes/link-options`                    | Quizzes any staff member made that a note can use (published status, a published version, no assignment, only choice questions, at most 5), with title and question count; and this lesson's published labs with title and kind.                                                                       |
| `GET /courses/:id/lessons/:lessonId/notes/links?quizIds=…&assignmentIds=…` | For the editor's cards: title, question count or kind, and a `problem` (`null`, `graded`, `unpublished`, `deleted`, `too_many_questions`, `short_answer`, `other_lesson`, `duplicate`) for each id in the draft. Also `canOpenInBuilder`, true when the caller may open that quiz in the quiz builder. |

All quizzes in the academy are offered, not only the editor's own, so co-authors can share note quizzes.

## 11. Staff experience (notes editor)

- `NotesToolbar.tsx` gets two buttons: **Check yourself** and **Lab**.
- **Check yourself** opens a picker from `link-options`: usable quizzes with question counts, and the "don't reuse graded questions" line (§7). A "New quiz" link opens the quiz builder in a new tab; the picker refreshes when the tab gets focus back.
- **Lab** opens a picker of this lesson's published labs from `link-options`. If there are none, it says so and points to the Practice tab.
- In the editor each block is a Tiptap atom node drawn as a card from `links`: the quiz title and "3 questions", or the lab title and kind. The card has "Open in quiz builder" (only when `canOpenInBuilder`) or "Open in Practice". A broken reference shows the warning card (§9) with the `problem` in plain words.
- `packages/lesson-notes/src/tiptap/toDoc.ts` and `fromDoc.ts` map the two nodes.

## 12. Learner experience (note reader)

**Quiz block** (`NoteQuizBlock.tsx` in `apps/web/src/lesson-notes/blocks/`):

- Loads the note quiz when the block scrolls near the screen, through a new `services/lesson-notes` query.
- One question at a time: "Question 1 of 3", the prompt, the options drawn with the quiz's own `QuizQuestionView`. Pick, then **Check**.
- After Check: right or wrong mark on the picked option, a status line ("Right" / "Not quite") and the reason. Right gives **Next question** (or **See how you did** on the last). Wrong gives **Try again**, which clears the pick. The right answer is never shown after a wrong try.
- End: "2 of 3 right on the first try." and **Start again**. This count lives in the component only.
- `QuizQuestionView` gets an optional prop to mark the picked option right or wrong. Its look in graded attempts is unchanged.
- Keyboard: options are a radio group (or checkboxes); Enter checks. The quiz attempt's number-key shortcuts are not used in notes.

**Lab block** (`NoteLabBlock.tsx`):

- Draws nothing heavy until the reader opens the fold or scrolls to it: a title line, the kind, and "about N min" if the exercise has one.
- On open it loads the assignment and shows a compact lab: the task statement, one editor for the one editable file, **Run** (visible tests, in the browser, as today), **Submit**, **Reset**, and the test list with passed / failed / not run, as in the lab page's Test Result tab.
- It is built from the pieces `CodingWorkspace.tsx` already uses (editor, run hook, submit mutation, test result list, draft autosave). Where those pieces are inside `CodingWorkspace.tsx`, they are moved out into their own files first, with no change to the lab page.
- **Same credit means all of it.** The note lab sends the same `solveSeconds` (practice timer) and `activeSeconds` (active-time hook) on draft save and submit as `CodingWorkspace.tsx` does, so learning time, streak, activity and best solve time are the same wherever the learner solves.
- A pass shows the lab page's "Accepted" state. "Open full lab" links to `/practice/<course>/<assignment>`, which opens the same draft.
- **Hints and the solution stay on the lab page.** The note lab shows "Hints and the solution are on the full lab" next to "Open full lab". After a pass that unlocks the solution, the line reads "See the solution on the full lab". This keeps `ProblemPane.tsx` out of the note.
- Web or React labs, and labs with more than one editable file: the block shows a card with the title and **Open lab**, which goes to the lab page.

**Placement.** The blocks render where staff put them. The standard puts the quiz after the Recap and the lab inside the closed "Practice" fold; the editor does not force it.

## 13. Server test runs: does this depend on it?

**No.** The lab block calls the same assignment, draft and submit routes and the same submit hook as the lab page. Whatever grading those do, the note gets.

- Before server test runs merge: Run and Submit work as on the lab page today.
- After they merge: hidden tests stop coming to the browser, and Submit may answer "still checking". The note lab shows the same states, because it uses the lab page's submit hook and result components, not its own.
- Rule for the builder: the note lab must not read hidden tests from the payload and must not decide pass or fail itself.
- Order of work: both branches touch `apps/web/src/coding-practice/learner/`. Build this after `feat/server-test-runs` merges if it is close; otherwise whichever merges second rebases. Neither blocks the other.

## 14. Tests

Per `AGENTS.md`: no frontend unit tests, journeys only for what a person does, and the owner is asked before covered tests change.

- **Contract tests** (`packages/contracts`): quiz and lab blocks accepted at the top level and in toggles, refused in columns and lists, refused with extra keys, more than 3 refused; personal-note check refuses them.
- **API unit tests**: `checkNoteQuestion` (single, multiple, true/false; wrong pick reason; missing feedback; right answer explanation).
- **API flow test** (new file in `apps/api/test/flows/`): publish refuses a graded quiz, a short-answer quiz and another lesson's lab; learner reads the note quiz with no key; check right and wrong; locked lesson refused; quiz assigned after publish gives 409; quiz archived after publish gives 404; a republished quiz gives `NOTE_QUIZ_CHANGED` for an old question id; quiz option feedback saved and published; a course editor who did not make the quiz sees it in `link-options` and `links`, and a learner gets 403 on both staff routes.
- **Browser journey** (new file in `apps/web/tests/journeys/`): a learner opens a lesson's notes, answers a question wrong then right, opens Practice, runs failing code, fixes it, submits, and sees it accepted; the lab page shows the same solved state.

## 15. Calls made in this design (owner to check)

1. Link, not inline (§6).
2. The note quiz is a separate, unassigned quiz; graded quizzes cannot be used (§7).
3. Per-option reasons are a new column for all quizzes, also shown on graded results where explanations show (§8).
4. Note quiz answers are not stored and give no credit (§3).
5. Only one-file function and Node labs run inside the note; others link out (§3, §12).
6. Caps: 3 quiz blocks, 3 lab blocks per note; 5 questions per note quiz (§9).
7. No dependency on server test runs (§13).
8. Any course editor can pick any usable quiz in the academy, through two new staff note routes (§10).
9. A quiz must have `published` status to show in a note; draft or archived hides the block (§9).
10. Copying a graded question into a note quiz is an accepted risk, with a warning line, not a check (§7).
11. A wrong multiple-choice answer shows the first wrong pick's reason, or "Not all the right answers are picked" (§8).
12. The note lab counts time and credit exactly like the lab page; hints and the solution stay on the lab page (§12).

## 16. Left to the builder

- Exact look of the quiz and lab blocks, within the standard and the existing quiz and lab components.
- How the picker filters quizzes when `GET /quizzes/mine` lacks a field (add it to the list response if needed).
- File layout inside the feature folders, and which `CodingWorkspace` pieces need moving out.
- Error copy, in the app's existing voice.
