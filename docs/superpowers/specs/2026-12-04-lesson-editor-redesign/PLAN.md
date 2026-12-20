# Design plan: lesson editor mock-ups

## Direction in one line

A quiet, dark workshop: chrome (top bar, rail, panels) recedes in two flat surface steps; the work area is the one bright, roomy surface, and each lesson part announces itself with one solid colour tile. Nothing glows, nothing floats except the closed-panel pill.

## Tokens (from the brief, ocean dark)

- Shell #12151a; top bar and rail #161a20; right panel and inner lists #171b22 (canvas); work area #1e242d (main frame); cards on it #282f39; raised #303843; hover #333d49; selected #293b58; track #1d232c.
- Text #f4f8ff / #dce6f6 / #a6b9d4. Accent #7193ff, hover #5f82ee, ink on accent #07102a.
- Hairline rgba(244,248,255,.09). Exactly one hairline between rail | work | panel. No card borders.
- Radius 8 controls, 10 fields, 12 rows, 18 panels. Pills round.
- Manrope Variable from ./manrope-core.woff2. Mono stack from the brief.
- Icons: Phosphor bold, rendered to static SVG by tools/icons.mjs into icons.js (no network).

## Part colours (solid fills, dark glyph #0d1219 on top)

| Part                                                  | Hex     | vs #1e242d | glyph on tile |
| ----------------------------------------------------- | ------- | ---------- | ------------- |
| Content (sky blue, kept apart from accent periwinkle) | #6fa6dc | 6.1:1      | 7.3:1         |
| Description (slate)                                   | #9babc2 | 6.7:1      | 8.1:1         |
| Resources (teal)                                      | #4fb5a5 | 6.3:1      | 7.6:1         |
| Notes (amber)                                         | #dfb04e | 7.8:1      | 9.4:1         |
| Quiz (violet)                                         | #a48ce6 | 5.6:1      | 6.7:1         |
| Practice (green)                                      | #62bd82 | 6.8:1      | 8.2:1         |

The colour appears in exactly two places: the part's tile in the rail, and the tile in the part header. Never as text tints, never translucent.

## Chips (chosen style)

- Status = dot plus word, no fill: Published / Live (green dot), Draft (muted ring dot), Unpublished changes (amber dot).
- Kind or level = solid small pill, dark text: Easy #62bd82, Medium #dfb04e, Hard #ef8b9b; question type on light slate #b4c2d6.
- Counts are plain text facts, each its own element, spaced, no separators.

## Buttons

32px (34px in the top bar), radius 8, sentence case, icon + label for main actions. Primary = accent fill, dark ink. Secondary = #303843 fill. Quiet = no fill, hover #333d49. Icon buttons 32x32. One primary per area: top bar "Save lesson"; Notes panel "Publish note"; quiz header "Publish changes"; lab header "Publish version 1".

## Motion

- Rail 232px <-> 64px: grid-template-columns, 240ms cubic-bezier(.16,1,.3,1) (the app's sidebar curve; it uses 220ms).
- Right panel 340px <-> 0: grid-template-columns, 280ms same curve (the learner split uses 280ms). Panel content fades with opacity 160ms.
- Inner lists 260px <-> 60px strip <-> 0: same as the rail.
- Closed-panel pill: opacity + 4px translate, 200ms, only after the user closes the panel.
- No load animations, no hover lifts. prefers-reduced-motion turns every transition off.

## Layout wireframes

Edit lesson page (1440 wide)

```
+--------------------------------------------------------------------------------------------+
| [<- Curriculum]  Modules: sharing code [pencil]  (o Published)   [Preview as learner] [Save lesson] |  top bar 56px #161a20
+------------+-------------------------------------------------------------+-----------------+
| [toggle]   |  [N] Notes                                       [panel]    | (o Published)    |
| Lesson     |      2 ideas   1 quiz   1 lab   Saved 2 min ago             | [Publish note]   |
| [C] Content|  +--+   One file can use code that another file shares.     | [Save][Preview][...]
| [D] Descr. |  |H1|   Idea 1 of 2   35 words                              | [Block|Outline]  |
| [R] Resour.|  |B |   How does a file share a function?                    |  Code block      |
| Learn      |  |I |   +- math.js ------------- JavaScript  [copy] -+       |  Language  [JS v]|
| [N] Notes *|  |..|   | // math.js  (coloured)                      |       |  File name [..]  |
| [Q] Quiz   |  +--+   +--------------------------------------------+       |  Line numbers [o]|
| [P] Practi.|         [Q] Check yourself  Modules: check yourself  [Open]  |                  |
|            |                                                             |                  |
+------------+-------------------------------------------------------------+-----------------+
  rail 232/64           work area #1e242d (never closes)                    panel 340/0 #171b22
```

Panel closed: a pill floats top right of the note: (o Published) [Publish note] [open panel].

Quiz part

```
| rail | Quizzes in this lesson (260/60) | quiz header: title, (o Published) 2 questions 2 points, (o Unpublished changes) [Preview][Publish changes][panel] | settings 320/0 |
|      | [+ New quiz]                    | 1  What does require('./math') give you?  [Single choice] 1 pt   [v]     | Visibility     |
|      | > Modules: check yourself  o    |    (expanded: choices with the right one marked)                        | Free preview   |
|      |   Untitled quiz  o Draft        | 2  Node runs a file's code again ...      [True or false] 1 pt   [v]     | Where it's used|
|      |                                 | [ Add question: Single choice | Multiple choice | True or false | Short answer ] |
|      |                                 | > Quiz details (folded)                                                  |
```

Practice part

```
| rail | Labs (260/60/0)                 | lab header: title (o Draft)  Function  JavaScript  | [Try as student][Check tests][Publish version 1] |
|      | [+ New lab]                     | [Show in the lesson's lab list ........................ (switch)] |
|      | Find a file's extension  Easy o Live | tabs: Problem  Starter code  Answer  Tests  Hints  Editorial  Settings |
|      | Share an add function  Easy o Live  [notepad] Only in notes | tab body (editor) |
|      | Sum of two numbers  Easy o Draft     |                                    |
```

## Review against the brief and the frontend-design anti-patterns

- Cream/terracotta, acid green, broadsheet type: not used; palette is the app's ocean dark.
- SaaS card kit (cards in cards, shadows on all, gradient hero): removed. Surfaces separate by step + one hairline. The only shadow is on menus and the floating pill.
- Template chrome (breadcrumbs, eyebrows, ALL-CAPS labels, "->" buttons, "A · B · C" strings): none. The language label in the code card is sentence case ("JavaScript"), not caps as today.
- Revised after review: first draft gave each part a coloured left border on every card; cut it, colour lives only in the two tiles. First draft also put "New lab" in accent next to the green tile (the clash the owner disliked); now it is a secondary button so the one primary is "Publish version 1".
- Bold spend: the note itself (reading width 68ch, coloured code, generous rhythm) and the part header tile.

## Self-critique: one accessory removed per screen

- edit-notes: "Copy link to note" left the ⋯ menu; it holds only Delete notes.
- edit-quiz: the helper line "Learners see them in this order" under Questions.
- edit-practice: the "All changes saved" fact in the lab header (Save lesson covers it).
- edit-content (and all editor pages): the course name at the foot of the rail.
- curriculum-card: "Preview course" in the course header (not part of the card).
- learner-entry: the "Staff" tag in the menu (the caption says it).
- notes-actions-options: the "Panel closed" label (the pill says it).
- index: the "open at full width" hint.
