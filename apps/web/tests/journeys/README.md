# Browser tests

Real Chrome, using the real web app against the real API, the way a learner
or an administrator does: signing in with the emailed code, opening lessons,
watching the video, paying, and checking what is saved.

| File                            | What it covers                                                                                                                                                                                                                                                                                                                     |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `01-sign-in.spec.ts`            | Sign-up and sign-in by code, wrong and replaced codes, signing out                                                                                                                                                                                                                                                                 |
| `02-watching-lessons.spec.ts`   | Who can watch which lesson: preview, locked, bought, given, taken away, drafts; opening one from the home page on a phone; the buffering spinner when the video stops arriving                                                                                                                                                     |
| `03-buying-a-course.spec.ts`    | Paying, cancelling the payment, free courses, invitation-only courses                                                                                                                                                                                                                                                              |
| `04-learning-progress.spec.ts`  | Completed lessons, course progress, resuming on another device                                                                                                                                                                                                                                                                     |
| `05-staff-area.spec.ts`         | The staff pages: closed to learners and visitors, open to the administrator                                                                                                                                                                                                                                                        |
| `06-active-sessions.spec.ts`    | Active sessions locked state and identity verification before viewing or revoking devices                                                                                                                                                                                                                                          |
| `11-playback-speed.spec.ts`     | A speed changed from outside the player (a browser extension) is announced and not saved over the learner's own                                                                                                                                                                                                                    |
| `13-comment-timestamps.spec.ts` | A timestamp in a comment seeks the lesson video; one past the end stays plain text                                                                                                                                                                                                                                                 |
| `14-assistant.spec.ts`          | Claude in Chats: an admin starts a request, follows its status card, stops it and reads the answer (the test plays the agent); learners never see it; right-clicking messages keeps the composer usable                                                                                                                            |
| `15-chat-mentions.spec.ts`      | Group mentions: multiword and reordered fuzzy member search, Unicode names and combining marks, caret-safe insertion, loading and no-match states, Enter, trailing spaces, Escape with a reply open                                                                                                                                |
| `16-quiz-attempt.spec.ts`       | Answering a quiz by keyboard: number and letter keys, Enter, the written-answer meter, submit, the review order; submitting anyway with a written answer too short; no submitting anyway with one too long                                                                                                                         |
| `17-lesson-card-menu.spec.ts`   | The lesson card's More menu: quiz and coding practice open from it, a resource download goes on after it closes, a locked lesson has none, keyboard use, and on a phone                                                                                                                                                            |
| `18-lesson-notes.spec.ts`       | Lesson notes: the owner pastes a Notion page into the lesson studio, saves and publishes; a learner opens it from the More menu and reads it; a heading link opens at the heading; a locked lesson keeps its notes locked; Back to video; a saved draft stays hidden until published; the studio asks before leaving unsaved notes |
| `19-personal-notes.spec.ts`     | Personal notes: a note pasted from Notion is written in the notes editor, posted, read with its pictures after a reload, in the lesson and the workspace; old Markdown notes keep the Markdown box; limits and refusals                                                                                                            |
| `20-payglocal.spec.ts`          | PayGlocal: an administrator connects it with its key files and gives it the payments from outside India; a buyer abroad pays on its page, cancels and tries again, or comes back with Back; a buyer in India keeps Razorpay's window; a result page opened by someone else; wrong keys; disconnecting                              |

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
  on every start; a stand-in CDN on 4190; test helpers on 4191; a stand-in
  for PayGlocal on 4192;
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
- **PayGlocal**: its payment page is replaced by one with "Pay" and
  "Cancel" (`support/fake-payglocal-page.html`), and its API by the flow
  tests' stand-in on port 4192, which refuses any request not sealed and
  signed right. Where a buyer is comes from the header Cloudflare sets.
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
