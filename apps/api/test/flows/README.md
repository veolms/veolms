# Flow tests

End-to-end checks of what learners do, through the real API: sign in, join or
buy a course, watch its lessons, save progress, and what only staff may do.
Each test signs people up, makes courses and calls the API exactly as the web
app does; nothing is mocked inside the API.

| File                                                | What it covers                                                                                                                                                                                                                                       |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `01-sign-in.flow.test.ts`                           | Emailed codes, wrong/used/expired codes, sign-out, the device limit                                                                                                                                                                                  |
| `02-course-access.flow.test.ts`                     | Which lessons play for whom: previews, free, paid, grants, archived                                                                                                                                                                                  |
| `03-buying-a-course.flow.test.ts`                   | Checkout, payment confirmation, webhooks, forged or repeated payments                                                                                                                                                                                |
| `04-learning-progress.flow.test.ts`                 | Completion, course progress, resume on another device, late positions                                                                                                                                                                                |
| `05-staff-only.flow.test.ts`                        | The admin area refuses learners and visitors; uploading and publishing                                                                                                                                                                               |
| `06-coupons-and-refunds.flow.test.ts`               | What coupons take off, refused coupons, refunds and what they revoke                                                                                                                                                                                 |
| `07-international-prices.flow.test.ts`              | Dollar prices for buyers outside India, coupons on them, revenue in ₹                                                                                                                                                                                |
| `08-course-order.flow.test.ts`                      | The admin's course order, on every list; who may set it                                                                                                                                                                                              |
| `09-coupon-course-rates.flow.test.ts`               | One coupon with a different discount per course; rates it refuses                                                                                                                                                                                    |
| `10-chat.flow.test.ts`                              | Chat: groups, retries, catch-up, mutes, helpers, private chats, live                                                                                                                                                                                 |
| `11-coding-practice.flow.test.ts`                   | Lecture practice: questions, JS/TS/Node kinds, access, submits                                                                                                                                                                                       |
| `15-lesson-pdf-reading.flow.test.ts`                | Who is given a reading lesson's PDF; only the lesson page's own request                                                                                                                                                                              |
| `16-web-push.flow.test.ts`                          | Browser push for chat: subscribe, encrypted delivery, mutes, retry, 410                                                                                                                                                                              |
| `18-push-actions.flow.test.ts`                      | Reply / Mark as read from a phone notification: tokens, retries, stale                                                                                                                                                                               |
| `19-chat-push-pictures.flow.test.ts`                | Pictures in phone chat pushes: sender, reactor, course; none in private                                                                                                                                                                              |
| `20-assistant.flow.test.ts`                         | Chat assistant: who may use it, inbox and acks, cards, Stop, agent token                                                                                                                                                                             |
| `21-quiz-draft-publish.flow.test.ts`                | Quiz draft/publish: attach as draft, publish, hide, the course switch                                                                                                                                                                                |
| `22-storage-space.flow.test.ts`                     | Learners' storage: limit, uploads at once, freeing, requests, blocks                                                                                                                                                                                 |
| `24-coding-lab-ai.flow.test.ts`                     | AI-written coding drafts (fake AI), AI settings, practice streak + stats                                                                                                                                                                             |
| `27-certificates.flow.test.ts`                      | Certificates: unlock kept, claim once, PDF, public check, revoke, names                                                                                                                                                                              |
| `28-certificate-designs.flow.test.ts`               | Certificate designs: upload checks, layout, one finalised, preview                                                                                                                                                                                   |
| `29-certificate-automation.flow.test.ts`            | Certificates: 95% default, issued and emailed automatically, by hand, signature                                                                                                                                                                      |
| `34-quiz-categories-and-answer-limits.flow.test.ts` | Quiz question stars, categories and written-answer limits: counted in characters, too short/long, a maximum of 0 refused, submit anyway, deadline, old versions, republish                                                                           |
| `35-late-payments.flow.test.ts`                     | Late payments: an order paid long after it expired, or whose coupon reached its limit or was turned off, is refunded and grants nothing; within the grace it is delivered                                                                            |
| `36-international-voluntary-amount.flow.test.ts`    | A voluntary amount from abroad stays in the dollar price, the extra added at the course's rate; in rupees in India as before                                                                                                                         |
| `37-access-ended.flow.test.ts`                      | A refunded learner: no chat push or @mention, no discussion reply/mention, no certificate claim; issued one revoked                                                                                                                                  |
| `38-international-mixed-order.flow.test.ts`         | Abroad, a dollar-priced course with rupee-only items is charged in dollars throughout (automatic dollar price); Tor pays dollars; India and single items as before                                                                                   |
| `39-lesson-notes.flow.test.ts`                      | Lesson notes: draft hidden until publish, hostile notes, lock, pictures, 409                                                                                                                                                                         |
| `40-personal-notes.flow.test.ts`                    | Personal notes as documents: digest, size and hostile checks, format kept, visibility, mentions, pictures, import-image                                                                                                                              |
| `41-repeat-refunds.flow.test.ts`                    | One automatic refund per learner and course: a later request (the course again, in a bundle, or the whole after a part) waits for staff, who see and answer it                                                                                       |
| `42-chat-after-access.flow.test.ts`                 | Chat after access is lost: starred messages, helpers (reports, who reported), no outsider in a group by being muted                                                                                                                                  |
| `43-mention-and-suspension-emails.flow.test.ts`     | Mention and suspension emails: once for each post and person, public posts only, an hour's allowance, once a day for a suspension; note tags and upload fields capped                                                                                |
| `44-request-limits.flow.test.ts`                    | Requests refused early: the agent's token before its body, HEAD counted as GET, spaces as a search, limits on reports, moderation, uploads, progress                                                                                                 |
| `45-plausible-completion.flow.test.ts`              | Certificates and refunds look at what the server saw: forged completion waits, honest, offline and earlier learners do not; blank code is no pass                                                                                                    |
| `46-instructor-boundaries.flow.test.ts`             | Instructors cannot change the academy's certificate settings, images or designs, nor list every learner's storage; their own courses stay theirs                                                                                                     |
| `47-account-and-money-guards.flow.test.ts`          | Changed or added sign-in details told and signed out, sign-in limits without the database, navigation before the second step, invitations, own transfers, draft bundles                                                                              |
| `48-media-guards.flow.test.ts`                      | Transcode callbacks: own output only, no other video, no old events; protected uploads that are not what they were declared as; signed links' types                                                                                                  |
| `49-money-guards.flow.test.ts`                      | Upgrade credit (no tip credit, a refunded part buys no upgrade by any path); refunds per paid course, held while at the gateway, reviewed again after a failed one; certificates and renewals after a refund; own requests                           |
| `56-learning-streak.flow.test.ts`                   | A learning day counts at the admin's share of the day's goal; yesterday's run shows until a missed day; a mid-day goal change keeps the day's goal; legacy days keep the old rule                                                                    |
| `57-learning-streak-threshold.flow.test.ts`         | An admin's threshold change applies from the learner's next local day, never to a day in progress; 1-100, staff only                                                                                                                                 |
| `58-public-learning-graph.flow.test.ts`             | A member's public showcase: a year of days and the all-time streaks for anyone, before and after community sharing; an unknown name is not found                                                                                                     |
| File                                                | What it covers                                                                                                                                                                                                                                       |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------                                                                          |
| `01-sign-in.flow.test.ts`                           | Emailed codes, wrong/used/expired codes, sign-out, the device limit                                                                                                                                                                                  |
| `02-course-access.flow.test.ts`                     | Which lessons play for whom: previews, free, paid, grants, archived                                                                                                                                                                                  |
| `03-buying-a-course.flow.test.ts`                   | Checkout, payment confirmation, webhooks, forged or repeated payments                                                                                                                                                                                |
| `04-learning-progress.flow.test.ts`                 | Completion, course progress, resume on another device, late positions                                                                                                                                                                                |
| `05-staff-only.flow.test.ts`                        | The admin area refuses learners and visitors; uploading and publishing                                                                                                                                                                               |
| `06-coupons-and-refunds.flow.test.ts`               | What coupons take off, refused coupons, refunds and what they revoke                                                                                                                                                                                 |
| `07-international-prices.flow.test.ts`              | Dollar prices for buyers outside India, coupons on them, revenue in ₹                                                                                                                                                                                |
| `08-course-order.flow.test.ts`                      | The admin's course order, on every list; who may set it                                                                                                                                                                                              |
| `09-coupon-course-rates.flow.test.ts`               | One coupon with a different discount per course; rates it refuses                                                                                                                                                                                    |
| `10-chat.flow.test.ts`                              | Chat: groups, retries, catch-up, mutes, helpers, private chats, live                                                                                                                                                                                 |
| `11-coding-practice.flow.test.ts`                   | Lecture practice: questions, JS/TS/Node kinds, access, submits                                                                                                                                                                                       |
| `15-lesson-pdf-reading.flow.test.ts`                | Who is given a reading lesson's PDF; only the lesson page's own request                                                                                                                                                                              |
| `16-web-push.flow.test.ts`                          | Browser push for chat: subscribe, encrypted delivery, mutes, retry, 410                                                                                                                                                                              |
| `18-push-actions.flow.test.ts`                      | Reply / Mark as read from a phone notification: tokens, retries, stale                                                                                                                                                                               |
| `19-chat-push-pictures.flow.test.ts`                | Pictures in phone chat pushes: sender, reactor, course; none in private                                                                                                                                                                              |
| `20-assistant.flow.test.ts`                         | Chat assistant: who may use it, inbox and acks, cards, Stop, agent token                                                                                                                                                                             |
| `21-quiz-draft-publish.flow.test.ts`                | Quiz draft/publish: attach as draft, publish, hide, the course switch                                                                                                                                                                                |
| `22-storage-space.flow.test.ts`                     | Learners' storage: limit, uploads at once, freeing, requests, blocks                                                                                                                                                                                 |
| `24-coding-lab-ai.flow.test.ts`                     | AI-written coding drafts (fake AI), AI settings, practice streak + stats                                                                                                                                                                             |
| `27-certificates.flow.test.ts`                      | Certificates: unlock kept, claim once, PDF, public check, revoke, names                                                                                                                                                                              |
| `28-certificate-designs.flow.test.ts`               | Certificate designs: upload checks, layout, one finalised, preview                                                                                                                                                                                   |
| `29-certificate-automation.flow.test.ts`            | Certificates: 95% default, issued and emailed automatically, by hand, signature                                                                                                                                                                      |
| `34-quiz-categories-and-answer-limits.flow.test.ts` | Quiz question stars, categories and written-answer limits: counted in characters, too short/long, a maximum of 0 refused, submit anyway, deadline, old versions, republish                                                                           |
| `35-late-payments.flow.test.ts`                     | Late payments: an order paid long after it expired, or whose coupon reached its limit or was turned off, is refunded and grants nothing; within the grace it is delivered                                                                            |
| `36-international-voluntary-amount.flow.test.ts`    | A voluntary amount from abroad stays in the dollar price, the extra added at the course's rate; in rupees in India as before                                                                                                                         |
| `37-access-ended.flow.test.ts`                      | A refunded learner: no chat push or @mention, no discussion reply/mention, no certificate claim; issued one revoked                                                                                                                                  |
| `38-international-mixed-order.flow.test.ts`         | Abroad, a dollar-priced course with rupee-only items is charged in dollars throughout (automatic dollar price); Tor pays dollars; India and single items as before                                                                                   |
| `39-lesson-notes.flow.test.ts`                      | Lesson notes: draft hidden until publish, hostile notes, lock, pictures, 409                                                                                                                                                                         |
| `40-personal-notes.flow.test.ts`                    | Personal notes as documents: digest, size and hostile checks, format kept, visibility, mentions, pictures, import-image                                                                                                                              |
| `41-repeat-refunds.flow.test.ts`                    | One automatic refund per learner and course: a later request (the course again, in a bundle, or the whole after a part) waits for staff, who see and answer it                                                                                       |
| `42-chat-after-access.flow.test.ts`                 | Chat after access is lost: starred messages, helpers (reports, who reported), no outsider in a group by being muted                                                                                                                                  |
| `43-mention-and-suspension-emails.flow.test.ts`     | Mention and suspension emails: once for each post and person, public posts only, an hour's allowance, once a day for a suspension; note tags and upload fields capped                                                                                |
| `44-request-limits.flow.test.ts`                    | Requests refused early: the agent's token before its body, HEAD counted as GET, spaces as a search, limits on reports, moderation, uploads, progress                                                                                                 |
| `45-plausible-completion.flow.test.ts`              | Certificates and refunds look at what the server saw: forged completion waits, honest, offline and earlier learners do not; blank code is no pass                                                                                                    |
| `46-instructor-boundaries.flow.test.ts`             | Instructors cannot change the academy's certificate settings, images or designs, nor list every learner's storage; their own courses stay theirs                                                                                                     |
| `47-account-and-money-guards.flow.test.ts`          | Changed or added sign-in details told and signed out, sign-in limits without the database, navigation before the second step, invitations, own transfers, draft bundles                                                                              |
| `48-media-guards.flow.test.ts`                      | Transcode callbacks: own output only, no other video, no old events; protected uploads that are not what they were declared as; signed links' types                                                                                                  |
| `50-nuclei-access-fixes.flow.test.ts`               | Second-step tries counted before checking, team joiners owe the second step, removed instructors keep nothing, email change unlinks Google, notes overview, null characters                                                                          |
| `51-chat-voice-forward.flow.test.ts`                | Forwarded chat files: a forward of a forward still plays after the first sender deletes the file and message and the clean-up runs; a stored file goes once nothing shows it; a deleted file is never copied on; one upload is never in two messages |
| `51-quiz-written-ai-grading.flow.test.ts`           | Written quiz answers scored by AI: gibberish scores 0, partial credit, unsure re-check, being checked and the worker, AI off keeps the old rule, Economy fallback, a re-score below the pass mark drops the pass, the AI never sees who wrote it     |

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
