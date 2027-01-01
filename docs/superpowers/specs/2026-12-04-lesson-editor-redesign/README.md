# Lesson editor redesign: mock-ups for the owner (2026-12-04)

Open `index.html` in a browser. The pages are real HTML, with the app's own colours, its Manrope font and its Phosphor icons. Buttons that open and close panels work.

## What each screen shows

1. **Edit lesson page, Notes (recommended).** No breadcrumb: only "Curriculum" (back), the lesson title, "Preview as learner" and "Save lesson". The left list of parts has real icons and shrinks to icons only. Each part has its own coloured icon and header. Code in the note is coloured. All the note's actions ("Publish note", Save, Preview, and Delete notes inside the ⋯ menu) and the block settings sit in one right panel. Close it, and the note gets the full width while a small floating button keeps "Publish note" in reach.
2. **Three choices for the note's buttons.** A: a slim bar above the note. B (recommended): everything in the right panel, which closes fully. C: a small toolbar floating next to the selected block. B wins: one rule for every part, the full width when you want it, and Publish always one click away.
3. **Quiz.** A list "Quizzes in this lesson" with a big "New quiz" button on top. Click a quiz to switch. The quiz has a clear header: title, status, "2 questions", "2 points", "Preview" and "Publish changes". Questions are the main thing on screen, and "Add question" shows the question types as big choices. Settings (visibility, free preview, where the quiz is used) sit in a panel you can close. The quiz list shrinks to numbers or closes.
4. **Practice.** The same labs builder, cleaned up. The colours next to "Add lab" are fixed. The see-through chips are gone: "Live" and "Draft" are a dot plus a word, and "Easy" is a solid label. The lab list shrinks or closes. "Show in the lesson's lab list" is a clear switch.
5. **Content, Description, Resources.** Each has its own header and icon. Content shows the video, the thumbnail (as it will work after the thumbnails PR), and its settings in a closable panel. Description is written in place. Resources: drag files in.
6. **Curriculum lesson card.** The tabs row is gone; Quiz, Practice and Notes now live only on the Edit lesson page. Description and Resources are always there and edited in place, with Resources in the empty space under Free preview. "Edit lesson" is now the first button.
7. **Ways in from the learner side (staff only).** "Edit lesson" is the first item in a lesson card's ⋮ menu. "Edit notes" in the note viewer opens the Edit lesson page straight on Notes, ready to type.

## Choices that need the owner's word

- The notes' buttons: B is recommended (screen 2).
- "Edit notes" opens the Edit lesson page on Notes, not a second editor inside the viewer (recommended: one editor, one place).
- "Edit lesson" from the ⋮ menu opens the page on Content.
- Part colours: Content blue, Description slate, Resources teal, Notes amber, Quiz violet, Practice green, all solid.

## Tests

See TESTS.md. Four browser tests need small changes because the Notes tab and the notes' buttons move. Nothing changes without the owner's yes.

## Not real in the mock-ups

The video is drawn, not played. Dragging to reorder is not wired. The second quiz, the file names and the quiz answers are made up.
