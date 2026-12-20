# One-idea Notes in the Notes Editor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Staff write one-idea notes in the notes editor, and learners read them as the mock-up draws them. That means numbered ideas, a picture per idea, a Go deeper fold, a timeline with icons, and pictures uploaded by hand.

**Architecture:**

- Two new note block types: `idea`, which holds its question, its blocks and an optional `deeper` fold, and `timeline`.
- `packages/lesson-notes` learns to walk them. It also gets `ideaFromHeading`, which turns a pasted Notion section into an idea.
- The reader switches to the "ideas look" when a note has an idea.
- The editor gets Tiptap nodes, node views and a "One idea" toolbar group.
- Pictures uploaded by hand use the media module's presign upload.

**Tech Stack:**

- Zod (`packages/contracts`)
- `packages/lesson-notes` (`node --test` with tsx)
- Fastify flow tests (`apps/api`)
- React and Tiptap 3 (`apps/web`)
- Playwright journeys

**Spec:** `docs/superpowers/specs/2026-12-02-notes-idea-editor-design.md`. It is the source of every value below. Read it first.

**Prerequisite:** Build `docs/superpowers/plans/2026-12-02-notes-quiz-and-lab.md` first, on the same branch. This plan edits the same union, switch, toolbar and extension list, and widens that plan's link-block placement rule.

## Global Constraints

- **Branch and commits:**
  - The branch is `feat/notes-quiz-and-lab`. Never commit to `dev` or `development`. Never push.
  - Every commit message ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
  - `docs/superpowers/` is excluded in `.git/info/exclude`, so add files there with `git add -f`.
  - Commit hooks need pnpm. Run `corepack enable --install-directory <scratch dir> pnpm` and put that directory on `PATH`. Never use `--no-verify`.
- **Database:** never run `db:migrate` or `db:seed` on the main `veolms` DB.
- **Tests:**
  - No frontend unit tests under `apps/web`. Browser tests are journeys, and they find elements by role, label or text.
  - Never change, skip or delete an existing test to get a green run. Add new cases only.
  - Before each commit that touches `apps/web`, run `pnpm --filter @veolms/web typecheck` and `pnpm lint`.
- **Layering:** follow `apps/api/AGENTS.md` and `apps/web/AGENTS.md`, and use contracts from `@veolms/contracts` only.
- **Values:**

  | What                | Value                                   |
  | ------------------- | --------------------------------------- |
  | Timeline events     | 2 to 12                                 |
  | `when`              | 1 to 24 characters after trimming       |
  | Picture `alt`       | at most 500 characters                  |
  | Word hint           | 35                                      |
  | Raster upload types | PNG, JPEG, GIF, WebP                    |
  | Raster upload size  | at most `MEDIA_MAX_SIZES.image` (10 MB) |

- **Timeline icon kinds**, in this order: `start`, `release`, `package`, `platform`, `person`, `handover`, `fork`, `merge`, `group`, `milestone`.
  - Phosphor icons: TerminalWindow, RocketLaunch, Package, Devices, User, UserSwitch, GitFork, GitMerge, UsersThree, Flag.
  - Picker labels: "Start", "Release", "Package", "New platform", "A person", "New lead", "Fork", "Merge", "Group or foundation", "Milestone".
- **Ideas look sizes:**

  | What                                         | Value                                            |
  | -------------------------------------------- | ------------------------------------------------ |
  | Body                                         | 18 px, line height 1.8                           |
  | Column                                       | at most 40 rem                                   |
  | Gap above each idea, and after the last idea | 40 px (replaces the list gap, never added to it) |
  | Gap inside an idea                           | 32 px                                            |
  | Gap between two paragraphs                   | 16 px                                            |
  | Count                                        | 0.875 rem, grey, 10 px above the question        |
  | Question                                     | h2, 1.5 to 1.8 rem, bold                         |
  | Fold line                                    | 0.95 rem, grey                                   |
  | Fold inside                                  | 0.93 rem, 22 px above and between blocks         |
  | Timeline circle                              | 40 px (36 px under 520 px wide)                  |
  | Timeline icon                                | 20 px, bold                                      |
  | Timeline picture column                      | 10 rem (5 rem under 520 px wide)                 |

- **Copy, verbatim:**
  - "Go deeper"
  - "Remove Go deeper"
  - "Idea {n} of {N}"
  - "{w} words"
  - "aim for 35 or fewer"
  - "The learner's question, for example: What is a server?"
  - "Add a picture or diagram"
  - "Ideas sit at the top of the note"
  - "Turn into idea"
  - "Uploading picture…"
  - "{file} is larger than 10 MB."
  - "Add event"
  - "Personal notes can't hold ideas or timelines."
  - Idea placement issue: "An idea can only sit at the top of the note"

## Review Focus

1. **A timeline picture a learner cannot load.** `noteMediaIds` must list timeline pictures. If it doesn't, saving skips their check and the learner media route answers 404. Pinned in Task 1's `doc.test.ts` and Task 3's flow test.
2. **An idea inside a toggle, column or other idea,** from a crafted request or an old client. The server refuses it, with the issue path. Pinned in Task 1's schema test.
3. **Turn into idea on a section followed by the end parts.** A Recap heading 2 or a "Mistakes" toggle heading 2 must stop the section and must not be swallowed into the idea. Pinned in Task 2's tests.
4. **Two anchors with the same id,** after a paste that brings an idea whose id matches a heading. `withFreshHeadingIds` renews idea ids. Pinned in Task 1's `doc.test.ts`.
5. **Nesting hidden under `deeper`.** A hostile document nests blocks under the `deeper` key to slip past the depth guard. `noteDocDepth` counts `deeper`. Pinned in Task 1's `doc.test.ts`.

---

### Task 1: Idea and timeline blocks in the note format

**Files:**

- Modify: `packages/contracts/src/course/lesson-notes.ts` (the `NoteBlock` union, `blockSchemas`, and the `lessonNoteDocSchema` superRefine that the quiz and lab plan's Task 1 added)
- Modify: `packages/lesson-notes/src/doc.ts`, `markdownDigest.ts`, `tiptap/types.ts`, `tiptap/toDoc.ts`, `tiptap/fromDoc.ts`, `index.ts`
- Create: `packages/lesson-notes/src/ideas.ts` (helpers in this task; `ideaFromHeading` comes in Task 2)
- Test: `packages/lesson-notes/src/schema.test.ts`, `doc.test.ts`, `markdownDigest.test.ts`, `tiptap/roundTrip.test.ts`, and create `ideas.test.ts`
- Modify: `apps/web/src/lesson-notes/blocks/NoteBlockList.tsx` (temporary `return null` cases)

**Interfaces:**

- Produces, in contracts:

  ```ts
  export const TIMELINE_ICONS = [
    "start",
    "release",
    "package",
    "platform",
    "person",
    "handover",
    "fork",
    "merge",
    "group",
    "milestone",
  ] as const;
  export type TimelineIcon = (typeof TIMELINE_ICONS)[number];
  export const NOTE_TIMELINE_MIN_EVENTS = 2,
    NOTE_TIMELINE_MAX_EVENTS = 12,
    NOTE_TIMELINE_WHEN_MAX = 24;
  export interface NoteIdeaBlock {
    type: "idea";
    id: string;
    question: NoteInline[];
    children: NoteBlock[];
    deeper?: NoteBlock[];
  }
  export type NoteTimelinePicture = ({ mediaId: string } | { svg: string }) & {
    alt: string;
  };
  export interface NoteTimelineEvent {
    when: string;
    icon: TimelineIcon;
    picture?: NoteTimelinePicture;
    content: NoteInline[];
  }
  export interface NoteTimelineBlock {
    type: "timeline";
    events: NoteTimelineEvent[];
  }
  ```

  - `children` is `.min(1)`. `deeper` is `.min(1).optional()`.
  - `id` uses `noteHeadingIdSchema` and `question` uses `inlineContentSchema`.
  - The picture is a strict object with exactly one of `mediaId` (uuid) and `svg` (`noteSvgSchema`).

- Produces, in `@veolms/lesson-notes` (`ideas.ts`, exported from `index.ts`):

  ```ts
  export function noteHasIdeas(doc: LessonNoteDoc): boolean; // a top-level idea exists
  export function noteHasIdeaBlocks(doc: LessonNoteDoc): boolean; // an idea or a timeline anywhere
  export function noteIdeaNumbers(doc: LessonNoteDoc): {
    byId: Map<string, number>;
    total: number;
  }; // 1-based, top-level order
  export function countWords(text: string): number; // runs of non-whitespace
  export const NOTE_IDEA_WORD_HINT = 35;
  ```

- Produces the Tiptap names `TIPTAP_NODE.idea = "noteIdea"`, `ideaQuestion = "noteIdeaQuestion"`, `ideaDeeper = "noteIdeaDeeper"`, `timeline = "noteTimeline"` and `timelineEvent = "noteTimelineEvent"`.
  - A timeline event's attrs are `{ when, icon, picture }`, where `picture` is `NoteTimelinePicture | null`.
  - Its content is inline text.

- [ ] **Step 1: Write the failing schema tests** in `schema.test.ts`, using the file's existing helpers:

```ts
test("an idea with a question, blocks and a Go deeper fold passes at the top level", ...);
test("an idea without deeper passes; an idea with empty children or an empty deeper is refused", ...);
test("an idea inside a toggle, a column, a toggle heading or another idea is refused at its path", () => {
  // e.g. toggle at /blocks/0 holding an idea: one issue, path ["blocks",0,"children",0],
  // message "An idea can only sit at the top of the note"
});
test("a timeline with 2 and with 12 events passes; with 1 or 13 events it is refused", ...);
test("a timeline event with an unknown icon, an empty or 25-character when, or a picture with both or neither source is refused", ...);
test("a quiz and a lab block pass inside an idea's children and inside its deeper fold", ...);
```

- [ ] **Step 2: Run them and check that they fail**

Run: `pnpm test:notes`. Expected: FAIL, because `idea` is not a valid `type`.

- [ ] **Step 3: Add the schemas and the placement rule**
  - Add both schemas to `blockSchemas`, and the interfaces and `TIMELINE_ICONS` to the module.
  - In the document's superRefine, which already walks blocks for link placement:
    - add an issue for any `idea` whose parent is not the document root;
    - add idea `children` and `deeper` to the parents a `quiz` or `lab` may sit in.
  - `trim` the `when` before checking its length.

- [ ] **Step 4: Write the failing helper tests**
  - `doc.test.ts`:
    - `childBlockLists(idea)` is `[children, deeper]`, and `[children]` without a fold. For a timeline it is `[]`.
    - `noteHeadings` lists an idea as `{id, level: 1, text}` between the headings around it.
    - `noteMediaIds` lists a timeline picture's `mediaId`, once, in document order.
    - `noteDocDepth` of a document nested 40 levels deep under `deeper` keys is more than 32.
    - `withFreshHeadingIds` gives a new id to an idea whose id is taken.
    - `notePlainText` gives the question, then the children, then the fold, then events as `2009: Node.js is born`.
  - `markdownDigest.test.ts`: an idea digests as `## question`, its blocks, then `Go deeper:` and the fold's blocks. A timeline digests as `- 2009: …` items.
  - `roundTrip.test.ts`: `toDoc(fromDoc(d))` deep-equals `d` for an idea with a fold, an idea without one, and a timeline with one SVG picture, one media picture and one event without a picture.
  - `ideas.test.ts`:
    - `noteIdeaNumbers` numbers only top-level ideas, and the total counts them.
    - `noteHasIdeas` is false when the only idea-like block is a timeline.
    - `noteHasIdeaBlocks` is true for a timeline inside a toggle.
    - `countWords("  What is   a server? ")` is 4.

- [ ] **Step 5: Implement**
  - Update `childBlockLists`, `blockLines` (plain text), `noteHeadings`, `noteMediaIds`, `withFreshHeadingIds` and `markdownDigest`.
  - In `noteDocDepth`, set `blockList: key === "blocks" || key === "children" || key === "deeper"`.
  - Add the five `TIPTAP_NODE` names. Map them in `toDoc` and `fromDoc`:
    - `noteIdea` holds a `noteIdeaQuestion` first, then the blocks, then an optional last `noteIdeaDeeper`;
    - the idea's `id` is a node attr.
  - In `NoteBlockList.tsx`, add `case "idea": case "timeline": return null;` so the web builds. Task 4 replaces these lines.

- [ ] **Step 6: Run the tests and check that they pass**

Run: `pnpm test:notes`, then `pnpm --filter @veolms/contracts typecheck` and `pnpm --filter @veolms/web typecheck`. Expected: PASS.

- [ ] **Step 7: Commit** with the message `feat(notes): idea and timeline blocks in the note format`.

### Task 2: Turn a heading into an idea

**Files:**

- Modify: `packages/lesson-notes/src/ideas.ts`
- Test: `packages/lesson-notes/src/ideas.test.ts`

**Interfaces:**

- Produces `export function ideaFromHeading(blocks: readonly NoteBlock[], index: number): NoteBlock[] | null`. It returns the whole new top-level list, or null when `blocks[index]` does not qualify.

- [ ] **Step 1: Write the failing tests**

```ts
test("takes the heading 2 and the blocks after it up to the next heading 2; the question and id come from the heading", ...);
test("a heading 1 stops at the next heading 1 but takes heading 2s and 3s under it", ...);
test("stops at the next idea and at the end of the note", ...);
test("a trailing toggle whose summary is ' Go Deeper ' becomes the fold; a toggle named otherwise stays a child", ...);
test("a Recap heading 2 or a 'Mistakes' toggle heading 2 after the section stops it and stays outside the idea", ...);
test("a heading with nothing under it becomes an idea with one empty paragraph", ...);
test("returns null for a heading 3, a toggle heading, a paragraph, or an index out of range", ...);
```

- [ ] **Step 2: Run them and check that they fail**

Run: `pnpm test:notes`. Expected: FAIL, because `ideaFromHeading` is not exported.

- [ ] **Step 3: Implement `ideaFromHeading`** following spec §10, steps 1 to 4. Match the fold's summary on `inlineText(summary).trim().toLowerCase() === "go deeper"`. Copy the blocks; never change the input.

- [ ] **Step 4: Run the tests and check that they pass**

Run: `pnpm test:notes`. Expected: PASS.

- [ ] **Step 5: Commit** with the message `feat(notes): turn a pasted section into an idea`.

### Task 3: Server checks: personal notes, and timeline pictures end to end

**Files:**

- Modify: `apps/api/src/modules/learning/discussions/notes/note-doc.ts` (`parseLearnerNoteDoc`)
- Test: `apps/api/src/modules/learning/discussions/notes/note-doc.test.ts` (new cases only)
- Create: `apps/api/test/flows/52-notes-ideas.flow.test.ts`, and add its row to `apps/api/test/flows/README.md`

**Interfaces:**

- Consumes `noteHasIdeaBlocks` (Task 1).

- [ ] **Step 1: Write the failing unit tests**
  - A personal note with a top-level idea is refused with 400 `NOTES_INVALID`.
  - A personal note with a timeline inside a toggle is refused the same way.

  Use the file's `await test(...)` style.

- [ ] **Step 2: Run them and check that they fail**

Run: `pnpm test:api`. Expected: the two new tests FAIL.

- [ ] **Step 3: Refuse the blocks.** In `parseLearnerNoteDoc`, next to the quiz and lab plan's link-block refusal, throw `httpError(400, "NOTES_INVALID", "Personal notes can't hold ideas or timelines.")` when `noteHasIdeaBlocks(doc)` is true.

- [ ] **Step 4: Write the flow test.** Copy the setup of `39-lesson-notes.flow.test.ts`, including its `imageAsset` helper for a stored picture. Then:
  1. A draft with a timeline event whose picture `mediaId` is a random uuid is refused with 400 `INVALID_MEDIA`.
  2. The owner saves and publishes a note: a quote, then one idea (question, a paragraph, and a `deeper` paragraph), then a timeline of two events, the first with a stored picture.
  3. A learner who may open the lesson gets the note (200). Its `doc` deep-equals the published one.
  4. The learner gets the timeline picture's link from `/courses/:courseId/lessons/:lessonId/notes/media/:mediaId` (200).
  5. Another stored picture that the note doesn't show is 404 `NOTE_MEDIA_NOT_FOUND`.

- [ ] **Step 5: Run the tests**

Run: `pnpm test:api`, then `pnpm test:flows`. Expected: PASS. Docker Postgres must be up. Unset `OPENAI_API_KEY` for the flow run.

- [ ] **Step 6: Commit** with the message `feat(notes): personal notes refuse ideas; flow for timeline pictures`.

### Task 4: The ideas look in the reader

**Files:**

- Create: `apps/web/src/lesson-notes/blocks/NoteIdeaBlock.tsx`, `NoteTimelineBlock.tsx`, `timelineIcons.ts`
- Modify: `NoteBlockList.tsx`, `NoteBlocksContext.tsx`, `noteBlockStyles.ts`, `NoteTextBlocks.tsx` (the promise quote), `lesson-notes.css`, `index.ts`
- Modify: `apps/web/src/lesson-notes/reader/NoteRenderer.tsx`

**Interfaces:**

- Consumes `noteHasIdeas` and `noteIdeaNumbers` (Task 1).
- Produces:
  - `NoteBlocksEnvironment.ideas?: { byId: Map<string, number>; total: number }`, set by `NoteRenderer` only when `noteHasIdeas(doc)`;
  - `NOTE_IDEAS_ROOT_CLASS` in `noteBlockStyles.ts`;
  - `TIMELINE_ICON: Record<TimelineIcon, { Icon: PhosphorIcon; label: string }>` in `timelineIcons.ts`. Task 7's picker uses it.

- [ ] **Step 1: Draw the idea.** `NoteIdeaBlock` draws:
  - the count line "n of N" (`<p>`, grey). It is not inside the heading.
  - the question as an `h2` with `id={headingIdPrefix + id}`, `tabIndex={-1}`, `scroll-mt-24`, and `renderHeadingAction` beside it, as `NoteHeadingBlock` does;
  - the children through `NoteBlockList`;
  - the fold as `<details data-note-toggle>` with a quiet summary ("Go deeper" and `NoteToggleCaret`), always closed at first.

  Use the sizes from Global Constraints.

- [ ] **Step 2: Draw the timeline.** `NoteTimelineBlock` draws an `<ol>`, with one `<li>` per event:
  - the circle and icon, tinted with colour `(n − 1) mod 7` of `#5fa04e, #cb3837, #5aa9f5, #e879a6, #f2d23c, #f5b04c, #7c5cff`, as in the mock-up's `.node`;
  - the picture, through `MediaImage` for `mediaId` or a `data:` image for `svg`, as `NoteImageBlock` does;
  - `when` as an `h3`, and the line.

  Put the line joining the icons and the colours in `lesson-notes.css`, scoped under `.lesson-note`.

- [ ] **Step 3: Switch on the ideas look.**
  - `NoteRenderer` computes `ideas` with `useMemo`. When the note has ideas, it adds `NOTE_IDEAS_ROOT_CLASS`.
  - The top-level list puts exactly 40 px above each idea and above the first block after an idea, instead of its `gap-1.5`.
  - When the note's first block is a quote, it gets the promise look.
  - Replace the Task 1 `return null` cases.
- [ ] **Step 4: Check it in the browser.**
  1. Start the web app with `preview_start`.
  2. Paste the spec §8 example as a draft through the editor's dev path, or publish one from Task 3's flow data.
  3. Check in light and dark, at 375 px and at desktop width, that the spacing matches Global Constraints. Read it with computed styles, not by eye.
  4. Check that a note without ideas looks exactly as before. Compare one existing note before and after.
- [ ] **Step 5: Typecheck, lint and commit** with the message `feat(notes): the ideas look in the note reader`.

### Task 5: Pictures by hand in the notes editor

**Files:**

- Create: `apps/web/src/lesson-notes/editor/notePictureUpload.ts`
- Modify: `apps/web/src/lesson-notes/editor/useNoteEditor.ts` (paste and drop), `NotesToolbar.tsx` ("SVG picture" becomes "Picture" when uploads are on), `NotesEditorSession.tsx` (turns uploads on), `NotePasteStatus.tsx`
- Keep: `svgPictures.ts` and `RASTER_BY_HAND_MESSAGE`. The personal note editor (`apps/web/src/learning/note-doc/NoteDocEditor.tsx`) shares `useNoteEditor` and `NotesToolbar` and keeps today's SVG-only behaviour.

**Interfaces:**

- Produces:

  ```ts
  export const RASTER_PICTURE_TYPES = [
    "image/png",
    "image/jpeg",
    "image/gif",
    "image/webp",
  ] as const;
  export function isRasterPicture(file: File): boolean;
  export async function uploadNotePicture(
    file: File,
    signal: AbortSignal,
  ): Promise<{ mediaId: string } | { problem: string }>;
  ```

  `uploadNotePicture` runs `mediaService.presignMediaUpload` (`type: "image"`, `visibility: "protected"`), then `uploadFileToPresignedUrl`, then `confirmUpload`, as `CourseBannerUpload.tsx` does. It checks the size before presigning.
  - `useNoteEditor` takes a new option `uploadPicture?: typeof uploadNotePicture`. Only `NotesEditorSession` passes it.
  - With the option, `useNoteEditor` exposes `addPictureFiles(files: File[], at: number | null)`, which handles SVG as today and raster through the option. Without it, paste and drop behave exactly as today, including `RASTER_BY_HAND_MESSAGE`.
  - `NotesToolbar` gets the same switch through the `lessonTools` prop that the quiz and lab plan's Task 11 adds. With `lessonTools` it shows "Picture" and the "One idea" group; without it, it shows "SVG picture" and no group.
  - It also exposes `choosePicture(onPicked: (picture: NoteTimelinePicture) => void)`, which Tasks 6 and 7 use for their slots.

- [ ] **Step 1: Implement the upload and the editor wiring.**
  - Pasted, dropped and chosen raster files say "Uploading picture…" in the status line.
  - Each file becomes an image block with `mediaId`, `alt` taken from the file name without its extension, `width: 1`, `align: "center"` and an empty caption.
  - A file over 10 MB says "{file} is larger than 10 MB." and inserts nothing.
  - Any other failure says what failed and inserts nothing.
- [ ] **Step 2: Check it in the browser.** Drive the staff notes editor in the preview:
  1. Add a PNG with the Picture button, by drag and drop, and by paste.
  2. Save. The draft is accepted, so the media rule passes.
  3. Try an 11 MB file and check the message.
  4. Block the PUT with the network tool and check that nothing is inserted.
  5. In a personal note, check that dropping a PNG still shows the old message and that the toolbar has no "One idea" group.

  Record what was checked in the commit body.

- [ ] **Step 3: Typecheck, lint and commit** with the message `feat(notes): add PNG, JPEG, GIF and WebP pictures by hand`.

### Task 6: Ideas in the notes editor

**Files:**

- Create: `apps/web/src/lesson-notes/editor/extensions/idea.tsx`
- Modify: `extensions/index.ts`, `NotesToolbar.tsx`

**Interfaces:**

- Consumes:
  - `TIPTAP_NODE.idea`, `ideaQuestion` and `ideaDeeper`, plus `countWords` and `NOTE_IDEA_WORD_HINT` (Task 1);
  - `ideaFromHeading` (Task 2);
  - `choosePicture` (Task 5).
- Produces the Tiptap commands `insertIdea()`, `turnIntoIdea()` and `addIdeaDeeper()`.
  - `insertIdea()` works at the top level and anywhere inside an idea. Inside an idea it inserts the new idea right after that idea, because back-to-back ideas leave no top-level block for the cursor.
  - It is disabled only inside a toggle or column that is not inside an idea.

- [ ] **Step 1: The nodes.**
  - Configure `StarterKit` with `document: false`, and add `Document.extend({ content: "(block | noteIdea)+" })`.
  - `noteIdea` has content `noteIdeaQuestion block+ noteIdeaDeeper?`, is not in the `block` group, and has an `id` attr.
  - `noteIdeaQuestion` has content `inline*`.
  - `noteIdeaDeeper` has content `block+`.
  - A new idea's `id` comes from `newHeadingId` over every heading and idea id in the document.
- [ ] **Step 2: The idea's node view.**
  - The label "Idea {n} of {N}" counts the document's top-level `noteIdea` nodes. Next to it is "· {w} words", with "aim for 35 or fewer" above the hint. Count the question's and the children's text, not the fold's.
  - The question's placeholder is the spec's text.
  - "Add a picture or diagram" shows when the first child is not `noteImage`, `codeBlock`, `columns` or `noteTimeline`. It calls `choosePicture` and puts the image first.
  - The fold draws a "Go deeper" line and a "Remove Go deeper" button, which is one undo step.
- [ ] **Step 3: The toolbar group "One idea".** Put Idea or Turn into idea, Go deeper, Timeline (Task 7 wires it), Picture, and the quiz and lab buttons in it. Follow spec §9 for when each is disabled and for its tooltip.
  - `turnIntoIdea` maps the editor's top-level content to the note format (`toDoc`) and applies `ideaFromHeading`. It then replaces the top-level content in one transaction, keeping the cursor in the question.
- [ ] **Step 4: Check it in the browser.** In the staff editor:
  1. Insert two ideas and check that the labels read "Idea 1 of 2" and "Idea 2 of 2".
  2. Type 36 words and check the hint.
  3. Add and remove Go deeper, and undo.
  4. Paste a Notion page with H2 sections and a "Go deeper" toggle. Use Turn into idea on each section and check the result in the reader preview.
  5. Try to put an idea inside a toggle: the button is disabled with its tooltip.
  6. Check that the editor keeps its editing look, and that Preview shows the ideas look.
- [ ] **Step 5: Typecheck, lint and commit** with the message `feat(notes): write ideas in the notes editor`.

### Task 7: Timelines in the notes editor

**Files:**

- Create: `apps/web/src/lesson-notes/editor/extensions/timeline.tsx`
- Modify: `extensions/index.ts`, `NotesToolbar.tsx`

**Interfaces:**

- Consumes `TIMELINE_ICON` (Task 4), `choosePicture` (Task 5), and the timeline constants (Task 1).

- [ ] **Step 1: The nodes and their view.**
  - `noteTimeline` is in the `block` group, with content `noteTimelineEvent{2,12}`.
  - `noteTimelineEvent` has content `inline*` and attrs `when`, `icon` and `picture`.
  - Each event row has:
    - an icon button that opens a menu of the 10 kinds, labelled from `TIMELINE_ICON`;
    - a `when` text box with `maxLength` 24;
    - a picture slot with Add picture, Change and Remove;
    - the editable line;
    - a remove button, disabled at 2 events.
  - "Add event" is disabled at 12.
  - The Timeline toolbar button inserts two `milestone` events with `when` empty. The editor marks an empty `when` and refuses to save until it is filled, using the editor's existing save-error path (`noteSaveErrors.ts`).
- [ ] **Step 2: Check it in the browser.**
  1. Build the mock-up's Node.js timeline with three events and an uploaded picture.
  2. Change the icons.
  3. Remove an event down to 2 and add one up to 12.
  4. Publish, and read it as a learner in light and dark.
- [ ] **Step 3: Typecheck, lint and commit** with the message `feat(notes): write timelines in the notes editor`.

### Task 8: The journey, and the whole suite

**Files:**

- Create: `apps/web/tests/journeys/25-notes-ideas.spec.ts`, and add its row to `apps/web/tests/journeys/README.md`

- [ ] **Step 1: Write the journey.** Use the owner and lesson setup of `19-lesson-notes.spec.ts`.
  1. The owner opens the lesson's notes editor and presses "Idea".
  2. They type the question "What is a server?" and the line "A computer that answers requests."
  3. They press "Go deeper" and type "It runs all day."
  4. With the cursor still inside the first idea, they press "Idea" again and type the question "What is a client?".
  5. They save and publish.
  6. A learner opens the lesson's notes from the More menu and sees "1 of 2" with the heading "What is a server?", and "2 of 2" with the heading "What is a client?".
  7. They do not see "It runs all day." until they open the first "Go deeper".

  If the journey setup stores media (check how `20-personal-notes.spec.ts` gets pictures), the owner also adds a PNG with "Picture" and the learner sees an image with its alt text. Find everything by role, label or text.

- [ ] **Step 2: Run it.** Run `pnpm test:browser -- 25-notes-ideas`. Expected: PASS. It needs Docker Postgres and Chrome.
- [ ] **Step 3: Run everything.** Run `pnpm test:all`. Expected: PASS. If an existing test fails, stop and report whether the app or the test is wrong. Do not change the test.
- [ ] **Step 4: Commit** with the message `test(notes): journey for writing and reading a one-idea note`.
