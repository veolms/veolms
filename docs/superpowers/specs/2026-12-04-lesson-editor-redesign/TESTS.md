# Tests the redesign would change (needs the owner's yes)

No test has been changed. Nothing changes until the owner says yes.

## Changes the redesign forces

| Test                                                                                        | What it does today                                                                     | What would change                                                                                                                          |
| ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Browser test 19, lesson notes (`19-lesson-notes.spec.ts`, its "open Notes" step)            | Opens the course's Curriculum page, opens the lesson and clicks the card's "Notes" tab | The tab is gone. The step opens the Edit lesson page on Notes instead. What the test checks about notes stays the same.                    |
| Browser test 24, quiz and lab in notes (`24-notes-quiz-and-lab.spec.ts`, "open Notes" step) | Same: the card's "Notes" tab                                                           | Same change: open the Edit lesson page on Notes.                                                                                           |
| Browser test 25, idea notes (`25-notes-ideas.spec.ts`, "open Notes" step)                   | Same: the card's "Notes" tab                                                           | Same change: open the Edit lesson page on Notes.                                                                                           |
| Browser test 27, Edit lesson page (`27-lesson-edit-page.spec.ts`)                           | Presses the note's Save and Publish in the bar above the note                          | These buttons move into the right panel ("Publish note", "Save"). The test presses them there. It still opens the page with "Edit lesson". |

## Additions the owner already approved ("Yes, add both")

- Browser test 27: press "Publish changes" in the quiz panel, and check that the learner sees the edited question.
- Browser test 24: make a quiz and a lab from inside the note editor ("New quiz", "New lab").

These are written against the new layout once it is approved.

## Should keep passing unchanged (re-run after building)

Browser tests 04, 07 and 13 use the curriculum card's Save and content type controls. These keep their names. Browser test 05 already fails today for an unrelated reason ("moves between course editing steps"), as it does on the base branch.

## Not affected

API flow tests: the redesign changes screens only, not the server.

## New browser tests the redesign would add (journeys only, no looks)

- Staff open "Edit lesson" from a lesson card's ⋮ menu on the course page, and the Edit lesson page opens.
- Staff press "Edit notes" in the note viewer, and the Edit lesson page opens on Notes, ready to type.
- Staff edit a lesson's description and add a resource on the Curriculum page with no tabs, then save; a learner sees both.
