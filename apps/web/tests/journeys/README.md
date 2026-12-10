# Browser tests

Real Chrome, using the real web app against the real API, the way a learner
or an administrator does: signing in with the emailed code, opening lessons,
watching the video, paying, and checking what is saved.

| File                                       | What it covers                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `01-sign-in.spec.ts`                       | Sign-up and sign-in by code, wrong and replaced codes, signing out                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `02-watching-lessons.spec.ts`              | Who can watch which lesson: preview, locked, bought, given, taken away, drafts; opening one from the home page on a phone; the buffering spinner when the video stops arriving                                                                                                                                                                                                                                                                                                                      |
| `03-buying-a-course.spec.ts`               | Paying, cancelling the payment, free courses, invitation-only courses                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `04-learning-progress.spec.ts`             | Completed lessons, course progress, resuming on another device                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `05-staff-area.spec.ts`                    | The staff pages: closed to learners and visitors, open to the administrator; an instructor with only the lesson-video permission sees Platform → Media processing with just Transcoding profiles and Media workers, to look at                                                                                                                                                                                                                                                                      |
| `06-active-sessions.spec.ts`               | Active sessions locked state and identity verification before viewing or revoking devices                                                                                                                                                                                                                                                                                                                                                                                                           |
| `07-phased-video.spec.ts`                  | Replacing a lesson video while the remaining qualities process, including queued, failed and cancelled uploads; adding and moving lessons in the curriculum                                                                                                                                                                                                                                                                                                                                         |
| `08-support-queue.spec.ts`                 | A support report assigned from the queue, changed with keyboard status shortcuts, and worked through pinned and edited internal notes                                                                                                                                                                                                                                                                                                                                                               |
| `09-students-search.spec.ts`               | The Students search survives opening a student, Back to Students and a reload                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `10-comment-composer.spec.ts`              | The lesson comment box: Enter posts, Shift+Enter adds a line, and the Post options change what is posted and who sees it                                                                                                                                                                                                                                                                                                                                                                            |
| `11-comment-tap-gestures.spec.ts`          | Double-click likes a comment and triple-click opens its thread, while comment buttons keep their own meaning                                                                                                                                                                                                                                                                                                                                                                                        |
| `12-playback-speed.spec.ts`                | A speed changed from outside the player (a browser extension) is announced and not saved over the learner's own                                                                                                                                                                                                                                                                                                                                                                                     |
| `13-lesson-content-types.spec.ts`          | A lesson's video, audio, image and document content: switching types in the editor, reading formatting, and what the learner sees                                                                                                                                                                                                                                                                                                                                                                   |
| `14-comment-timestamps.spec.ts`            | A timestamp in a comment seeks the lesson video; one past the end stays plain text                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `15-assistant.spec.ts`                     | Claude in Chats: an admin starts a request, follows its status card, stops it and reads the answer (the test plays the agent); learners never see it; right-clicking messages keeps the composer usable                                                                                                                                                                                                                                                                                             |
| `16-chat-mentions.spec.ts`                 | Group mentions: multiword and reordered fuzzy member search, Unicode names and combining marks, caret-safe insertion, loading and no-match states, Enter, trailing spaces, Escape with a reply open; a sent message shows only picked members as mentions (a typed @name stays text)                                                                                                                                                                                                                |
| `17-quiz-attempt.spec.ts`                  | Answering a quiz by keyboard: number and letter keys, Enter, the written-answer meter, submit, the review order; submitting anyway with a written answer too short; no submitting anyway with one too long                                                                                                                                                                                                                                                                                          |
| `18-lesson-card-menu.spec.ts`              | The lesson card's Quiz button and More menu: they show without hovering; the quiz opens from its own button and coding practice from the menu; a plugin's own button is a row in it; a resource download goes on after it closes; a locked lesson has none; keyboard use; on a phone; in a narrow list Quiz moves into the menu                                                                                                                                                                     |
| `19-lesson-notes.spec.ts`                  | Lesson notes: the owner opens Notes on the Edit lesson page, pastes a Notion page, saves and publishes; a learner opens it from the lesson card's Notes button and reads it; a heading link opens at the heading; a locked lesson keeps its notes locked; Back to video; a saved draft stays hidden until published; the studio asks before leaving unsaved notes                                                                                                                                   |
| `20-personal-notes.spec.ts`                | Personal notes: a note pasted from Notion is written in the notes editor, posted, read with its pictures after a reload, in the lesson and the workspace; old Markdown notes keep the Markdown box; limits and refusals                                                                                                                                                                                                                                                                             |
| `21-chat-emoji-shortcodes.spec.ts`         | Chat shortcode autocomplete: minimum query length, fuzzy aliases, hyphenated search, Tab and arrow-then-Enter insertion, Enter sending, loading and retry states, character-limit feedback, listbox ARIA relationships, selection resets, tray scrolling on keyboard wrap, boundaries, skin tones, caret-safe trailing text, links and times, mentions, full picker, phone tap                                                                                                                      |
| `22-chat-emoticons.spec.ts`                | Traditional text emoticons: common and nose variants, heart and laughing forms, explicit selection, caret-safe insertion, listbox ARIA relationships, arrows, mouse and Escape, URL/word boundaries, incomplete expressions, shortcode coexistence                                                                                                                                                                                                                                                  |
| `23-chat-media-editor.spec.ts`             | The chat's send-media screen: drawing, undo and redo, crop and rotate (HD keeps the pixels), each photo's own edits and their order, text and emoji, covering (gone from the sent file), transparency, discarding and Escape, failed uploads and edits that can't be applied (the original never goes), drafts across chats, trimming and muting a video                                                                                                                                            |
| `24-chat-upright-video.spec.ts`            | An upright phone video sent in a chat, opened on a laptop: it plays aloud (even after muting a lesson), settings change its speed, full screen and back                                                                                                                                                                                                                                                                                                                                             |
| `24-notes-quiz-and-lab.spec.ts`            | Quiz and lab blocks in lesson notes, written in Notes on the Edit lesson page: staff add them from the notes editor's pickers and publish; a learner answers the quiz (a wrong answer says why) and solves the lab inside the note, then sees it solved on the full lab; a deleted quiz is left out for learners and shown to staff as a warning; publishing a graded quiz is refused; staff make a new quiz and a new lab from the pickers (New quiz, New lab), publish both and publish the notes |
| `25-chat-voice-messages.spec.ts`           | Voice messages: two taps on the microphone while it is handed over record one voice message that plays (the microphone is let go); the next voice message plays by itself when one ends, past one whose file cannot be played (it says so)                                                                                                                                                                                                                                                          |
| `25-notes-ideas.spec.ts`                   | One-idea notes: the owner writes ideas (question, answer, a quiz inside, a Go deeper fold) in Notes on the Edit lesson page and publishes; a learner reads "1 of 2" and "2 of 2", answers the quiz inside the first idea, and sees the fold's text only after opening it; an imported note's takeaway keeps its ➡️ arrow, and each mistake in the closed Mistakes fold shows ⚠️ and reads as "Mistake: …" once opened                                                                               |
| `26-chat-safe-sending.spec.ts`             | Sending kept safe on the device: a voice message sent offline waits, survives closing the tab and goes once when the app is back; a tab closed mid-upload sends it once, never shown as sent before; a lost answer is not a second message; a photo waits through a dead connection                                                                                                                                                                                                                 |
| `26-coding-lab-run-submit.spec.ts`         | Run and Submit on the full coding lab page: a learner runs the failing starter (Wrong Answer, 0 of 2 passed), writes a correct answer (Accepted, 2 of 2 passed), then submits and sees the lab solved                                                                                                                                                                                                                                                                                               |
| `27-lesson-edit-page.spec.ts`              | The Edit lesson page, opened from the curriculum in a new tab: staff write an idea in its Notes and make its quiz and a lab in the builder panel; notes linking an unpublished quiz are refused in words, then publish; a learner answers the quiz in the note and sees the lab there, but not in the lesson's or the course's lab list; a quiz question changed from the note is not undone by the copy left open in the Quiz part                                                                 |
| `28-edit-lesson-ways-in.spec.ts`           | Ways into the Edit lesson page from the lesson page: staff press Edit lesson, first in a lesson card's More menu, and land on Content in the same tab; Edit notes over the note viewer lands on Notes, ready to type                                                                                                                                                                                                                                                                                |
| `28-lesson-thumbnail.spec.ts`              | A lesson's own picture: staff add it on the lesson card, a learner's player shows it instead of the video's frame, staff remove it. On the Edit lesson page a file that is not a picture is refused with a message and the thumbnail stays                                                                                                                                                                                                                                                          |
| `29-curriculum-card.spec.ts`               | The curriculum's lesson card has no tabs (Quiz, Practice and Notes are on the Edit lesson page): staff write the description and add a resource on the card, then Save; a learner who has the course sees the description and finds the file in the lesson's More menu; Cancel after changing the description and uploading a file puts the old description back and keeps the file                                                                                                                 |
| `29-quiz-settings-shuffle-default.spec.ts` | "Quiz settings" on the Edit lesson page: a new quiz starts with both shuffles on, and a quiz already attached keeps the shuffle values it was saved with (both off)                                                                                                                                                                                                                                                                                                                                 |
| `29-live-class.spec.ts`                    | Joining a live class in our own room: Join on the workshop page opens the class in a window of its own with no app menus, waiting for the host, and lets the learner in without a refresh once the host starts; on a phone it opens in the same tab (the room is a stand-in LiveKit, so it stops at the lobby)                                                                                                                                                                                      |
| `30-question-explanation-undo.spec.ts`     | A quiz question's explanation on the Edit lesson page: staff remove it and bring it back with Undo; removed and saved, the question has no explanation and offers Add explanation                                                                                                                                                                                                                                                                                                                   |
| `31-edit-quiz-panel.spec.ts`               | The "Edit quiz" panel over a note on the Edit lesson page: "Close panel" leaves a side tab, the note behind is usable, and the tab opens the same quiz with the question still open; its grip widens it from the keyboard, the width is remembered, and after a reload in a narrower window it still never covers "Lesson parts"; leaving Notes with the panel closed ends it, so a change to the same question made in the Quiz part is there on returning and after a reload                      |
| `32-public-profile.spec.ts`                | A visitor opens a member's public profile and finds the public learning showcase: today's goal, the current run, the week's stars, the best-of figures and a contribution graph whose hovered day explains itself (today is not over yet)                                                                                                                                                                                                                                                           |
| `33-video-processing.spec.ts`              | Platform → Media processing: the administrator picks the Slides / PPT video site profile and Opus for audio and finds them saved; duplicates Camera as an Advanced profile, changes a quality and sees it listed; with no media worker the Media workers page shows the start command (the encoding itself is covered by the worker tests); a learner plays an audio lesson from the media worker's HLS output                                                                                      |

## Running them

Docker's Postgres must be running, and Google Chrome installed (it is on
GitHub's runners):

```bash
docker compose up -d postgres
pnpm test:browser
```

Playwright starts everything itself and stops it afterwards:

- the test server (`apps/api/test/journeys/server.ts`): the API on port
  4100 with its own database, `veolms_e2e_test`, rebuilt from the migrations
  on every start; a stand-in CDN on 4190; test helpers on 4191;
- the web app in dev mode on port 43917, calling that API.

Your own `pnpm dev`, its database and your `.env` are not touched. A run
takes about 7 minutes on a laptop; most of it is the dev server building
pages and the videos actually playing.

Useful variations:

```bash
pnpm test:browser 02-watching-lessons            # one file
pnpm test:browser -g "buys a paid course"        # tests whose name matches
pnpm --filter @veolms/web test:browser:watch        # watch it happen in Chrome
pnpm test:browser --trace on                     # record every step, then:
pnpm --filter @veolms/web test:browser:report       # open the recording
```

A failed test keeps a screenshot in `apps/web/test-results/`.

## What is real and what is replaced

Real: the web app, the API, the database, sessions and cookies, the sign-in
codes (random, checked by the API), the access rules, the order and its
payment check, the video player and its playback token, progress saving.

Replaced, because it lives outside VeoLMS:

- **Email**: the test server catches it, and the test reads the code from
  it (`academy.emailedCode`), as the learner would from their inbox.
- **Razorpay**: its checkout script is replaced by a small payment window
  with "Pay" and "Cancel" (`support/fake-razorpay-checkout.js`). "Pay"
  makes the payment on a fake gateway that signs it with the gateway's
  secret, so the API's signature check is the real one.
- **The CDN**: a local server serves the same 12-second video for every
  lesson (`apps/api/test/journeys/video/`, the same shape as real lessons:
  HLS, `init.mp4`, `.m4s` segments). Like the real CDN it refuses a segment
  without the playback token.
- **Course setup**: courses are written straight to the database, as the
  course editor leaves them, with their videos already transcoded
  (`academy.createCourse`). Learners who are "already signed up" are made
  through the API (`academy.signedInLearner`); signing up itself is tested
  through the screens in `01-sign-in.spec.ts`.

Each test gets its own visitor address (the API limits sign-in codes to 5 a
minute per address) and its own learners and courses, so tests never depend
on each other.

## Writing a test

- Name it as a sentence about what the person sees or can do.
- Find things the way a person does: by role and name
  (`getByRole("button", { name: "Pay Now" })`), label or visible text. Never
  by CSS class.
- Test journeys, not looks: no screenshots, layout, colours or preferences.
- Use the helpers in `support/test.ts`: `academy` to set the stage,
  `openLesson`, `expectVideoToPlay`, `expectNoVideo`, `lessonInList`,
  `waitForProgressSave`.
- When you fix a bug, add the test that would have caught it, watch it fail
  without the fix, then pass with it.

## Known gaps

`04-learning-progress.spec.ts` has one test marked `test.fixme`: progress
saved when the learner leaves a lesson by reloading or typing an address
never reaches the API (see the comment above it). Remove `.fixme` once that
is fixed.
