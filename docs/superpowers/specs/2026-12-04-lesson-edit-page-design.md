# Edit lesson on its own page, and new quizzes and labs from inside a note

Date: 2026-12-04. Status: draft, waiting for the owner's approval.
Base: `feat/notes-idea-editor` (c568a66a), which holds the newest note editor, the quiz and lab note blocks, and the quiz-in-idea work. Branch: `feat/lesson-edit-page`.

Design inputs:

- the owner's request, relayed by the lead session on 2026-12-04, and their screenshots of today's lesson card (Practice tab squeezed under the thumbnail row; the "Check yourself" card in a note);
- the mock-up `reports/lesson-editor-2026-12-04/layouts.html` (owner's checkout, not in git). The owner picked **layout B, the side list**;
- `2026-12-02-notes-quiz-and-lab-design.md` (quiz and lab note blocks) and `2026-12-02-notes-idea-editor-design.md` (ideas, timeline).

## 1. Why

Staff build a lesson today inside Course studio → Curriculum (`/courses/:id/edit/curriculum`). Every lesson opens inline in one long page, with tabs Resources, Description, Quiz, Practice, Notes. The owner finds Quiz, Practice and Notes too cramped there. Writing a one-idea note with a quiz and a lab in it is the main authoring job now, and it needs room.

Second, the note editor's **Check yourself** and **Lab** buttons can only pick a quiz or lab that already exists. To add one, staff leave the note, build it elsewhere, come back and pick it. Most note quizzes and labs are made for that one note, so they should be made right there.

## 2. Goals

1. Each lesson row in the curriculum gets an **Edit lesson** button. It opens that lesson on its own page, in a new browser tab.
2. The page holds **every part of the lesson**: content (video, audio, reading, document), thumbnail, visibility (published), free preview, title, description, resources, quiz, practice labs, and notes.
3. **Every part gets its own breathing space.** Each part fills the whole work area when chosen; nothing is squeezed under another part. (Owner's words: notes get a full screen of their own, "a full, scrollable editor setup, like VS Code".)
4. **The notes area is a full editor.** Tools on the left, the note in the middle, and a settings panel on the right where every setting of the selected block can be changed: everything the note format stores for that block.
5. In the note editor, **Check yourself** and **Lab** can **create a new quiz or lab** as well as pick one. The quiz builder or the lab builder opens inside the notes area, and the new quiz or lab goes into the note where the cursor was.
6. The existing inline lesson card in the curriculum stays as it is.

## 3. Non-goals

- Removing or redesigning the inline lesson card. It stays, with its tabs.
- New note block types, or new settings the note format does not store yet. "Every setting" means every field the format already has (§7.3).
- Several people editing the same lesson at once in real time.
- A new quiz builder or a new lab builder. Both are the existing ones (`QuizAuthoringPanel.tsx`, the Practice tab's question editor), placed in new spots.
- A mobile layout for the full page beyond "it still works". Staff build lessons on a computer. Below 1024 px the side list collapses to a menu button and the settings panel becomes a drawer.

## 4. Anti-goals (a failure even if it works)

- Work is lost: closing the tab, or saving in one tab, silently throws away unsaved notes or lesson changes made in the other.
- The note-only lab leaks into grading: a learner finds the certificate needs a lab they can only see inside a note, or a lab nobody can find counts against them.
- The full page becomes a second copy of the curriculum code: the same lesson form written twice, so a fix in one place misses the other.
- A note quiz made in the note becomes the lesson's graded quiz, and so lets learners check graded answers for free (the rule in the notes-quiz-and-lab design §7).

## 5. What exists today (facts this design builds on)

- **Course editor**: route `course-edit` = `/courses/:courseId/edit/:editTab` (`apps/web/src/routing/routeDescriptors.ts`). The curriculum step is `CurriculumStepPanel.tsx` (about 2,700 lines) with state from `hooks/useCurriculumState.ts`. A lesson card is `LessonStudioEditor.tsx`. It takes the content of each tab as props: `quizSection` (`QuizAuthoringPanel`), `practiceSection` (`LessonPracticePanelLazy`), `notesSection` (`NotesEditorLazy`), description and resources.
- There is already a **focused one-lesson view inside the curriculum step** (`editingLessonTarget` in `useWizardNavigationState.ts`; opened from the course AI card). It has no URL of its own and lives inside the course editor's width.
- **Saving**: title, content type, published, preview, description and `contentMediaId` save together through the curriculum page (`handleUpdateLesson` then `persistLesson` in `hooks/useLessonHandlers.ts`, `PATCH /courses/:id/lessons/:lessonId`). The reading text goes in a second request in the same save (`PUT .../contents/document`), with extra logic that moves an old reading out of the description. Neither has a **check for someone else's newer save**. `course_lessons.updated_at` also changes on media attach and on reorder, so it cannot serve as that check. Unsaved lesson fields are kept in `localStorage` per course and lesson (`lessonEditorDraft.ts`). Media, thumbnail, resources, quiz, labs and notes each save on their own through their own routes. Notes send `expectedUpdatedAt` and refuse to overwrite a newer save (`useNotesSaving.ts`).
- **Leaving with unsaved notes**: `confirmLeavingLessonNotes` / `hasUnsavedLessonNotes` ask before a lesson's notes editor closes.
- **Note editor** (`apps/web/src/lesson-notes/editor/`): `NotesEditorSession.tsx` draws `NotesToolbar`, the Tiptap editor, and `NotesLayoutPanel.tsx`, a settings panel for some blocks (picture, embed, columns, callout, code, table, toggle). `NoteLinkPicker.tsx` picks a quiz or a lab; its "New quiz" opens `/quizzes/create` in a new tab, and for labs it points to the Practice tab.
- **Note quizzes** are their own quizzes that are never assigned to a lesson. A quiz with any assignment cannot be used in a note. So a note quiz never shows in the lesson's Quiz tab, is never graded, and never counts toward anything.
- **Labs**: `coding_exercises` belong to the course; `coding_assignments` put one on a lesson (`lesson_id`, `required`). A note lab block holds an `assignmentId` of the same lesson. Every assignment shows to learners in the lesson's lab list and the course practice list, and (with the held `feat/required-labs-certificate` branch) counts toward the certificate unless marked Optional.
- `QuizAuthoringPanel` works without a lesson (the stand-alone quiz builder uses it that way) and takes `initialQuizId`.

## 6. Approaches

### 6.1 Page layout (owner's choice)

Shown in the mock-up.

- **A. Tabs across the top**: today's tabs, each filling the page. Familiar, but with seven parts the bar gets long and doesn't show which parts are filled in.
- **B. Side list, like VS Code (chosen by the owner, 2026-12-04)**: a narrow list on the left names every part, with a small count or tick (✓, "2 files", "5 ideas", "8 questions", "2 labs"). The rest of the screen is the work area.

### 6.2 How the page gets and saves the lesson (my call)

- **A. Its own small data layer (chosen).** The page loads one lesson and its course's name and section, and saves through the same routes the curriculum uses. The lesson form (title, type, content, thumbnail, visibility, preview, description, resources) is **moved out of `LessonStudioEditor` into shared pieces** that both the inline card and the new page draw, so nothing is written twice (anti-goal 3).
- **B. Mount the whole course editor state on the new page.** Rejected: it loads the full course and every lesson to edit one, and ties the page to `CurriculumStepPanel`'s 2,700 lines.
- **C. Make the existing focused view (`editingLessonTarget`) full width with a URL.** Rejected: it lives inside the course editor frame and step bar, so it can't get the whole screen, and it can't open in its own tab without loading the course editor.

### 6.3 Creating a quiz or lab inside the note (my call)

- **A. A builder panel inside the notes area (chosen).** The existing builder opens in a wide panel that slides over the note's right side (the settings panel's spot, widened). On create, the block goes into the note at once; staff keep building and close the panel when done.
- **B. Open the builder in a new tab, then pick it on return** (today's way). Rejected: it is what the owner asked to replace.
- **C. Write small new builders for notes.** Rejected: a second quiz builder and a second lab builder (the notes-quiz-and-lab design §6 rejected this for the same reason).

## 7. The Edit lesson page

### 7.1 Opening it

- Route: `/courses/:courseId/edit/lessons/:lessonId`, new route id `course-lesson-edit`, same permission gate as the course editor. The page is lazy-loaded.
- Each lesson row in the curriculum list gets an **Edit lesson** button (pencil-square icon and the words "Edit lesson", next to the row's delete and expand buttons). It opens the page with `window.open(url, "_blank", "noopener")`. Middle-click and Ctrl-click work because it is a real link (`<a target="_blank">`).
- A lesson that is not saved yet (no real id) shows the button disabled with the title "Save the lesson first".
- The inline card's own header gets the same link.

### 7.2 Layout

```
┌ top bar: Course › Section › Lesson title   [status]   Preview as learner   Save lesson ┐
├ side list ─────┬ work area ─────────────────────────────────────────────────────────────┤
│ LESSON         │                                                                        │
│ Content ✓      │  the chosen part, full width and full height, scrolling on its own     │
│ Description ✓  │                                                                        │
│ Resources 2    │                                                                        │
│ LEARN & PRACTISE│                                                                       │
│ Notes 5 ideas  │                                                                        │
│ Quiz 8 q       │                                                                        │
│ Practice 2 labs│                                                                        │
└────────────────┴────────────────────────────────────────────────────────────────────────┘
```

- **Top bar**: course title and section title as plain text with a link back to the curriculum; the lesson title (editable in place, as on the card); a status pill (Published / Draft, Free preview); **Preview as learner** (opens the lesson for learners in a new tab); **Save lesson** for the parts that save together (§7.4).
- **Side list** (about 220 px), two groups:
  - Lesson: **Content** (video, audio, reading or document, the thumbnail, visibility, free preview); **Description**; **Resources**.
  - Learn & practise: **Notes**, **Quiz**, **Practice**.
  - Each item shows a count or ✓ when it has something, and a dot when it has unsaved changes.
- **Work area**: the chosen part only, using the full width and full height, scrolling on its own. The side list and top bar stay put.
- The chosen part is in the URL (`?part=notes`), so a reload or a shared link opens the same part. Default: Notes if the lesson has notes, else Content.
- Parts the staff member may not use (for example no `quiz.read`) are left out of the list, as the card leaves out its tabs today.

### 7.3 The parts

- **Content**: the existing content-type selector and media workspace (`LessonContentTypeSelector`, `LessonMediaWorkspace`, reading editor, document preview), the thumbnail, the Published switch and the Free preview switch. Two columns: media on the left (large player or reading editor), settings cards on the right.
- **Description**: the existing description editor at full height.
- **Resources**: the existing resources list and uploader.
- **Quiz**: `QuizAuthoringPanel` for this lesson, at full width. This is the lesson's graded quiz, as on the card.
- **Practice**: the existing Practice panel in two panes: the lesson's labs on the left (with a marker on note-only labs, §8.3), the selected lab's question editor on the right, using the full height.
- **Notes**: a full editor (§7.5).

### 7.4 Saving, leaving, and two tabs

- **What saves where.** Title, content type, Published, Free preview, description, content media and the reading text save together with **Save lesson** (as the card's Save does today). The save logic (`persistLesson`, including the reading request and the old-reading move) moves into a shared hook that the curriculum page and the full page both call. Everything else saves on its own, as today: media and thumbnail on upload, resources on add, quiz and labs in their builders, notes on their own save.
- **Unsaved warning.** Closing or reloading the tab with unsaved lesson fields or unsaved notes asks first (the browser's leave prompt). Switching parts never loses anything: parts stay mounted once opened, like the card's notes today.
- **A version check for lesson fields.** New column `course_lessons.details_version integer not null default 0`. Only the two field saves bump it: the lesson `PATCH` and the reading `PUT`. Media attach, thumbnail, resources and reorder do not, so the page's own upload or a reorder never blocks its next save. Both requests take an optional `expectedDetailsVersion`; when it is older than the row, nothing is written and the answer is `409 LESSON_CHANGED`. Both answers return the new version, and the page keeps it, so its own saves never clash with each other. The page says "This lesson was changed in another tab or by someone else. Reload to see it." The curriculum page sends the version too. Old callers that don't send it work as before. The lesson editor shape gains `detailsVersion`.
- **Browser drafts.** The full page keeps its unsaved lesson fields in `localStorage` under its own key (the card's key plus `:page`), so the two tabs never restore or clear each other's draft. A restored draft that started from an older `detailsVersion` than the server's is offered, not applied: "You have unsaved changes from <time>, made before someone else saved. Restore them?"
- **The curriculum tab stays fresh.** When the curriculum tab gets focus back, it refetches the course editor data, so changes made on the full page show there. If that lesson's inline card is open with unsaved changes, it keeps them and the version check above protects the save.
- **Notes open in both tabs.** Already safe: the notes save refuses to overwrite a newer save and says so.

### 7.5 The notes area

Three columns, like a code editor:

- **Left, tool rail** (about 52 px): the existing `NotesToolbar` buttons, stacked as icons with labels on hover: text styles, idea, timeline, callout, toggle, columns, table, picture, code, math, embed, bookmark, Check yourself, Lab, and the rest. Undo, redo, Preview and Publish sit at the top of the note column.
- **Middle, the note**: the note at the learner's reading width, centred, scrolling on its own. The ideas look (18 px type, 40 px between ideas) as in the studio's Preview, so staff see what learners see.
- **Right, settings panel** (about 300 px): the settings of the block the cursor is in. It grows `NotesLayoutPanel` to cover **every block and every field the note format stores**:
  - paragraph, heading, quote, toggle: colour; heading level, fold on/off, and the heading's link address;
  - idea: the question, "Go deeper" on or off, and what is inside (with Check yourself and Lab entries listed);
  - timeline: add, remove and reorder events; each event's date or label, icon and picture;
  - callout: icon, colour, gap;
  - code: language, wrap, caption;
  - table: header row, header column, add or remove rows and columns;
  - columns: number of columns, widths, gap, stack order on phones;
  - picture: replace, width, align, alt text, caption;
  - embed and bookmark: address, title, description;
  - math: the formula, with a live preview;
  - lists: list kind (bullets, numbers, to-dos);
  - quiz block: the quiz's title and question count, **Change quiz** (picker), **Edit quiz here** (the builder panel, §8);
  - lab block: the lab's title and kind, **Change lab**, **Edit lab here**.
  - When the cursor is in plain text, the panel shows the note's outline (ideas and headings), and clicking one jumps there.
- The inline card's notes keep today's look (toolbar on top, settings below it). Both use the same pieces; only the arrangement differs.

## 8. New quizzes and labs from inside the note

### 8.1 What staff see

- **Check yourself** opens the picker as today, with two choices at the top: **New quiz** and **Pick an existing quiz**.
- **Lab** opens the picker with **New lab** and **Pick a lab of this lesson**.
- **New quiz**: asks for a title (prefilled with the idea's question, or "<note title>: check yourself"), creates the quiz, puts a quiz block in the note at the cursor, and opens the quiz builder in the **builder panel**.
- **New lab**: asks for a title, type and language (the Practice tab's create form), creates the lab as a **note-only lab** (§8.3), puts a lab block in the note, and opens the lab's question editor in the builder panel.
- **Builder panel**: a wide panel over the right side of the notes area (on the full page about 60% of the width; on the inline card it opens as a large dialog). It holds the same builder as the Quiz tab or the Practice tab, with its own save and publish. A **Done** button closes it; the note stays where it was.
- **Edit quiz here / Edit lab here** on a block's settings opens the same panel for an existing quiz or lab.
- The block's warning card (for example "This quiz isn't published yet") updates when the panel closes, so staff see straight away if a publish is still needed.
- The note's own Publish still refuses broken links, as today (unpublished quiz, too many questions, written-answer questions). The builder panel shows those note rules as a line at the top: "For a note: up to 5 questions, choice questions only, and publish it."

### 8.2 Note quizzes

Nothing new in the rules. A quiz made here is an ordinary quiz with no assignment, which is already what a note quiz is: it never shows in the lesson's Quiz part, is never graded, and never counts for progress or the certificate. Learners can check its answers as often as they like.

- The stand-alone quiz list (`/quizzes`) shows these quizzes like any other. It gets a small "In a note" marker when a published note links the quiz, so they don't look like forgotten quizzes. (My call.)
- Removing the block from the note does not delete the quiz. (My call: deleting someone's work because a block moved is worse than a leftover quiz.)

### 8.3 Note-only labs

A lab needs a lesson assignment so that drafts, submissions and credit work. So a note-only lab is a normal assignment on this lesson with a new flag.

- **New column** `coding_assignments.note_only boolean not null default false`. Contracts carry it as `noteOnly`.
- **Rule: a note-only lab lives only in the note.** (My recommendation, made as my call because the owner did not answer; the owner can change it while reading this doc.)
  - Learners don't see it in the lesson's lab list, the course practice list, or the practice section of Progress.
  - It is **never required**: `required` is forced false and the Optional choice is hidden. It never counts toward the certificate, and it never shows as "labs left".
  - A solve **does** count for learning time, streak and activity, exactly as the notes-quiz-and-lab design §12 says for any note lab ("same credit means all of it").
  - It is left out of **every lab count**, solved and total alike ("X of Y solved", labs solved on Progress, course practice totals), so no count ever shows more solved than there are labs.
  - Its lab page `/practice/<course>/<assignment>` still opens (the note's "Open full lab" goes there), behind the same lesson access.
- **Staff** see note-only labs in the lesson's Practice part with an "Only in notes" marker, and a switch **Show in the lesson's lab list** that turns it into a normal lab (flag off; `required` becomes what a new lab made in the Practice tab gets: `false` on this base, `authoring.service.ts:277`; whatever the held certificates branch sets once it merges). Turning a normal lab into a note-only one is allowed only if no learner has submitted it yet, so nobody's certificate count changes under them.
- **Removing the block** does not delete the lab (same call as quizzes). The Practice part marks a note-only lab that no note links as "Only in notes · not in any note yet" so staff can tidy up.
- **Picking an existing lab** in the note works for both normal and note-only labs of this lesson, as today.
- **Held certificates branch.** `feat/required-labs-certificate` (approved, held) counts required labs. Its queries must skip `note_only` labs. Whichever branch merges second adds the filter; this design's plan includes a check in its flow test either way.

## 9. API and data

- Migrations: `coding_assignments.note_only`; `course_lessons.details_version`.
- `PATCH /courses/:id/lessons/:lessonId` and `PUT .../contents/document` accept optional `expectedDetailsVersion`, bump `details_version`, return it, and answer `409 LESSON_CHANGED` when the row is newer (§7.4).
- `POST` create-exercise route (the one `useCreateCodingExercise` calls) accepts `noteOnly: true`. A new `PATCH` on the assignment flips it (with the "no submissions yet" rule for turning it on).
- Learner-facing lab lists in `coding.repository.ts` (lesson labs, course practice list, progress counts, required-lab counts) filter out `note_only`. The single-assignment routes (`GET /coding-assignments/:id`, draft, submissions) do not, so the note and the lab page keep working.
- `GET .../notes/link-options` labs list includes note-only labs with the flag; `links` returns it too, so the editor card can show "Only in notes".
- New quiz from the note: the existing `POST /quizzes` route (no assignment). The note's staff routes already let any course editor see academy quizzes (§10 of the notes-quiz-and-lab design). If the creator lacks `quiz.create`, the **New quiz** button is hidden.
- The page needs one lesson's editor data. If no route returns one lesson with its section and course title, add `GET /courses/:id/lessons/:lessonId/editor` returning the same lesson shape the course editor uses.

## 10. Tests

Per `AGENTS.md`: no frontend unit tests; browser tests only for journeys; ask the owner before any covered test changes.

- **API unit tests**: note-only filter in the learner lab list queries; `required` forced false; the "no submissions" rule when turning note-only on; lesson `PATCH` version check.
- **API flow test** (new file): staff create a note-only lab on a lesson; a learner does not see it in the lesson's labs or the course practice list; the learner opens it by id, submits, and it is accepted; it does not count toward required labs; staff flip it to a normal lab and the learner now sees it; the flip back is refused after a submission; the lab is in no lab count; lesson `PATCH` and reading `PUT` with an old `expectedDetailsVersion` give 409, while a media attach or reorder between two saves does not.
- **Browser journey** (new file): staff open a lesson's **Edit lesson** page from the curriculum (new tab); go to Notes; add an idea; press **Check yourself → New quiz**, write two questions in the builder panel, publish, close; press **Lab → New lab**, write it, publish; publish the note; then a learner opens the lesson's notes and sees both, and the lesson's lab list does not show the note-only lab.
- Existing journeys that open the curriculum (05, 07, 19) are not changed. If any breaks because of the new button, the owner is asked first.

## 11. Calls made in this design (owner to check)

1. Layout B, the side list (owner's choice).
2. The page shows every part, so it saves lesson fields itself, with a new version check on the lesson save (§7.4).
3. The lesson form moves out of `LessonStudioEditor` into shared pieces; the inline card keeps its look (§6.2).
4. Route `/courses/:courseId/edit/lessons/:lessonId`; the chosen part in `?part=` (§7.1, §7.2).
5. The notes settings panel covers every field the format stores, nothing new (§7.5).
6. The builder opens in a wide panel inside the notes area, not a new tab (§6.3).
7. **A lab made in a note is note-only**: hidden from learners' lab lists, never required, never on the certificate; a solve still counts for time and streak (§8.3). This changes behaviour; the owner may choose "a normal lab" instead, which drops the new column and the filters.
8. Note quizzes need no new rule; they get an "In a note" marker in the quiz list (§8.2).
9. Removing a block never deletes the quiz or lab (§8.2, §8.3).
10. A lab can turn note-only only before anyone submits it (§8.3).
11. The version check uses a new `details_version` that only field saves bump, not `updated_at` (§7.4).
12. The full page keeps its own browser draft; an out-of-date draft is offered, not applied (§7.4).
13. Note-only labs are left out of every lab count, solved and total (§8.3).

## 12. Left to the builder

- Exact sizes, icons and copy, within the app's design rules in `apps/web/AGENTS.md`.
- Which pieces of `LessonStudioEditor` and `CurriculumStepPanel` move into shared files, and their names.
- Whether the one-lesson editor route is needed (§9), after checking what the course editor already loads.
- How the tool rail groups buttons once it has more than fits in one column.
