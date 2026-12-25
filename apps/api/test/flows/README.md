| `01-sign-in.flow.test.ts` | Emailed codes, wrong/used/expired codes, sign-out, the device limit |
| `02-course-access.flow.test.ts` | Which lessons play for whom: previews, free, paid, grants, archived |
| `03-buying-a-course.flow.test.ts` | Checkout, payment confirmation, webhooks, forged or repeated payments |
| `04-learning-progress.flow.test.ts` | Completion, course progress, resume on another device, late positions |
| `05-staff-only.flow.test.ts` | The admin area refuses learners and visitors (include options too: a learner cannot read or change them); uploading and publishing |
| `06-coupons-and-refunds.flow.test.ts` | What coupons take off, refused coupons, refunds and what they revoke |
| `07-international-prices.flow.test.ts` | Dollar prices for buyers outside India, coupons on them, revenue in ₹ |
| `08-course-order.flow.test.ts` | The admin's course order, on every list; who may set it |
| `09-coupon-course-rates.flow.test.ts` | One coupon with a different discount per course; rates it refuses |
| `10-chat.flow.test.ts` | Chat: groups, retries, catch-up, mutes, helpers, private chats, live |
| `11-coding-practice.flow.test.ts` | Lecture practice: questions, JS/TS/Node kinds, access, submits |
| `15-lesson-pdf-reading.flow.test.ts` | Who is given a reading lesson's PDF; only the lesson page's own request |
| `16-web-push.flow.test.ts` | Browser push for chat: subscribe, encrypted delivery, mutes, retry, 410 |
| `18-push-actions.flow.test.ts` | Reply / Mark as read from a phone notification: tokens, retries, stale |
| `19-chat-push-pictures.flow.test.ts` | Pictures in phone chat pushes: sender, reactor, course; none in private |
| `20-assistant.flow.test.ts` | Chat assistant: who may use it, inbox and acks, cards, Stop, agent token |
| `21-quiz-draft-publish.flow.test.ts` | Quiz draft/publish: attach as draft, publish, hide, the course switch |
| `22-storage-space.flow.test.ts` | Learners' storage: limit, uploads at once, freeing, requests, blocks; the Notices sender is not a learner |
| `24-coding-lab-ai.flow.test.ts` | AI-written coding drafts (fake AI), AI settings, practice streak + stats |
| `27-certificates.flow.test.ts` | Certificates: unlock kept, claim once, PDF, public check, revoke, names |
| `28-certificate-designs.flow.test.ts` | Certificate designs: upload checks, layout, one finalised, preview |
| `29-certificate-automation.flow.test.ts` | Certificates: 95% default, issued and emailed automatically, by hand, signature |
| `34-quiz-categories-and-answer-limits.flow.test.ts` | Quiz question stars, categories and written-answer limits: counted in characters, too short/long, a maximum of 0 refused, submit anyway, deadline, old versions, republish |
| `35-late-payments.flow.test.ts` | Late payments: an order paid long after it expired, or whose coupon reached its limit or was turned off, is refunded and grants nothing; within the grace it is delivered |
| `36-international-voluntary-amount.flow.test.ts` | A voluntary amount from abroad stays in the dollar price, the extra added at the course's rate; in rupees in India as before |
| `37-access-ended.flow.test.ts` | A refunded learner: no chat push or @mention, no discussion reply/mention, no certificate claim; issued one revoked |
| `38-international-mixed-order.flow.test.ts` | Abroad, a dollar-priced course with rupee-only items is charged in dollars throughout (automatic dollar price); Tor pays dollars; India and single items as before |
| `39-lesson-notes.flow.test.ts` | Lesson notes: draft hidden until publish, hostile notes, lock, pictures, 409 |
| `40-personal-notes.flow.test.ts` | Personal notes as documents: digest, size and hostile checks, format kept, visibility, mentions, pictures, import-image |
| `41-repeat-refunds.flow.test.ts` | One automatic refund per learner and course: a later request (the course again, in a bundle, or the whole after a part) waits for staff, who see and answer it |
| `42-chat-after-access.flow.test.ts` | Chat after access is lost: starred messages, helpers (reports, who reported), no outsider in a group by being muted |
| `43-mention-and-suspension-emails.flow.test.ts` | Mention and suspension emails: once for each post and person, public posts only, an hour's allowance, once a day for a suspension; note tags and upload fields capped |
| `44-request-limits.flow.test.ts` | Requests refused early: the agent's token before its body, HEAD counted as GET, spaces as a search, limits on reports, moderation, uploads, progress |
| `45-plausible-completion.flow.test.ts` | Certificates and refunds look at what the server saw: forged completion waits, honest, offline and earlier learners do not; blank code is no pass |
| `46-instructor-boundaries.flow.test.ts` | Instructors cannot change the academy's certificate settings, images or designs, nor list every learner's storage; their own courses stay theirs |
| `47-account-and-money-guards.flow.test.ts` | Changed or added sign-in details told and signed out, sign-in limits without the database, navigation before the second step, invitations, own transfers, draft bundles |
| `48-media-guards.flow.test.ts` | Transcode callbacks: own output only, no other video, no old events; protected uploads that are not what they were declared as; signed links' types; files too large for one request (any type) go in parts, an audio upload in parts makes no video job |
| `49-money-guards.flow.test.ts` | Upgrade credit (no tip credit, a refunded part buys no upgrade by any path); refunds per paid course, held while at the gateway, reviewed again after a failed one; certificates and renewals after a refund; own requests |
| `50-nuclei-access-fixes.flow.test.ts` | Second-step tries counted before checking, team joiners owe the second step, removed instructors keep nothing, email change unlinks Google, notes overview, null characters |
| `51-chat-voice-forward.flow.test.ts` | Forwarded chat files: a forward of a forward still plays after the first sender deletes the file and message and the clean-up runs; a stored file goes once nothing shows it; a deleted file is never copied on; one upload is never in two messages |
| `51-quiz-written-ai-grading.flow.test.ts` | Written quiz answers scored by AI: gibberish scores 0, partial credit, unsure re-check, being checked and the worker, AI off keeps the old rule, Economy fallback, a re-score below the pass mark drops the pass, the AI never sees who wrote it |
| `52-notes-quiz-and-lab.flow.test.ts` | A quiz in a lesson's notes: read without the answer key, one question checked with its reason, 403/404/409 refusals, option reasons in the authoring view and graded results |
| `53-notes-ideas.flow.test.ts` | A timeline picture in a lesson's notes: a missing picture refused, the published note read as written, the shown picture's link given, another picture 404 |
| `54-lesson-edit-page.flow.test.ts` | Edit lesson page: a save from an older copy refused, a media attach or reorder not; note-only labs out of learners' lists and counts, still solved, never required, not note-only again once submitted; the quiz list marks "In a note" only from a live lesson's published note |
| `56-ta-accounts.flow.test.ts` | TA accounts: no email, codes only in the learner's read-only notices chat, locked profile, published courses but no drafts, no admin pages, answers discussions, activity, suspend, relink, remove |
| `16-workshop-changes.flow.test.ts` | A published workshop moved or cancelled: who is told, once, also when a colleague changes its course or price at the same time |
| `39-live-classes.flow.test.ts` | Live classes in our own room: call seats and watchers, the host's controls, the class stream and replay, ending; a cancelled meeting's room closes, also when the live server was away or someone was just joining |
| `57-meetings.flow.test.ts` | Meetings: staff start one in a step, invitees are in, invite-only vs link for everyone, people search, kept out of public lists, own admin tab, calendar consent, call size (25 default, max 300), calendar invite / email / in-app choice; moving and cancelling: who is told, stale reminders dropped, only sent calendar entries moved, nobody invited in the moment it is cancelled |
| `58-learning-streak.flow.test.ts` | A learning day counts at the admin's share of the day's goal; yesterday's run shows until a missed day; a mid-day goal change keeps the day's goal; legacy days keep the old rule |
| `59-learning-streak-threshold.flow.test.ts` | An admin's threshold change applies from the learner's next local day, never to a day in progress; 1-100, staff only |
| `60-public-learning-graph.flow.test.ts` | A member's public showcase: a year of days and the all-time streaks for anyone, before and after community sharing; an unknown name is not found |
| `61-discussions-oldest-sort.flow.test.ts` | Staff Discussions "Oldest" sort on Comments, Q&A and Notes: oldest first, cursor paging, mismatched cursor refused, default still newest |
| `62-seed-fresh-database.flow.test.ts` | The local demo seed takes a freshly migrated database (only the rows migrations make) for a fresh one; it refuses one with real users or another academy, and runs again on its own |
| `63-discussions-numbered-pages.flow.test.ts` | Discussions numbered pages: `page` sends the total and no cursor, pages hold every post once in order, past-the-end page, search count, cursor paging unchanged, Bookmarks oldest first |
| `63-undo-deletes.flow.test.ts` | Undo deletes: notes, highlight lines, sections, lessons, resources, quizzes, questions and labs come back as they were, once, or are refused (parent deleted, changed or published since, not staff); what uses a quiz, lab, section, lesson or question, for course staff only |
| `64-discussions-several-courses.flow.test.ts` | Discussions course filter with several courses: only their discussions and their count, the filter still lists every course, one id same as `courseId`, unknown or bad ids refused |
| `65-discussions-qna-team-answered.flow.test.ts` | Discussions Q&A filter: Answered = a team member replied (or solved), Unanswered = the rest, including questions only learners replied to; together every question |
| `66-chat-first-message.flow.test.ts` | Opening a private chat with its first message in one request: made once, a double click sends once, an existing chat reused (and accepted), a block refuses it and leaves no chat |
| `66-editor-sign-in.flow.test.ts` | VS Code extension sign-in: handoff code, token, one-time embed link (only in a frame); signed out with every other device; no account settings |
| `66-user-settings.flow.test.ts` | settings.json: one file per account, create/read/replace, owner-only isolation, session/account-header validation, second-create and revision conflicts, removing a mode, invalid/oversized documents, the public versioned JSON Schemas |
| `67-chat-tasks.flow.test.ts` | Chat tasks: a message made a task, listed, done, re-opened, removed; the open count; learners in the group or strangers refused; a deleted message drops out; the 10:00 reminder once a day to the right people |
| `67-editor-outline.flow.test.ts` | VS Code extension tree: courses and a course outline by cookie or token; lock as the player has it, done as progress has it, notes and quiz marks; not enrolled 403; `learning.changed` to that learner's streams only |
| `68-chat-team-room-create.flow.test.ts` | Creating a team group: a chat manager makes one with picked people and it lists for them and the members; a learner gets 403 |
| `68-editor-labs.flow.test.ts` | VS Code extension labs: outline lists a lesson's published labs and whether passed (none on a locked lesson); lab files by token are starter and draft only, never tests or hidden files; token gets the same lock answers as the cookie; the token also saves lab drafts and reads lesson notes (anonymous previews still read); a learner's first lab pass tells their streams, a second does not |
| `69-chat-task-tracking.flow.test.ts` | Chat task tracking: a task's title, assignee, status and due day; history lines and a push to the assignee; Mine and the all-tasks list across chats (paged, with the per-person summary); a non-member assignee refused; an assignee who leaves is unassigned; the 10:00 reminder to assignees and the chat note for unassigned tasks |
| `69-quiz-delete-after-attempts.flow.test.ts` | Deleting a quiz learners have taken: attempts and answers stay stored, the quiz disappears for everyone, a finished lesson stays finished, a learner halfway through is told it was removed (410) |
| `70-chat-team-room-people.flow.test.ts` | Adding and removing people in a team group: the owner adds a person who then sees it, the owner removes one, a plain member is refused (403) for both |
| `71-support-edit-delete-messages.flow.test.ts` | Support replies and notes edited or deleted by their author: who may, the learner's placeholder, no email |
| `72-chat-team-room-rename.flow.test.ts` | Renaming a team group: the owner renames it and the list shows the new name for everyone, a plain member is refused (403) |
| `73-quiz-lesson-completed-by-server.flow.test.ts` | A quiz lesson finished by the server: a pass that arrives late (slow AI grading) still finishes the lesson, and only a pass on the quiz the lesson holds now counts |
| `74-quiz-published-question-count.flow.test.ts` | Staff see how many questions the published quiz has, even when its unpublished draft is emptied |
| `75-quiz-lesson-hidden-when-empty.flow.test.ts` | A lesson that was only a quiz: with the quiz deleted or taken off it shows no quiz and is hidden from learners, staff still see it, finished-lesson credit and course percentages stay right |
| `76-quiz-keeps-unfinished-attempts.flow.test.ts` | A learner's unfinished quiz attempt survives staff moving the quiz to a newer version and is graded on the questions they were given |
| `77-quiz-removed-drops-queued-notices.flow.test.ts` | A pass or fail notice still waiting to be sent is dropped when the quiz is removed |
| `78-quiz-publish-and-hide-take-turns.flow.test.ts` | Publishing and hiding a quiz take turns per quiz: a publish cannot freeze removed questions or show a quiz a colleague just hid |
| `79-first-admin-setup.flow.test.ts` | First-administrator setup on a new install (migrations only): wrong key refused, first admin created, setup then locks |
| `80-coding-parity-report.flow.test.ts` | The report that runs every published lab's starter and solution through the checker: each lab is ok, or says whether the starter passes or the solution fails; a lab never published is left out |
| `81-coding-server-check.flow.test.ts` | Lab code checked again by ProCodrr's server: a pass counts only after the check agrees, a pass the server fails is stored as failed and marked disagreed, a fail is stored without a run, a sealed attempt from VS Code is opened, checked and answered once (a changed byte, a stranger's key, another lab or another learner's attempt is refused), a slow or failed check stays Checking and counts nowhere until the sweep finishes it, editor attempts are all kept, code with a hidden NUL character is refused with a 400 (never a 500 the extension retries) and a NUL in a result message is dropped, a worker that only trusts the learner never settles a pending check, `rerun` is true only when the server ran the checker (answer, verdict read, history), checks given up as errors and every page of missed verdicts are resent, and a failed resend is retried |
| `82-forensic-watermark.flow.test.ts` | Forensic watermark switch on a course: off by default, on only with Veo Media connected, refused once a lesson (even unpublished, or a kept kind) has a video |
| `82-notification-quiet-hours.flow.test.ts` | Notification quiet hours: a daily window holds queued email and app push at claim time; one digest per channel (email and push) built at the window's end and never duplicated; timed and skip-today overrides release the rest of the window; disabling keeps and re-enables the schedule; chat waits too, then rings once per chat for its newest unread message; security notices are never held; skipping after midnight skips only that night |
| `83-quiz-from-vscode.flow.test.ts` | Lesson quizzes from VS Code with the extension's token: start, save answers, submit and read the result like the website, the history can list one quiz's attempts, pick up an attempt begun on the website, staff quiz routes stay closed to the token, a locked lesson is still refused, no sign-in is refused |
| `83-quiz-try-again-keeps-answers.flow.test.ts` | Trying a quiz again: a new try starts with the last try's answers, wrong ones listed (nothing when feedback is off), questions matched across quiz versions by text, an unchanged written answer keeps its AI score, try 1 untouched, no try past the limit (409) |
| `83-veo-media-direct.flow.test.ts` | Lesson videos kept by Veo Media directly: uploaded there in parts, a forged webhook refused, the signed ready event makes the lesson play from its delivery server with a token signed here (and renewed), late events never move it back, the lock as for any lesson, a deleted course's videos deleted there (retried when it is down), encoding percentage capped at 99, and unchanged uploads and playback when it is not set up |
| `84-lab-answer-from-vscode.flow.test.ts` | Lab answers from VS Code with the extension's token: refused while locked, given after the set failed attempts and marked seen like the website, a locked lesson still refused, no sign-in refused |
| `85-lesson-question-from-vscode.flow.test.ts` | A lesson question from VS Code with the extension's token: it lands on the lesson like the website's, only a question can be posted with the token, Q&A turned off, a suspended learner and an unjoined paid course are refused the same, the token reaches no other discussion route, no sign-in refused |
| `86-goal-and-streak-from-vscode.flow.test.ts` | The extension's token reads the learner's goal and streak summary (same as the session, a confirmed lab pass counts in today's completions); it cannot change the goal; no sign-in refused |
| `86-marketing.flow.test.ts` | Email marketing: who may use it, audiences and counts, sending, open and click tracking, unsubscribe, resend to non-openers, scheduling, the nudge-to-start automation |
| `86-whatsapp-marketing.flow.test.ts` | WhatsApp offers against a Graph server of our own: template approved by webhook, only those who agreed get it, delivery reports, the daily limit kept for sign-in codes, never sent twice, sending switched off, the locked code template |
| `86-whole-lists.flow.test.ts` | Lists longer than one page: the student numbers count every match (also for an instructor's own learners), and the coupon search, status, type and sort cover every coupon, with steady paging |
| `87-checkout-reminders.flow.test.ts` | Checkout reminders: one queued row per unpaid order and step, quiet hours, the two-step editor and its database change |
| `87-course-access-end-dates.flow.test.ts` | When a learner's access to each course ends, as the course cards say it: a date to come, no end, or the day it ended; only their own courses, and never one taken back early |
| `87-whatsapp-chats.flow.test.ts` | WhatsApp chats answered by the team against a Graph server of our own: who may see them, a burst listed once with one notification that reading clears for everyone, replies sent once, the 24-hour window and templates, new numbers, message order, sign-in codes never shown |
| `88-checkout-reminder-sends.flow.test.ts` | Checkout reminders are checked again before each send: paid, owned, paused or unsubscribed stops them; the link opens the course ready to buy |
| `89-checkout-reminder-report.flow.test.ts` | The report of a checkout reminder step: recovered orders and why steps were skipped |
| `90-checkout-reminder-coupons.flow.test.ts` | The one-time discount of the second checkout reminder: one code per order, one course, used once, kept out of the coupon list |
| `91-coupon-whole-list.flow.test.ts` | A coupon list longer than one page: search (typos forgiven), status, type and sort cover every coupon; an instructor sees only their own |
| `91-course-cover-art.flow.test.ts` | A course's cover art, the picture a phone shows while a lesson plays in the background: staff set, replace and remove it; learners and visitors get its 1280 address, a new one for each picture, also when someone other than the course's creator added it; other saves keep it; one too small, not square, a GIF, not public, still uploading or missing is refused; a learner cannot change it; deleting the course for good deletes it, unless another course, a bundle, a workshop or the payer's own payment proof uses it, deleted ones aside |
| `92-coupon-filters.flow.test.ts` | The Coupons page's filters: several statuses or types at once, exclude, reversed sorts over every page, the ending-soon count; a checkout reminder's one-person coupon is in no list, search, filter or total; saving or switching a coupon keeps its old words and bundle discounts; a search over 200 letters and a made-up place in the list are refused; coupons saved in the same thousandth of a second are each listed once |
| `93-refunds-counted-once.flow.test.ts` | Refunds: taken off once on staff Home and in Analytics, full ones counted as refunded money, the amount named on the order |

# Flow tests

End-to-end checks of what learners do, through the real API: sign in, join or
buy a course, watch its lessons, save progress, and what only staff may do.
Each test signs people up, makes courses and calls the API exactly as the web
app does; nothing is mocked inside the API.

| File | What it covers |
| ---- | -------------- |

## Running them

They need the local Postgres (the one in `compose.yaml`) to be running:

```bash
docker compose up -d postgres
pnpm test:flows
```

Each run drops and rebuilds its own database, `veolms_flow_test`, so it
starts from the same state every time and never touches your development
database. To use another server, set `FLOW_TEST_DATABASE_URL` (its database
name must contain "test").

One file, or one test by name:

```bash
node apps/api/test/flows/setup/prepare-database.ts
node --test apps/api/test/flows/02-course-access.flow.test.ts
node --test --test-name-pattern="archived" apps/api/test/flows/02-course-access.flow.test.ts
```

## What is replaced

Only what lies outside the API:

- **Email**: captured, so a test reads the sign-in code the learner would get.
- **Payment gateway**: a fake Razorpay (`setup/fake-payment-gateway.ts`). Its
  signatures are real HMACs, so forged ones are refused as Razorpay's would be.
  Its refunds settle at once, and it refuses more than is left of a payment.
- **Video storage**: lessons are written with videos already transcoded
  (`setup/flow-courses.ts`). The API builds the video's CDN link and token
  without fetching anything, and storage points at an address that answers
  nothing, so a test that reached it would fail.
- **Uploads**: an in-memory store (`setup/fake-object-storage.ts`). The API
  signs upload links as usual; `flow.storage.upload(uploadUrl)` stands for
  the browser sending the file, and the API's check that the file arrived
  answers from it.
- **The learning clock**: the API reads the current instant through a clock
  (`setup/test-clock.ts`). A file that moves learning days creates its own
  with `createTestClock(...)`, passes it to `startFlowApp({ clock })`, and
  moves it with `clock.set(localInstant("2026-12-13"))` to stand on another
  learning day. That touches neither the machine's clock, the database's
  `now()`, nor `Date` anywhere else. Other files get the system clock. Sign-in
  codes, sessions and rate limits keep the real time they run in.

The same setup (this folder's `setup/`) also runs the API for the browser
tests in `apps/web/tests/journeys/`, on a database of their own
(`veolms_e2e_test`); `setup/flow-database.ts` rebuilds either one.

## Adding a test

When you fix a bug, add the test that would have caught it to the file for
its feature: write it first, watch it fail, then fix the bug. Name it as a
sentence about what a learner sees, like the others.
