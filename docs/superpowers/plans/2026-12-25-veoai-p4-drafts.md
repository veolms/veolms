# VeoAI P4 Quiz, Notes and Lab Drafts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** From a connected AI app a staff person gets a quiz, notes or a lab written from the lecture's own words, checked by our rules, saved as a draft, and published only by their Confirm.

**Architecture:** The lecture is read whole, as timed lines from its subtitles. A draft names the time range each item comes from; one gate per kind checks the range and the rules, and `save_draft` runs that gate before it saves through the services the editors use. What a draft came from, and the notes it replaced, are kept in one new table. Quiz, lab and certificate changes are more entries in P3's table of actions.

**Tech Stack:** Fastify, Kysely/Postgres, Zod 4, MCP SDK prompts, `node:test`.

**Spec:** `docs/superpowers/specs/2026-12-22-veoai-chat-first-mcp-design.md` (1A, 3.3, 3.5, 6, 8) with `docs/superpowers/specs/2026-12-24-veoai-design-check.md`, which wins where they differ.

## Rulings made while planning

1. **Time ranges are asked of AI apps now, and of the in-app Quiz AI later.** The in-app recipe's answer shape would change, and that cannot be tested without a paid run. The in-app Quiz AI does read the whole transcript from Task 1. Cost if wrong: one prompt change.
2. **No parts to ask for.** `/mcp` already cuts a long answer and continues it with `from`; the transcript goes whole, up to 240,000 characters (about four hours of speech), and says so when it was cut.
3. **Ranges are not shown to learners** and not written into questions. They are kept in `veo_ai_drafts`, for the "jump to that moment" button (waits for drawing).
4. **One table, `veo_ai_drafts`**, holds the ranges and the replaced notes. The replaced notes are kept for the newest 5 saves of a lesson.
5. **VEO-12 is not here:** it is built on `fix/veoai-ai-draft-kept`.
6. **A lab is never run on the server for a draft.** It is saved "tests not run yet"; `publish_lab` needs the browser's report, so its action carries the person to the page (Task 6).

## Global Constraints

- **Screens wait for drawing:** jump-to-moment button, "put my notes back" button, the Confirm page's lab run, the tick boxes for left-out lectures.
- The transcript wins over notes; comments only choose what to stress. A lecture with no transcript is refused unless the creator asked for it: `withoutTranscript: true`, stored with the draft.
- A range is inside the video, starts before it ends, and at least one spoken line falls in it.
- Whole-course runs leave out welcome, overview, setup, thank-you and announcement lectures; the creator can add one back.
- Ask first (design check): pass mark, tries, time limit, "show solution", title or description of a published quiz or lab, placing a shown quiz.
- Never over MCP: certificate codes, verify links, printed names. Learners are codes.
- No paid AI call in any test.

## Review Focus

1. **A lecture of three hours:** the last minute is in the material, and a question about it passes the gate.
2. **Subtitles in a language other than English, or with hours missing in the times** (`12:40.000`): lines still have right times.
3. **A person's own unsaved-by-AI notes draft:** after the AI saves, the old text can be read back exactly.
4. **Two saves on one lecture at once:** no question twice, no lost notes copy.
5. **A lab with learners' work on it:** edits do not change what they see until a publish.

---

### Task 1: The whole transcript, with times

**Files:** Create `apps/api/src/modules/veo-ai/context/transcript.ts`, `transcript.test.ts`. Modify `context/lecture-context.ts` and its test, `tools/lecture.tools.ts`, `packages/contracts/src/veo-ai.ts`, `question-ai/question-jobs.service.ts` (token estimate).

**Produces:** `vttToLines(vtt: string): TranscriptLine[]` with `TranscriptLine = { from: number; to: number; text: string }` in seconds; `atTime(seconds: number): string` (`12:40`, `1:02:05`); `readTranscript(deps, lessonId, mediaId): Promise<TranscriptLine[]>`; `LectureContext.transcript: TranscriptLine[]`, `LectureContext.hasTranscript: boolean`.

- [ ] Tests: `00:12:40.000 --> 00:14:05.000` gives 760 to 845; `12:40.000` without hours gives 760; a rolling caption said twice is kept once, with the later end; tags, `NOTE` blocks and cue numbers are gone; `buildLectureContext` on 3 hours of cues contains the last line; over 240,000 characters it ends with `[…cut]`; each paragraph of the text starts with its time (`[12:40]`), a new one every 60 seconds.
- [ ] Run `unit:"src/modules/veo-ai/context/*.test.ts"`: FAIL. Implement. PASS. Commit.

### Task 2: Where each item comes from

**Files:** Create `veo-ai/gates/sources.ts`, `sources.test.ts`; migration `packages/database/migrations/<date>-veo-ai-drafts.ts`; schema in `veo-ai.schema.ts`; `veo-ai/drafts/drafts.repository.ts`.

**Produces:** `sourceSchema = { from: "12:40", to: "14:05" }`; `checkSources(items: { index: number; name: string; source?: Source }[], transcript: TranscriptLine[]): GateIssue[]`; `keepDraft(trx, { userId, connectionId, kind, courseId, lessonId, itemId, sources, withoutTranscript, previous })`; `previousNotes(database, lessonId)`.

- [ ] Tests: a missing range, an end before the start, a range past the last line and a range with no words each give one error that names the item; a right one gives none; the migration goes up and down.
- [ ] FAIL, implement, PASS, commit.

### Task 3: Quiz drafts name their moment

**Files:** Modify `tools/quiz.tools.ts`, its test, contracts (`checkQuizInputSchema.questions[].source`, `withoutTranscript`), flows 93 and 96.

- [ ] Tests: via `mcp`, a question with no `source` is refused with its number; with `withoutTranscript` on a lecture that has a transcript it is refused ("This lecture has a transcript: use it"); on a lecture without one and without the flag, the error is "This lecture has no transcript yet"; a good save writes one `veo_ai_drafts` row; `source` never reaches the quiz service.
- [ ] FAIL, implement, PASS, commit.

### Task 4: The note gate, and notes drafts

**Files:** Create `veo-ai/gates/note-gate.ts`, `note-gate.test.ts`, `veo-ai/tools/note.tools.ts`, test. Modify contracts, `tools/tools.ts`.

**Produces:** `checkNoteDraft(doc: LessonNoteDoc, sections: { heading: string; source }[], transcript): GateResult`; jobs `check_draft`/`note`, `save_draft`/`note`.

Errors: an empty note; a picture, quiz or lab id that is not usable on this lesson (the notes service's own check); a top-level heading with no range; a code block with no language. Warnings: an idea over 35 words (`NOTE_IDEA_WORD_HINT`), a paragraph over 80 words, no heading in a note over 300 words.

- [ ] Tests: one per rule; `save_draft` note keeps the draft it replaces and `previousNotes` returns it unchanged; a published note stays what learners read; a lesson of another course is 404; two saves at once keep both copies.
- [ ] FAIL, implement (through `lessonNotesService.saveDraft` with the `expectedUpdatedAt` read under the same lock), PASS, commit.

### Task 5: The lab gate, and lab drafts

**Files:** Create `veo-ai/gates/lab-gate.ts`, test, `veo-ai/tools/lab.tools.ts`, test.

**Produces:** `checkLabDraft(draft: LabDraft, transcript): GateResult` with `LabDraft = { title, kind, difficulty, estimatedMinutes, statement, starterFiles, solutionFiles, entry, tests, hints, editorial, steps: { name; source }[] }`; jobs `check_draft`/`lab`, `save_draft`/`lab` (`labId` given: a new version of that lab).

Errors: everything `publishProblems` says; no tests; no solution; starter equal to solution; a hint or a visible starter file that holds the whole solution. Warnings: fewer than 3 tests, no hidden test, no hint.

- [ ] Tests: one per rule; a saved lab is a draft, `createdWithAi`, not visible to a learner; saving to a published lab leaves the learners' version as it was; the answer says "Its tests were not run yet".
- [ ] FAIL, implement (`createExercise`, `update`), PASS, commit.

### Task 6: The teaching doors

**Files:** Create `tools/teaching-read.tools.ts`, `actions/teaching.actions.ts`, tests, flow `100-mcp-teaching.flow.test.ts`. Modify `mcp/doors.ts`.

`teaching_read`: my_quizzes, open_quiz, quiz_placements, quiz_pass_price, labs, open_lab, preview_lab, ai_available, ai_run_estimate, ai_run_latest, certificates (counts and learner codes only), certificate_settings, certificate_designs.
At once: create_quiz, add_question, edit_question, restore_question, place_hidden_quiz, create_lab, edit_lab content, ai_run_cancel, rename_design.
At once on a draft, asks when learners see it: edit_quiz, quiz_settings, edit_lab title and settings, lab_placement.
Always asks: delete_question, delete_quiz, restore_quiz, publish_quiz, show_hide_quiz, place_quiz, swap_quiz_version, remove_quiz_from_lesson, publish_lab, delete_lab, restore_lab, ai_run_start (shows the estimate), ai_run_show_quizzes, certificate_threshold, certificate_settings, finalise_design, delete_design.
With proof: quiz_pass_price, issue_certificate, revoke_certificate, restore_certificate.

- [ ] Lessons of the P3 review, each with a test here: the stamp holds the questions and the lab's files, not only titles; an id is tied to the course named; a list that can never be saved is refused at the ask; the page says what the route really does.
- [ ] `publish_lab`: the Confirm click takes the browser's report (`suiteHash` and results) next to the proof; without it, 400 `LAB_RUN_NEEDED`; with another `suiteHash`, `CONFIRM_CHANGED`.
- [ ] Flow 100: write, check, save, publish and take back a quiz; a lab with a report; a teacher cannot reach another teacher's quiz; no certificate code or printed name in any answer.
- [ ] FAIL, implement, PASS, commit.

### Task 7: House standard, prompts, and lectures a course run leaves out

**Files:** Modify `tools/quiz.tools.ts` (`get_house_standard` moves to `tools/house-standard.ts`, kinds quiz, note, lab), `mcp/server.ts` (prompts), `question-ai/question-jobs.service.ts`, its contracts. Create `question-ai/worth-writing.ts`, test.

**Produces:** `worthWriting(lesson: { title: string; seconds: number | null; opening: string }): "yes" | "no" | "unsure"` from title words alone; only "unsure" goes to the cheapest model during the run. The estimate returns `leftOut: { lessonId, title, reason }[]`; the start request takes `addBack: lessonId[]`.

- [ ] Tests: "Welcome", "Course overview", "Installing Node.js", "Thank you" are "no"; "Setup function in Vue" and "Introduction to streams" (12 minutes) are not "no"; the estimate counts nothing for a left-out lecture and counts it again with `addBack`; `prompts/list` gives six and `prompts/get` names the tools in order.
- [ ] FAIL, implement, PASS, commit.

### Task 8: End of the stage

- [ ] Output field check for all new jobs; flows 92 to 100; `test:api`; flows 0 to 9; both typechecks; eslint.
- [ ] Fresh review of `feat/veoai-p3..feat/veoai-p4`; fix; report to `ailayers`.
