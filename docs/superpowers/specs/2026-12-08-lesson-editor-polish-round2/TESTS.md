# Tests these designs would change

No test has been changed. Each line needs the owner's yes before it is touched.

How stars are removed (this decides the test edits): the page stops showing and asking for stars, and the AI question writer stops giving them. The server keeps the importance column, its saved values, and still accepts and returns them, so nothing is deleted and older saves still work.

## Changed

### `apps/api/src/modules/question-ai/quiz-ai.convert.test.ts`

- Test "the AI's suggested importance is kept, rounded and held to 1 to 5; anything else is unrated" (lines 33-40): replace with "the AI's answer gives no importance, even when it sends one": `importanceOf(4)` and `importanceOf()` both give `null`.
- Test "the AI is asked for importance on every question" (lines 51-56): change to "the AI is not asked for importance": `assert.ok(!required.includes("importance"))`. Keep the `QUIZ_AI_SYSTEM.startsWith("You write quiz questions")` line.
- The two category tests stay as they are.

### `apps/web/tests/journeys/17-quiz-attempt.spec.ts`

- Line 7, file comment: "the review puts the missed "Must know" answer with the most stars first" becomes "the review puts the missed "Must know" answer first".
- Line 149, comment: "The missed five-star "Must know" question comes first" becomes "The missed "Must know" question comes first".
- Lines 45, 57, 69: remove `importance: 2`, `importance: 5`, `importance: 3` from the seeded questions (no longer part of the feature).
- The order check itself (lines 150-157) stays: it rests on category, which still sorts "Must know" first.

### `apps/api/test/flows/34-quiz-categories-and-answer-limits.flow.test.ts`

- No edit needed: it checks the server, which still stores and returns stars.
- Optional wording only: the file comment (lines 2-3) and the flows README row for flow 34 still describe stars as a feature. Suggest adding "(stored, no longer shown)" after "stars". Owner's choice.

### Shuffle default

- Possibly: a flow that makes a quiz without saying "shuffle" and then expects questions in saved order. If new quizzes shuffle by default, that flow must say "no shuffle". Each one found during the build is shown to the owner first.

## Not changed (checked)

- `quiz.contracts.test.ts` and `submission.presenter.limits.test.ts`: the server keeps accepting and storing stars.
- No journey reads "Where it's used", the shuffle boxes, "Available from/until", "Result feedback mode" or "Revisit the most important" today, so hiding or removing them breaks none.
- Flow 52's shuffle test sets shuffle on itself.

## New

- Flow: a quiz created without shuffle values starts with both shuffles on; an existing quiz keeps its saved values.
- Journey: in the question editor, "Add explanation", then "Remove explanation", then "Undo" brings the text back.
- Journey: in Notes, the "Edit quiz" panel closes to its side tab and reopens with the same quiz open.
- Journey: the "Edit quiz" panel can be made wider with the keyboard on its resize handle.

## Removed

- None. No whole test is deleted.
