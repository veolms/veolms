# Writing one-idea notes in the notes editor

Date: 2026-12-02. Status: approved by the owner 2026-12-02, with the new tests in §12. Base: `dev` at 5fb14243, on branch `feat/notes-quiz-and-lab` next to the quiz and lab design.

Design inputs:

- the owner's words: "Note section is really good, but if someone is creating a note, how they can create this kind of note? So our note editor needs to get better as well.";
- the owner's spacing ask: the gap after "Go deeper" before the next idea, and the gap between the line under the title and "1 of 5", should be a bit more than normal and about 75% less than in the mock-up (screenshots `reports/design-assets/notes-gap-go-deeper.png` and `notes-gap-intro.png`);
- the mock-up `reports/notes-design-2026-12-01/mockup.html` and the standard `note-standard.md` next to it (owner's checkout, not in git);
- the quiz and lab design `2026-12-02-notes-quiz-and-lab-design.md` (approved, same branch). This design adds to it and does not change it.

## 1. Why

The note standard teaches one idea at a time: a count ("2 of 5"), the learner's question, one picture or diagram, one or two lines, and a closed "Go deeper" fold. A real story is a timeline with an icon per event. The mock-up shows this, and the owner likes it.

Today staff cannot write that note. The editor has headings, toggles, pictures and the rest, but:

- nothing tells the reader that a heading starts an idea, so there is no count and no gap between ideas;
- a toggle named "Go deeper" is an ordinary toggle;
- there is no timeline;
- a PNG or JPEG cannot be added by hand. Only SVG files can, and other pictures only arrive with a Notion paste (`RASTER_BY_HAND_MESSAGE` in `apps/web/src/lesson-notes/editor/svgPictures.ts`).

## 2. Goals

- From the notes editor, a staff member can write a note in the one-idea format:
  - numbered ideas;
  - a picture or diagram per idea;
  - a Go deeper fold per idea;
  - a timeline with icons;
  - the quiz and lab blocks from the quiz and lab design.
- The learner sees that note as the mock-up draws it, with the owner's new spacing.
- A note pasted from Notion can be turned into ideas with a few clicks, without retyping.

## 3. Non-goals

- A new look for notes that have no ideas. Old notes keep today's look.
- Icons and counts on the end parts (the Recap and Check yourself headings, the counts on the Mistakes and Practice folds). They stay ordinary headings and toggle headings for now.
- Converting Notion columns into timeline events on paste.
- Ideas, timelines or uploading pictures by hand in personal notes. Their editor stays as it is.
- The standard's looks for single blocks: a 💡 callout as a bold line, a ➡️ paragraph as a grey takeaway, a ⚠️ callout as a "✕" mistake line, and the two-box comparison. Inside an idea, blocks keep today's look at the ideas-look type size. Those looks need their own data, not naming rules (anti-goal 1), so they are later work.

## 4. Anti-goals (a failure even if it works)

- **The layout depends on how a heading is spelled.** For example, a question needs a "?" to count, or a fold must be named exactly "Go deeper". A typo would silently break the note.
- **The editor and the reader disagree** about what is an idea or what the count is.
- **A timeline picture that learners cannot load**, because the server does not know the picture is in the note.
- **Old notes change look.**

## 5. What exists today

- **The note format.** `lessonNoteDocSchema` in `packages/contracts/src/course/lesson-notes.ts` is a strict Zod union of 16 block types. Child lists use one shared `childBlocksSchema`, so a rule about _where_ a block may sit is a refine on the whole document. The quiz and lab design does the same for its link blocks.
- **Walking the document.** `packages/lesson-notes/src/doc.ts` holds `childBlockLists`, `walkNoteBlocks`, `notePlainText`, `noteMediaIds`, `noteHeadings`, `newHeadingId`, `withFreshHeadingIds` and `noteDocDepth`. `noteDocDepth` counts nesting only under the keys `blocks` and `children`.
- **Pictures and the server.** `noteMediaIds` decides which pictures learners may fetch. `publishedMediaLink` answers 404 for any id it does not list.
- **The editor.** It is Tiptap 3, with one extension per block (`apps/web/src/lesson-notes/editor/extensions/`).
  - The toggle is a node `toggle` holding `toggleSummary` and then blocks. It is drawn with a React node view.
  - Tiptap JSON goes to and from the note format in `packages/lesson-notes/src/tiptap/` (`toDoc`, `fromDoc`, `TIPTAP_NODE`).
- **The toolbar** (`NotesToolbar.tsx`): headings, marks, lists, quote, callout, toggle, code, table, divider, columns, "SVG picture", embed and table of contents.
- **The reader.**
  - `NoteBlockList` stacks blocks 6 px apart (`gap-1.5`).
  - Headings add 16 to 28 px above (`NOTE_HEADING_SPACE`).
  - Body text is 0.975 rem with `leading-7` (`NOTE_ROOT_CLASS`).
  - There is no gap between ideas, because there are no ideas. So the real styles do not have the mock-up's too-large gap today. The new ideas look (§8) is where the spacing is set.
- **Uploading pictures.** The media module uploads a picture in three steps:
  1. `POST /media/presign`, with `type: "image"` and `visibility: "protected"`;
  2. a PUT of the file to the address it returns;
  3. `POST /media/:mediaId/upload-complete`.

  The web helper is in `apps/web/src/services/media/media.service.ts`. An image can be up to 10 MB (`MEDIA_MAX_SIZES.image`). A picture from a Notion paste is stored as the owner's protected media in the same way.

  Saving a draft checks every picture id that `noteMediaIds` lists (`assertNoteMedia` in `lesson-notes.service.ts`). A picture new to the notes must be a ready picture that belongs to the person saving, unless they manage every course's media. Any other id is refused with 400 `INVALID_MEDIA`, which `39-lesson-notes.flow.test.ts` pins. A note holds at most 500 pictures.

- **The studio already has a Preview button** (`NotesEditorSession.tsx`). It draws the current editor content with the reader.
- **Personal notes share the editor code.** `NoteDocEditor.tsx` uses the same `useNoteEditor` and `NotesToolbar`. They keep raster pictures as thread attachments, not as protected media.

## 6. Approaches

1. **Explicit blocks (chosen).** Add a new `idea` block, holding its question, its blocks and an optional Go deeper fold, and a new `timeline` block. The reader counts ideas and spaces them. The editor offers buttons for both.
   - Trade-off: two new block types touch the format, the editor and the reader.
   - Gain: nothing depends on spelling, the editor and the reader agree on what is an idea and what its number is, and the count can't drift.
2. **Naming rules on existing blocks.** This is what the standard's Notion table describes. A heading 2 that ends with "?" is an idea, a toggle named "Go deeper" is the fold, and columns holding a picture and a heading 3 make a story event.
   - Gain: no new data.
   - Cost: a typo breaks the layout, which is anti-goal 1. The reader would also have to guess where an idea ends, and the timeline icon still needs new data.
3. **A note-level "ideas" switch on today's blocks.** Each heading 2 becomes an idea section.
   - Same weakness as 2 for where an idea ends and for the fold.
   - It also forces every heading 2 in the note to be an idea, while the Recap and the end folds are headings too.

Approach 1 is chosen. The naming rules from approach 2 are kept in one place only: the "Turn into idea" command (§10). It turns a pasted Notion section into an idea once, and the staff member sees the result.

## 7. The note format

### 7.1 The `idea` block

```ts
{
  type: "idea",
  id: string,              // noteHeadingIdSchema: the idea's link anchor
  question: NoteInline[],  // inlineContentSchema; the learner's question
  children: NoteBlock[],   // at least 1 block: picture, lines, code...
  deeper?: NoteBlock[],    // the Go deeper fold; at least 1 block when present
}
```

- **Top level only.** A document refine refuses an idea inside any child list, with the issue `{path: "/blocks/<i>/…", message: "An idea can only sit at the top of the note"}`.
- **`children` hold any block except `idea`.** That includes `timeline` and the quiz and lab blocks.
  - The quiz and lab design allows its link blocks at the top level and in toggles. This design adds idea `children` and `deeper` to the places they may sit, so a Practice lab can sit in a Go deeper fold if staff want it there.
  - The per-note limit of 3 per kind does not change.
- **`deeper` is the fold**, always drawn last in the idea and always closed when the page opens. Its line reads "Go deeper", drawn by the reader and not stored. There is at most one per idea, because it is a field and not a block.
- **Ideas and headings share one id space.**
  - `id` is made with `newHeadingId(questionText, taken)` when the idea is created. It is unique among all heading ids and idea ids, and renaming the question keeps it.
  - `withFreshHeadingIds` renews idea ids the same way it renews heading ids.
- **The count is not stored.** The reader numbers the top-level ideas in order: "n of N", where N is the number of top-level ideas.

### 7.2 The `timeline` block

```ts
{
  type: "timeline",
  events: Array<{            // 2 to 12 events
    when: string,            // 1 to 24 characters after trimming, e.g. "2009" or "May 2015"
    icon: TimelineIcon,      // one of the kinds below
    picture?: { mediaId: uuid } | { svg: NoteSvg }, plus alt: string (max 500)
    content: NoteInline[],   // the one line
  }>,
}
```

- **Where it may sit:** anywhere a block may sit, except inside another timeline (it has no child lists).
- **Icons.** The kinds form a fixed list. Each kind is a Phosphor icon, drawn bold at 20 px in a 40 px circle:

| kind        | Phosphor icon  | Picker label        |
| ----------- | -------------- | ------------------- |
| `start`     | TerminalWindow | Start               |
| `release`   | RocketLaunch   | Release             |
| `package`   | Package        | Package             |
| `platform`  | Devices        | New platform        |
| `person`    | User           | A person            |
| `handover`  | UserSwitch     | New lead            |
| `fork`      | GitFork        | Fork                |
| `merge`     | GitMerge       | Merge               |
| `group`     | UsersThree     | Group or foundation |
| `milestone` | Flag           | Milestone           |

- **Colours are not stored.** The reader tints event n with colour `(n − 1) mod 7` of the mock-up's seven-colour list. The tint is the circle at 18% over the canvas, and the icon is the colour mixed 50% with the text colour.
- **The picture has exactly one source**, like an image block. Its alt text is required, but it may be empty for a picture that only decorates.

### 7.3 Code that reads the document

These functions must know about the new blocks:

| Function                     | Change                                                                                                                          |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `childBlockLists`            | idea → `[children, deeper?]`; timeline → none                                                                                   |
| `notePlainText`              | the question, then the children, then the deeper blocks; each event as `when: line`                                             |
| `noteHeadings`               | each idea as `{id, level: 1, text: question}`, in document order among the headings                                             |
| `noteMediaIds`               | adds each timeline picture's `mediaId`. Without this, saving would not check the picture (§5) and learners would get 404 for it |
| `noteDocDepth`               | counts nesting under the key `deeper` as it does under `children`                                                               |
| `markdownDigest`             | an idea as `## question`, its blocks, then `Go deeper:` and the fold's blocks; a timeline as `- when: line` items               |
| tiptap `toDoc` and `fromDoc` | new nodes (§9)                                                                                                                  |

**Personal notes** use the same format. They refuse `idea` and `timeline` the way they refuse the link blocks (quiz and lab design, plan Task 2): the personal note editor has no way to draw them.

## 8. What the learner sees: the ideas look

A note is drawn in the ideas look when its top level holds at least one `idea`. Other notes are drawn exactly as today.

In the ideas look:

- **Type and width.** Body text is 18 px with line height 1.8, in a column of at most 40 rem. This is the mock-up's `body` and `.note`.
- **The line under the title.** If the note's first block is a quote, it is drawn as the mock-up's promise line: grey, 1.1 rem, no bar.
- **Spacing between ideas** (the owner's ask):
  - 40 px above each idea, so 40 px also sits between the line under the title and "1 of N";
  - 40 px between the last idea and the first block after it.

  This is a little more than the 32 px inside an idea, and about 75% less than the mock-up's 152 px.

- **Inside an idea**, the mock-up's `.idea`, `.visual` and `.lines`:
  - the count "n of N" in grey at 0.875 rem, 10 px above the question;
  - the question as an h2, at 1.5 to 1.8 rem, bold;
  - 32 px between the question, each block, and the fold;
  - 16 px between two paragraphs that follow each other.
- **The count is not part of the heading.** It is a separate line above it, so the table of contents, the copy-link button and screen readers name the idea by its question only.
- **Go deeper**, the mock-up's `.fold`:
  - a quiet grey line at 0.95 rem with a caret that turns;
  - the inside at 0.93 rem, with 22 px above and between its blocks;
  - it reuses the toggle's open and close animation (`[data-note-toggle]` in `lesson-notes.css`), with the same reduced-motion rule.
- **Timeline**, the mock-up's `.timeline`:
  - columns are icon, picture (10 rem; 5 rem under 520 px wide), then the year and line;
  - one vertical line runs from the first icon's centre to the last;
  - the year sits level with its icon;
  - without a picture, the picture column is left out.
- **Outside the ideas** (Recap, Check yourself, the end folds), blocks keep today's spacing at the larger type size.

The mock-up file gets the same spacing: `.idea { margin-top: 40px }`, down from 152 px. The standard's Space rule changes to match. Both files are in the owner's checkout.

## 9. The editor

**New Tiptap nodes:**

| Node                | Content                                   | Notes                                                                                       |
| ------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------- |
| `noteIdea`          | `noteIdeaQuestion block+ noteIdeaDeeper?` | not in the `block` group, so it can only sit in `doc`; `doc` becomes `(block \| noteIdea)+` |
| `noteIdeaQuestion`  | `inline*`                                 | like `toggleSummary`                                                                        |
| `noteIdeaDeeper`    | `block+`                                  | can only be the last child of an idea, by the content rule                                  |
| `noteTimeline`      | `noteTimelineEvent{2,12}`                 | in the `block` group                                                                        |
| `noteTimelineEvent` | `inline*`                                 | attrs `when`, `icon`, `picture`                                                             |

**The idea's node view** shows:

- a grey label above the question: "Idea 2 of 5". It counts live, from the document's top-level ideas.
- next to the label, the idea's visible word count: the question plus its children, not the fold. Above 35 words the label adds "aim for 35 or fewer". It's a hint and never blocks saving.
- a placeholder in an empty question: "The learner's question, for example: What is a server?"
- an "Add a picture or diagram" button when the idea's first block is none of image, code, columns or timeline. It opens the picture chooser (§11) and puts the picture first in the idea.
- in the fold, the same quiet "Go deeper" line the reader draws, and a "Remove Go deeper" button. That deletes the fold and its blocks, and undo brings them back.

**The timeline's node view**, per event:

- an icon button that opens a menu of the 10 kinds;
- a text box for `when`;
- a picture slot: Add picture, Change, Remove;
- the line, edited in place;
- a remove button, disabled when only 2 events are left.

Below the events is an "Add event" button, disabled at 12.

**The toolbar** gets a group "One idea":

| Button    | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Idea      | At the top level, or anywhere inside an idea: inserts a new idea after the current top-level block (the current idea, when inside one), with an empty question and an empty paragraph, and puts the cursor in the question. This is how a second idea follows the first, since back-to-back ideas leave no top-level block between them. On a top-level heading 1 or 2 it becomes **Turn into idea** (§10). Inside a toggle or column that is not inside an idea, it is disabled, with the tooltip "Ideas sit at the top of the note". |
| Go deeper | Adds the fold, with an empty paragraph, to the idea the cursor is in, and moves the cursor there. Disabled outside an idea or when the idea already has one.                                                                                                                                                                                                                                                                                                                                                                           |
| Timeline  | Inserts a timeline with two empty `milestone` events.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Picture   | Replaces "SVG picture" (§11).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

The quiz and lab buttons from the quiz and lab design go in the same group. The personal note editor shows none of this group.

**The editor keeps its editing look.** It does not switch to the 18 px type or the 40 px gaps. The node views carry the structure: the idea label and count, the fold line, and the timeline rows. The studio's existing **Preview** draws the note in the ideas look, exactly as learners will see it.

## 10. Turn into idea

This exists for notes pasted from Notion, which arrive as headings and toggles.

On a top-level heading of level 1 or 2 that is not a toggle heading, "Turn into idea" does this:

1. It takes the heading and every top-level block after it, up to and not including the next heading of the same or a higher level, the next idea, or the end of the note.
2. The heading's text becomes the question, and its `id` becomes the idea's `id`, so links to it keep working.
3. If the last block taken is a toggle whose summary, trimmed and ignoring case, is "go deeper", that toggle's blocks become the fold.
4. The other blocks become the idea's children. If there are none, the idea gets one empty paragraph.

This is a pure function, `ideaFromHeading(blocks: NoteBlock[], index: number): NoteBlock[] | null`, in `packages/lesson-notes`. It returns null when the block at `index` does not qualify. The editor applies it as one undoable step.

## 11. Pictures by hand

The toolbar's **Picture** button, and pictures dropped or pasted as files, accept SVG (handled as today) and PNG, JPEG, GIF and WebP up to 10 MB.

- **A raster picture is uploaded** through the media module: presign (`type: "image"`, `visibility: "protected"`), PUT, then upload-complete. It is then inserted as an image block with its `mediaId`, its alt text taken from the file name, and full width.
  - While it uploads, the editor's status line (`NotePasteStatus`) says "Uploading picture…".
  - If it fails, the line says what went wrong, for example "photo.png is larger than 10 MB." Nothing is inserted.
- **The same upload fills** a timeline event's picture slot and the idea's "Add a picture or diagram" button.
- **Lesson notes only.** `useNoteEditor` gets the upload as an option. The lesson studio passes it; the personal note editor does not, and keeps today's SVG-only behaviour and `RASTER_BY_HAND_MESSAGE`.
- **It is stored the same way as a Notion paste picture:** the uploader's protected media. Learners get it only through the existing notes media route, once the note that shows it is published.

## 12. Tests

These are new tests. None of the existing tests change.

| Set             | File                                                                                                | What it pins                                                                                                                                                                                                                                                                                                                                                                                        |
| --------------- | --------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Contract        | `packages/lesson-notes/src/schema.test.ts` (where the note schema's tests live)                     | idea and timeline are accepted; an idea inside a toggle, column or idea is refused with its path; a timeline with fewer than 2 or more than 12 events is refused; an unknown icon kind is refused; a picture with both or neither source is refused                                                                                                                                                 |
| Notes package   | `packages/lesson-notes/src/doc.test.ts`, `ideas.test.ts`, `tiptap/roundTrip.test.ts`                | round trip of an idea with and without a fold, and of a timeline; `noteHeadings`, `noteMediaIds` (timeline pictures), `noteDocDepth` (under `deeper`), `withFreshHeadingIds` (idea ids), plain text and digest; `ideaFromHeading` (stops at the next same-level heading, stops at an idea, takes a trailing "Go deeper" toggle as the fold, keeps the id, refuses a toggle heading and a heading 3) |
| API unit        | `apps/api/src/modules/learning/discussions/notes/note-doc.test.ts` (new cases in the existing file) | personal notes refuse idea and timeline                                                                                                                                                                                                                                                                                                                                                             |
| API flow        | `apps/api/test/flows/52-notes-ideas.flow.test.ts`                                                   | a draft whose timeline picture is not a ready picture is refused with `INVALID_MEDIA`; an owner publishes a note with an idea and a timeline whose event has a stored picture; a learner reads the note and gets a link for the timeline picture (200), while a picture id the note doesn't show is still 404                                                                                       |
| Browser journey | `apps/web/tests/journeys/25-notes-ideas.spec.ts`                                                    | staff open the notes editor, add an Idea, type a question and a line, add Go deeper with a line, then press Idea again from inside the first idea and type a second question, and publish; a learner opens the lesson's notes and sees "1 of 2" and "2 of 2" with their questions, opens the first "Go deeper" and reads its line. Found by role and text only.                                     |

Uploading a picture by hand is checked in the journey if the journey setup can store media. Otherwise it is checked by hand in the browser before the PR, and the PR says so.

## 13. Order and links to the quiz and lab work

- Build the quiz and lab plan first, then this one. Both add blocks to the same union, the same `NoteBlockList` switch, the same toolbar and the same editor extension list. Building them in order avoids two branches rewriting the same lines.
- This work does not depend on server test runs.

## 14. Calls made in this design (owner to check)

1. **New blocks instead of naming rules** (§6). Naming rules survive only in Turn into idea.
2. **The fold is a field of the idea**, so it is always last, there is at most one, and it is always called "Go deeper".
3. **The ideas look turns on by itself** when a note has an idea, with no setting. It brings the mock-up's 18 px type to that note only.
4. **Spacing: 40 px** between ideas and between the intro line and the first idea. This is the owner's "a bit more than normal, about 75% less" (152 × 0.25 = 38, rounded to 40; normal inside an idea is 32).
5. **A fixed list of 10 timeline icons.** The mock-up's Windows logo for 2011 becomes the general "New platform" icon (Devices), because brand logos don't fit a fixed list.
6. **Timeline pictures are optional**, and the column closes up without one.
7. **The word count is a hint** above 35 words and never blocks saving.
8. **No icons on Recap and the end folds yet** (non-goal).
9. **Quiz and lab blocks may also sit in an idea and its fold.** This widens the placement rule of the approved quiz and lab design.
10. **The mock-up and the standard are updated** to 40 px in the owner's checkout.
11. **Inside an idea, Idea adds the next idea after it.** Back-to-back ideas leave no top-level spot for the cursor, so this is how a second idea follows the first.
12. **The editor keeps its editing look.** The studio's Preview shows the ideas look.
13. **Personal notes don't change:** no ideas, no timelines, no raster upload by hand.
14. **The standard's single-block looks come later:** the bold line, the grey takeaway, the ✕ mistake line and the two-box comparison (non-goal).

## 15. Left to the builder

- Exact Tailwind classes, as long as they match the sizes and spacing in §8.
- How the node views are split into files.
- Whether `ideaFromHeading` is applied by replacing a range or by rebuilding the top-level content, as long as it is one undo step.
- The wording of upload errors other than the size one.
