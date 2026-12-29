# PRD: Webhooks and automation

## 1. Goal

A creator connects VeoLMS to Zapier, Pabbly Connect, Make, n8n or their own server, without changing the code. When something happens in the academy, VeoLMS sends a signed JSON message to the addresses they chose.

**It is done when:**

- A person who can't code connects a Zapier "Catch Hook" in under 5 minutes, using only the page and its guide.
- A saved event survives an API restart, a deploy, a database takeover, and a receiver that is down for days.
- Sign-up, payment, course access and learning are never blocked, failed or noticeably slowed by webhooks (limits in section 12).
- One slow or broken receiver does not delay the others.
- Staff can see what was sent and what came back, and send it again.

**Not in this version:** incoming webhooks or actions, a public API, native Zapier/Make apps, custom payloads or headers, refund and quiz events. Keep the event list easy to extend.

## 2. What exists today, and what follows from it

- **`apps/api/src/events/outbox.*` has one consumer**, the notification processor. A type it does not know is marked failed for good, and a processed event is finished for everyone. So webhooks get their own tables, using the same ideas: written in the same transaction, `SKIP LOCKED`, lease, fenced result.
- **Processed outbox rows are deleted after 30 days** (`NOTIFICATION_OUTBOX_RETENTION_DAYS`), and their dedupe keys with them. "Once ever" cannot rest on such a key.
- **Database connections are few.** With a read copy, each API process has 4 write connections (`DATABASE_WRITE_POOL_MAX`). The webhook worker may hold at most **one** at a time, and none while it waits for a receiver.
- Plain SELECTs may go to a copy that is slightly behind (`withPrimary`, `withReadCopy`). The worker, and reads straight after a save, use the primary.
- PostgreSQL is version 18: `RETURNING old.*, new.*` can tell what an upsert changed.
- `noteOrderSource` in `checkout.service.ts` shows the house pattern for "never a reason for a sale to fail": a savepoint, and a logged error.
- `modules/chat/link-preview/link-preview.fetch.ts` already blocks private addresses and connects to the exact address it checked. Move that part to a shared file for both uses, link previews unchanged.
- `lib/secret-crypto.ts` encrypts secrets. `cli/rotate-encryption-key.ts` must know every encrypted column: add the new ones.
- `background-jobs.ts` starts all pollers on every API process. Wrap the work in `runBackgroundScopes` like the others. The process manager kills a process 15 s after asking it to stop (`kill_timeout`).
- The present "webhooks" folders (payments, media, WhatsApp) are **incoming**. Name the new module `apps/api/src/modules/outgoing-webhooks/`.

## 3. Events

| Type                 | When                                                     | Sent once per            |
| -------------------- | -------------------------------------------------------- | ------------------------ |
| `user.registered`    | A learner account is created                             | account                  |
| `enrollment.created` | A learner gets a course they did not have at that moment | start of access          |
| `payment.completed`  | An order is paid                                         | payment                  |
| `course.completed`   | Every published lesson of a course is finished           | learner and course, ever |
| `certificate.issued` | A certificate is issued                                  | certificate              |

**Recording an event:**

- One short statement in the same transaction as the change: insert only if an enabled webhook wants this type (`insert … select … where exists`). Not a cached answer: a stale one loses events. No network call, no extra reads, no foreign keys to users or courses (they take locks), use the database clock.
- **In a savepoint.** If the change rolls back, the event goes too. If only recording fails, the payment or sign-up still succeeds, an error is logged with the ids, and a counter in the ops heartbeat rises. This is a choice: a sale matters more than its webhook.
- It keeps the facts that must not change later and are already at hand: amount, currency, item titles, source, access dates, name on the certificate.

**Where:**

- **user.registered:** `createUser` in `authentication.service.ts`. Not for the first administrator or TA accounts. That transaction holds one lock for all sign-ups, so speed matters most here. `source`: `self_signup`, `google`, `github` or `added_by_staff`.
- **enrollment.created:** three writers, all upserts: `insertEnrollment` (commerce), `upsertEnrollmentForGrant` (access), and the raw SQL in `access/linked-course-access.ts`, which runs again and again and for many learners at once. Search for more. Send only when there was no row, or the old one was revoked, expired, or past its end date while still saying `active`. Extending access, buying a course again, or moving access to another order on a refund sends nothing. Use the old and new row from the write itself, not a read before it, so two purchases at the same moment send one. `kind`: `new` or `reactivated`. `restoreRevokedCourseAccess` is a reactivation. Say when access covers only some sections. A bundle sends one per course. For many learners, one insert for the whole group.
- **payment.completed:** `payment-reconciliation.service.ts` and `manual-payment.service.ts`, beside the outbox publish. Free orders have amount 0. Surplus or extra payments that are refunded automatically send nothing.
- **course.completed:** checked in the notification worker's handler of `learning.lesson_completed` (published from two places). Add a small permanent table, one row per learner and course, written in the same transaction as the event, **also when no webhook exists**. Without it, a learner who finished last year and watches a lesson again would be announced as new. Fill it once for courses already finished, in batches, without sending anything; measure the time on a large made-up database, and send none of these events until it is done. A failure here must not stop the certificate, and the reverse. No published lessons is never complete. Lessons added later do not send it again.
  A certificate may come first, as its threshold can be below 100%. Progress is reported by the browser, so the guide says: for rewards use `certificate.issued`.
- **certificate.issued:** `certificates.service.ts`, only when really created.

## 4. Message

```json
{
  "id": "evt_...",
  "type": "enrollment.created",
  "version": 1,
  "occurredAt": "2026-12-29T10:15:30.000Z",
  "test": false,
  "academy": { "name": "...", "url": "https://..." },
  "data": {}
}
```

- Full messages, not only ids: no-code tools cannot call us back for the rest. Usually under 20 KB, never above 256 KB.
- `data` has flat objects. `user`: id, name, email, phone. `course`: id, title, slug, url. `order`: id, number. `payment`: id, `amount` (minor units, whole number), `amountDecimal` (text, right for currencies without decimals), currency, provider, items. `certificate`: id, code, verify url, issued date, name on it. A missing value is `null`, never left out.
- **True to the moment:** recorded facts come from the event. Names and contact details are read when the message is prepared, normally seconds later. After that the text never changes: a retry next day says the same.
- Prepared as **text** and sent byte for byte. Not `jsonb`: it reorders keys and breaks signatures.
- **Contact details** are personal data. Each webhook has a switch "Send email and phone number", on by default with a clear line. Each event keeps two prepared texts, with and without them, and the right one is chosen when sending. So switching it off also covers waiting messages, and the text is not stored once per receiver.
- One Zod schema per type in `packages/contracts/src/webhooks.ts`. The examples in the page and the docs come from there, checked by a test.
- **Never include** passwords, codes, tokens, IP addresses, gateway keys or accounts, private notes or signed file links.
- New fields may be added later; removing or changing one needs a new version.

## 5. Signing

Standard Webhooks, so receivers can use its ready libraries:

- `webhook-id` (the event id, the same on every retry and resend), `webhook-timestamp` (seconds, new for each try), `webhook-signature: v1,<base64>`.
- HMAC-SHA256 over `{id}.{timestamp}.{body}`. The secret is `whsec_` plus base64 of 32 random bytes, a different one per webhook; the key is the decoded part.
- Encrypted when stored, shown once. Renewing keeps the old one for 24 hours (both signatures, separated by a space). "The old one leaked: stop it now" ends it at once.
- If a secret cannot be decrypted, hold that webhook and tell staff; the others carry on.
- Also `Content-Type: application/json`, `User-Agent: VeoLMS-Webhooks/1.0`, `X-VeoLMS-Event`.
- Test against the official Standard Webhooks library or its published test values. If you add the library, only as a development dependency.

## 6. Tables

One migration, named after the newest on `dev` when you open the PR.

- **webhook_endpoints:** id, name, address (encrypted, since a Zapier address works like a password), host (readable), event types, contact switch, state (`on`, `off`, `held`) and reason, secret, previous secret and its end, failing since, failures in a row, resting until, created and changed by, times, deleted at.
- **webhook_events:** id, type, version, unique dedupe key, user id, other ids, facts, both prepared texts, occurred at, prepared at, tries to prepare.
- **webhook_deliveries:** id, event, endpoint, reason (`event` or `resend`), status (`waiting`, `sending`, `delivered`, `failed`, `cancelled`), tries, next try at, lease until, lease token, times. Unique on event and endpoint for `event`.
- **webhook_attempts:** delivery, number, started at, duration, response status, error code, with contact details or not, first 2 KB of the answer.
- **course_completions:** learner, course, completed at.

Small partial indexes for unfinished rows, one for the newest-first log per webhook, one for clean-up. Rows change a few times and then stay, so give the deliveries table its own, more frequent autovacuum. Prove the plans with `explain` on 1 million rows. Other new core tables have no academy column: do the same.

## 7. Delivery

1. **Record** (section 3).
2. **Prepare** (worker): read names in one query per batch, write both texts, create the deliveries, in one short transaction. Only for webhooks that want the type and existed, not off, when it happened. Person or course gone or deactivated: contact details `null`, recorded facts stay. An event that cannot be prepared is tried 5 times, then marked, logged and passed: it must not block the rest.
3. **Send** (worker): claim a batch with `FOR UPDATE SKIP LOCKED`, commit, send with **no transaction and no connection held**, then save the result only if the lease token is still ours. Lease 60 s, whole request 15 s.

**Rules**

- Every API process does this about every 5 seconds, safely together, on a slightly random beat. Polling, not `NOTIFY` in the payment transaction: `NOTIFY` can make commits wait for one another, and 5 seconds is fast enough.
- Delivery is **at least once**: a process can die after sending and before saving. Receivers skip an `id` they have seen. Order is not promised. Both are documented.
- **Fair:** one process claims for a webhook at a time (lock its row, `SKIP LOCKED`), at most 5 running and 300 a minute per webhook over all processes (Pabbly's forum gives 400 a minute per workflow), and at most 10 running per process. Choose webhooks in turn, not the one with the longest queue.
- **Success** is any 2xx. Redirects are not followed; they fail with a clear hint.
- **Everything else is tried again**, 400 and 404 too: Make answers 400 when its queue is full. 8 tries: at once, then 1 min, 5 min, 30 min, 2 h, 6 h, 12 h, 24 h, each with up to 10% random extra. `Retry-After` counts when longer, up to 24 h.
- **Resting:** after 5 failures in a row the webhook rests: 1, 2, 5, 15, then 30 minutes, with one trial message after each. Waiting messages use up no tries meanwhile, so a long outage does not spend them all. Choose a different waiting message for each trial: one bad message must not keep a healthy receiver resting. The first success ends it.
- **Held** (by the system): after 5 days without a success and at least 10 tries, or at once on 410, which Make sends for a disconnected hook. Tell the people who manage webhooks once, in the app and by email, through the existing notifications with a handler for the new type. **A held webhook goes on collecting events**, up to the 30 days; nothing is lost because a tool was off for a week.
- **Off** (by staff): new events are not collected. Waiting ones stay.
- **Turning on again:** when messages wait, ask "Send the 214 waiting messages" or "Skip them".
- **Changed address:** waiting messages go to the new one. **Deleted:** waiting ones are cancelled; the log stays until clean-up. Both are checked just before sending.
- **Stopping a process:** stop claiming; after 8 s cut off what still runs and give it back, to be sent again.
- **Clean-up:** rows older than 30 days, small batches, short transactions. Not `course_completions`.
- **Off switch:** `OUTGOING_WEBHOOKS_ENABLED`, default true. False stops recording and sending.
- **Watching it:** add to the ops heartbeat: waiting, **age of the oldest due message**, failures, held webhooks, recording errors. The age tells more than the count.

## 8. Security

- **Address:** only `https`, ports 443 and 8443, no name or password in it, up to 2,048 characters. Block every address that is not public, IPv4 and IPv6, by the IANA special-purpose lists: private, local, link-local, metadata, IPv4 inside IPv6. Also the server's own addresses. If one of several DNS answers is blocked, refuse all.
- Check when saving, and at **every connection** on the address really connected to, with the certificate checked for the name. This closes DNS rebinding. Keep no connection open for later use.
- `OUTGOING_WEBHOOKS_ALLOW_PRIVATE_NETWORK`, default false: for self-hosted n8n on a private network; allows `http`, other ports and private addresses, never metadata addresses. Only the server's operator can set it.
- Read at most 2 KB of the answer and 16 KB of headers, no unpacking, then close. 15 s covers DNS, connecting and a receiver that drips.
- Log ids, host, status and time only. Never the full address, message, secret or signature, also not inside error objects. The answer is shown as plain text.
- New permission `webhook.manage` ("Manage webhooks"), only for administrators by default, because it sends learners' details outside. Add it as the newest permission was added: end of the list, migration, seed, catalogue; the seed numbers them by place, so the id must match and be free. Every route checks it on the server.
- Save who created and changed what, plus a log line without secrets.
- At most 20 webhooks. Tests and resends: 10 a minute per account.
- Sending shows receivers the server's own address, as link previews already do. Put this in `docs/operations.md`, with the option of an outgoing proxy later.

## 9. API

Under `/api/v1/webhook-endpoints`, contracts in `@veolms/contracts`:

- list, create (returns the secret once), read, change, delete; turn on (send or skip waiting), turn off; renew the secret, stop the old one
- `POST /:id/test` with a type: sends that type's example with `test: true` at once and returns status, time and the start of the answer. Also while off. One try; it shows in the log and does not count as failing.
- `GET /:id/deliveries`: newest first, filter by status and type, cursor paging. `GET` one, with its tries and the message.
- `POST /deliveries/:id/resend`: same event id and text, to the present address. Say that a receiver that skips known ids will skip it.
- `POST /:id/resend-failed`: a chosen period, up to 1,000, queued. Pressing twice does not double them.
- `GET /webhook-event-types`: names, descriptions, examples.

The address comes back only to people with the permission, never in lists or notices (host only).

## 10. Page

**Platform > Webhooks**, a tab beside AI in `platformTabs.ts`, shown only with `webhook.manage`.

**Clean and easy comes first.** The person using this page is a teacher, not a developer.

- **Follow our present design system exactly** (`apps/web/AGENTS.md`, section 2). Open the AI, Certificates and Links pages first and match the closest one in spacing, type, buttons, forms, panels, lists and movement. Reuse the shared components; invent no new look, colour or icon style.
- One main action per screen. Show only what is needed now; signing, headers and raw messages sit behind "For developers", closed at first.
- Plain words, no jargon: "Address to send to", not "Endpoint URL"; "Tries", not "Attempts". Each event has a short name and one line, like "New student: someone creates an account".
- Three steps to the first success: paste the address, choose events, send a test. Sensible choices are already made.
- Calm lists: name first, one line of status, no row full of pills or icons. No cards inside cards, no extra outer padding, infinite scroll instead of pages.
- Every state is designed: empty, loading, saving, failed (say what to do next, with "Try again"; a failed load is never shown as "nothing here"), and success. Mistakes in the form show beside the field, and nothing typed is lost.
- On a phone everything works with one hand: no sideways scrolling, large enough buttons, panels as our other pages do them.
- When it is built, use it as a first-time teacher would, on phone and desktop, in light and dark. Look at real screenshots beside the AI and Links pages and fix whatever looks different or needs explaining.

- **Empty:** one line on what this does, "Add webhook", links to the guides.
- **List:** name, host, events, on/off, and health in words: "Working", "Resting, next try in 5 min", "Stopped after 5 days without an answer. 214 messages wait", "No events yet".
- **Add or edit:** name, address, events with short descriptions, the contact switch. After saving: the secret once with Copy, then "Send test".
- **One webhook:** log with infinite scroll; open one to see the message, each try and the answer, and "Send again". "Send all failed again" with the number and a question first.
- **Test results in plain words:** "Zapier answered 200 in 340 ms", "The address does not exist", "No answer within 15 seconds", "It redirects to another address; use that one".
- Ask before deleting and before renewing the secret.
- What is open and filtered lives in the address (`useAddressFilters`). Keyboard and screen reader work everywhere.

## 11. Documentation

- `docs/webhooks.md`: events with examples, headers, checking a signature in Node.js and Python (raw body, constant-time compare, 5-minute limit), skipping repeats, order, retries, resting and held, limits, self-host settings.
- Steps for Zapier (Catch Hook), Pabbly Connect, Make (Custom webhook) and n8n (Webhook node, the production address). Check each against its own current help page. Say honestly which cannot easily check a signature, and that the address must then stay secret.
- A short version in the page. The settings in `.env.example` and `docs/operations.md`, with "what to do when messages pile up".

## 12. Tests

**Unit:** signature, two secrets, retry times, `Retry-After`, resting, all address rules (every blocked range, IPv4 inside IPv6, mixed DNS answers, a name that changes its address), schemas, contact switch, INR and JPY amounts.

**API flows, with a real database and a local receiver.** Every line is a must:

| What happens                                                               | What must be true                                         |
| -------------------------------------------------------------------------- | --------------------------------------------------------- |
| Each event, by every way it can happen                                     | Arrives, correct and signed, one event                    |
| The transaction rolls back                                                 | No event                                                  |
| Recording fails                                                            | Sale and sign-up succeed; error logged and counted        |
| Two purchases of one course at once; a repeated payment message            | One enrollment event; one payment event                   |
| Access extended, bought again, moved to another order                      | No event                                                  |
| Access ended last week but still says `active`, then bought                | `reactivated`                                             |
| Linked courses synced twice, for many learners                             | One event per real start                                  |
| Old finished course, one lesson watched again                              | No event, also after clean-up                             |
| Two processes claim at once                                                | Each message sent once                                    |
| Process killed (`kill -9`) before sending, and after sending before saving | Sent; sent again with the same id                         |
| A late process saves after its lease ended                                 | Changes nothing                                           |
| Process asked to stop while sending                                        | Stops in time; the message is not lost                    |
| Receiver down for days, then back                                          | Rests, tries kept, all arrive, same id and text           |
| One bad message, all others fine                                           | The others keep arriving                                  |
| One receiver hangs, four are healthy                                       | The four are not delayed                                  |
| 410; 5 days failing                                                        | Held, told once, still collecting; send or skip on return |
| Address, events, contact switch or secret changed while messages wait      | The new setting counts                                    |
| Webhook deleted or turned off while sending                                | No further sends                                          |
| Person deactivated before preparing                                        | No contact details; no crash                              |
| Name or course title changed after preparing                               | The retry says the same as the first try                  |
| Secret unreadable                                                          | Only that webhook held                                    |
| No permission                                                              | Refused on every route; no secret or address leaks        |
| Resend; resend-failed twice at once                                        | Same id; no doubles                                       |
| Encryption key changed with the tool                                       | New columns covered                                       |
| Off switch                                                                 | Nothing recorded or sent                                  |

**One browser journey:** staff add a webhook, send a test, see it in the log, and send it again.

**Load, local only,** with 2 API processes and 4 write connections each: 10,000 events to 5 webhooks, one hanging, while people sign up and pay. Before and after, three runs each. Limits: recording adds at most 2 ms (95% of cases) to a sign-up or payment, no more waiting for connections than before, and the worker never holds more than one. If a limit is missed, find out why; do not hide it.

## 13. Steps and commits

1. PRD and architecture notes, after challenging the design
2. Shared safe address check, link previews unchanged
3. Contracts and schemas
4. Migration, database types, permission
5. Signing and secrets, with key rotation
6. Webhook management API
7. Recording, one commit per event; `course_completions` and filling it separately
8. Preparing messages
9. Sending: claim, lease, retries, fairness, stopping
10. Resting, held, notice
11. Test, log and resend API
12. Clean-up, heartbeat, off switch
13. Page: list and form, then log and test (separate commits)
14. Browser journey, load check
15. Documentation and guides

`pnpm test:changed` after each step, `pnpm test:all` once before the push.

**Final review, before the PR:** go through sections 3 to 12 line by line and write down for each: done, changed (why) or left out (why). For every line of the table in section 12 name the test that proves it. Then read your whole diff once as a strict reviewer who wants to break it. Fix what you find in separate commits.

## 14. Decisions and trade-offs

| Choice                                   | Why                                                                       | What we give up                                            |
| ---------------------------------------- | ------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Own tables in PostgreSQL                 | Event and change are saved together; no new service for self-hosted sites | Very high volumes; then a real queue                       |
| Not the notification outbox              | One consumer today; a fault in one must not stop the other                | Two similar small queues                                   |
| Recording in a savepoint                 | A webhook never costs a sale                                              | A very rare lost event, but logged and counted             |
| At least once, with an id                | "Exactly once" over the internet is not possible                          | Receivers must skip repeats                                |
| Workers inside the API processes         | As all present jobs; nothing new to run                                   | Shares their processor, so strict limits                   |
| Safe address check in the code, no proxy | Already written and tested here; self-hosted sites need no extra service  | A separate network for senders is stronger; possible later |
| HMAC, not public-key signatures          | Every tool and library supports it                                        | Secrets must be kept on both sides                         |
| Every failure is retried                 | Automation tools use 4xx for passing problems                             | Some useless tries, limited by resting                     |
| Full messages with contact details on    | No-code tools need them                                                   | Personal data goes out; switch, permission and clear text  |

## 15. Sources

Read them, and say in the architecture notes where we follow them and where not.

- Standard Webhooks: https://github.com/standard-webhooks/standard-webhooks/blob/main/spec/standard-webhooks.md (signing, rotation, 15 to 30 s timeout, small messages, 410 and 429). We differ on 410: it says disable; we hold and keep collecting.
- OWASP Webhook Security: https://cheatsheetseries.owasp.org/cheatsheets/Webhook_Security_Cheat_Sheet.html and SSRF Prevention: https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html (check the address really connected to, no redirects, what not to log, a leaked secret gets no overlap)
- Transactional outbox: https://microservices.io/patterns/data/transactional-outbox.html (saved together; may be sent more than once)
- PostgreSQL `SKIP LOCKED`: https://www.postgresql.org/docs/18/sql-select.html and vacuuming: https://www.postgresql.org/docs/18/routine-vacuuming.html
- Job queues in Postgres: https://brandur.org/postgres-queues (long transactions slow every queue; hence no open transaction while sending)
- `NOTIFY` and commits: https://www.recall.ai/blog/postgres-listen-notify-does-not-scale (the post says newer PostgreSQL code fixes it; check whether 18 has it. Polling is enough for us either way.)
- AWS, retries with jitter: https://aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter/ (it warns that circuit breakers are hard to test; so resting is simple and tested) and queue backlogs: https://aws.amazon.com/builders-library/avoiding-insurmountable-queue-backlogs/ (watch the age, be fair)
- Svix retries: https://docs.svix.com/retries (similar steps; disables after 5 days of failures)
- Stripe webhooks: https://docs.stripe.com/webhooks and GitHub: https://docs.github.com/en/webhooks/using-webhooks/best-practices-for-using-webhooks (what receivers expect)
- Make webhooks: https://help.make.com/webhooks (400 queue full, 410 disconnected, 429)
