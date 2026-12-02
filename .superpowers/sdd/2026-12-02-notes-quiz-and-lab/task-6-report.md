# Task 6 report

Status: DONE (with concerns). Commit d26dea5d `feat(notes): publish checks quiz and lab links; staff link pickers`.

## Implemented

- Contracts: `noteLinkOptionsSchema`, `noteLinksSchema` (+types) in packages/contracts/src/course/lesson-note-quiz.ts.
- coding-practice learner.service.ts: exports `noteLabProblem` (deleted / other_lesson / unpublished / null), plus `noteLabDetails`, `listNoteLabs` so the notes service never reads coding tables.
- quizzes: new notes/note-quiz.links.ts (`listNoteQuizOptions`, `noteQuizLinks`), repo `listPublishedQuizTitles`; exported in quizzes/index.ts with `noteQuizProblem`.
- lesson-notes.service: `assertNoteLinks` in publish (after assertNoteMedia) -> 400 NOTE_LINK_INVALID, issues `{path, message}` per broken ref, second ref to same kind+id = duplicate; `linkOptions`, `links`.
- controller + curriculum.routes: GET notes/link-options, GET notes/links (quizIds, assignmentIds, comma-separated, max 10 each, else 400 INVALID_LINK_IDS). Both `ctx.authorize("lesson.content.update","lesson")` + ownedLesson (getCourseAndVerifyOwner).

## TDD

RED: 7 new cases in 52 file failed (404 ROUTE_NOT_FOUND on new routes; publish succeeded). GREEN: 15/15 pass after implementing.
Command: `FLOW_TEST_DATABASE_URL=postgresql://veolms:veolms@localhost:5433/veolms_flow_test_notes node --test apps/api/test/flows/52-notes-quiz-and-lab.flow.test.ts` (OPENAI_API_KEY unset).
Hang check: run alone, process exits by itself in ~15s; no change needed.

## Results

52: 15 pass. 39: 11, 40: 11, 11: 14, 21: 4, all pass unchanged. `pnpm test:api`: 849 pass. api + contracts typecheck clean. eslint clean on changed files; prettier on changed files only.

## Concerns

- DB name: coordinator's `veolms_flow_notes` is refused by flow-env.ts (name must contain "test"); used `veolms_flow_test_notes`.
- Permission "quiz.update" (brief) does not exist; `canOpenInBuilder` uses `reachesEveryQuiz(db, actor, "quiz.read")` (the permission that opens a quiz in the builder), or creator.
- `links` duplicate: judged by repeat of an id in the query list (editor should send ids in document order, repeats included).
- link-options quizzes: capped at 200 newest published quizzes; N+1 checks per quiz.
- Docker container veo-lms-prcodrr-postgres-1 was found stopped mid-run (not by me); I restarted it.
- Existing 52 cases untouched; only imports added (grantPlatformRole, SYSTEM_ROLES).

## Fix round 1

Changed:

1. `canOpenInBuilder`: creator or `reachesEveryQuiz(db, actor, "quiz.questions.manage")` (was `quiz.read`). New flow case: custom role with `lesson.content.update` + `quiz.read` gets false for another's quiz; role with `quiz.questions.manage` added gets true. RED shown: with `quiz.read` restored the case failed (pass 16, fail 1).
2. link-options now uses one SQL query (`listNoteUsableQuizzes` in quiz.repository.ts): caller's academy, published status, published version (latest), no assignment, no short_answer question, question count <= `MAX_NOTE_QUIZ_QUESTIONS` (now exported), newest first, limit 200 on usable quizzes only; returns id, title, creator_id, question_count. Academy id comes from `getAcademyId` in the notes service. `links` treats another academy's quiz as `deleted`.
   Flow case "link-options lists exactly the usable quizzes of this academy": graded, short-answer, 6-question, unpublished and other-academy quizzes (second academy row inserted, quiz moved, restored after) are absent; the usable older one is present; links agrees. Not tested: the 200 cap itself (would need 200+ quizzes).
   Commands (FLOW_TEST_DATABASE_URL=...veolms_flow_test_notes, OPENAI_API_KEY unset): 52 -> 17 pass; 39 -> 11, 40 -> 11, 11 -> 14, 21 -> 4 pass; `pnpm test:api` -> 849 pass; `pnpm --filter @veolms/api typecheck` clean; eslint clean.
