# Outgoing webhooks: architecture

How the system in [webhooks-prd.md](webhooks-prd.md) is built, what was checked against the code and the
sources before building it, and what was changed. The guide for the people who use it is
[webhooks.md](webhooks.md).

## The path of an event

```text
sign-up / payment / access / lesson / certificate        (its own transaction)
   └─ savepoint: insert into outgoing_webhook_events … where a webhook wants it
Worker in every API process, about every 5 s
   1. prepare  names read once per batch → two texts, one delivery per webhook
   2. claim    one webhook at a time (SKIP LOCKED) → lease and token → commit
   3. send     no transaction, no connection held; 15 s for everything
   4. save     only while the lease token is still ours
```

Code: `apps/api/src/modules/outgoing-webhooks/`. The database clock decides what is due and which claims still stand; the times of resting and holding are written with
the process clock, where a few seconds do not matter.

## What was changed, and why

| PRD                                                                                   | Built                                                                                                                    | Why                                                                                                                                                                                                     |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tables `webhook_events`, …                                                            | `outgoing_webhook_endpoints`, `_events`, `_deliveries`, `_attempts`                                                      | `webhook_events` already exists: it holds the payment gateway's **incoming** events.                                                                                                                    |
| Deliveries go to webhooks that "want the type and existed, not off, when it happened" | The recording statement also saves the ids of those webhooks on the event (`endpoint_ids`)                               | Asked again seconds later, the answer can differ (turned off, then on). Saved in the same statement, it cannot.                                                                                         |
| Three writers start access                                                            | A fourth: "Extend validity" (`access-validity.service.ts`) can bring back access that had ended. That is a `reactivated` | Found by searching. Extending access that still runs sends nothing.                                                                                                                                     |
| Send when the old row was revoked, expired or past its end                            | Also not when the row was changed earlier **in the same transaction**, or when a refund hold is undone                   | A refund revokes a course and a link may give it back a moment later, in one transaction: the learner never lost it. A failed refund un-expires linked courses the hold had closed. Neither is a start. |
| Access that still runs sends nothing                                                  | Getting the whole course after only some sections sends one `enrollment.created` with kind `upgraded`                    | The owner decided it after the first version: a tool that adds buyers to a group would miss them.                                                                                                       |
| On stopping, cut off after 8 s                                                        | Cut off 3 s after the jobs are told to stop, and they are told first                                                     | The API gives itself 14 s, and up to 9 s of that pass while requests finish, before any job hears of it. 9 + 8 does not fit; the process would be killed.                                               |
| 300 a minute per webhook                                                              | 50 per 10 s per webhook                                                                                                  | The same rate. A one-minute window lets 600 through around its edge, above Pabbly's 400.                                                                                                                |
| Waiting messages use up no tries while a webhook rests                                | A failed trial message is logged but does not count as one of its 8 tries                                                | With one trial every 30 minutes, a long outage would otherwise use up the few messages that wait.                                                                                                       |
| `webhook_attempts.number`                                                             | Left out; the log numbers tries by their time                                                                            | Nothing else reads it.                                                                                                                                                                                  |
| `course_completions` is filled once                                                   | A one-row table keeps how far it got. It starts 15 minutes after the migration; a site without progress is done at once  | During a rolling deploy the old processes still handle finished lessons for a while and would leave gaps behind the fill.                                                                               |
| `course.completed` waits for the fill                                                 | Until then a completion is saved without an event                                                                        | No webhook can exist before the update that brings them, so nothing is lost.                                                                                                                            |

## Choices

- **Recording costs three short statements** (savepoint, insert, release) on the transaction's own connection, and
  no read before them. The insert is `on conflict do nothing` with no foreign keys, so it waits for nobody.
- **A start of access is judged by the write itself.** `RETURNING old, new` (PostgreSQL 18) gives the row as it was
  when the upsert got its lock, so of two purchases at one moment the second sees the first.
  `old.xmin = pg_current_xact_id()` tells a row this transaction already changed.
- **The rest of a course is told by the grant.** Which sections are open is kept on `access_grants`, not on the
  enrollment, so `upgradedAccess` sits on the two writes that can open a whole course there: `insertAccessGrant` and the
  linked-course sync. It adds no statement of its own. It leaves access that had ended to the enrollment's write, so one
  change sends one event.
- **One connection.** All database work of a process's worker goes through one queue, so ten messages that finish
  together save one after another and never take a second connection. Before each piece of work it lets requests of
  this process that wait for a connection go first, for up to 2 seconds. A load check asked for this: with a backlog the
  worker's many short transactions made sign-ups wait. For the same reason it looks for more to send 250 ms after an
  answer, for all that came in meanwhile, and not after each one.
- **Tries are counted when the result is saved.** A process killed in between leaves the lease to run out, and the
  message goes again with the same id. No try is lost by a deploy.
- **The rate, the number running, resting and holding live on the webhook's row**, locked for each claim and each
  result. At most 20 webhooks exist, so the row is never a crowd.
- **Every failure is retried**, also 4xx: Make answers 400 while its queue is full.
- **The full address is a secret.** A Zapier address works like a password: encrypted at rest, returned only by the
  route that reads one webhook, and never logged. Errors are reduced to a short code before they reach a log.

## Sources: followed, and not

- [Standard Webhooks](https://github.com/standard-webhooks/standard-webhooks/blob/main/spec/standard-webhooks.md):
  headers, signed text, `whsec_` secrets, two signatures while renewing, 15 s timeout, no redirects, `Retry-After`.
  **Not followed:** on 410 it says to disable; we hold and keep collecting, because Make answers 410 for a scenario
  that was only switched off for five days. Its body has `timestamp`; ours has `occurredAt`.
- [OWASP Webhook Security](https://cheatsheetseries.owasp.org/cheatsheets/Webhook_Security_Cheat_Sheet.html) and
  [SSRF Prevention](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html):
  the address is checked where the socket connects, mapped and translated IPv6 addresses count as the IPv4 inside
  them, no redirects, nothing secret in logs, a leaked secret ends at once. **Not followed:** a filtering proxy in
  front. Self-hosted sites should not need another service; one can be added later.
- [Transactional outbox](https://microservices.io/patterns/data/transactional-outbox.html): saved together, may be
  sent more than once, receivers skip repeats by id.
- PostgreSQL [`SKIP LOCKED`](https://www.postgresql.org/docs/18/sql-select.html),
  [`RETURNING old`](https://www.postgresql.org/docs/18/dml-returning.html) and
  [vacuuming](https://www.postgresql.org/docs/18/routine-vacuuming.html): the deliveries table is vacuumed after 2%
  changed rows instead of 20%. The documentation does not say whether `old.xmin` is allowed; it was tried on 18.7.
- [Job queues in Postgres](https://brandur.org/postgres-queues): long transactions slow every queue, so none is open
  while sending.
- [`NOTIFY`](https://www.recall.ai/blog/postgres-listen-notify-does-not-scale): takes a lock that makes commits wait
  for one another. The post links a fix without naming a version, so it is not relied on. We poll.
- AWS on [jitter](https://aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter/) and
  [backlogs](https://aws.amazon.com/builders-library/avoiding-insurmountable-queue-backlogs/): random extra on every
  retry, the age of the oldest due message in the heartbeat, webhooks served in turn. It warns that circuit breakers
  are hard to test, so resting is a few lines with a test for each step.
- [Svix](https://docs.svix.com/retries) (disables after 5 days), [Stripe](https://docs.stripe.com/webhooks) (repeats,
  no order, 5-minute tolerance), [GitHub](https://docs.github.com/en/webhooks/using-webhooks/best-practices-for-using-webhooks)
  (the same id on a redelivery): the same here.
- [Make](https://help.make.com/webhooks): 400 when its queue is full, 429 above 300 in 10 s, 410 after 5 days without
  a scenario. [Zapier](https://help.zapier.com/hc/en-us/articles/29972220283789-Webhooks-by-Zapier-rate-limits):
  429 above 20,000 in 5 minutes. Our rate stays far below both.

## Left out

Incoming webhooks and actions, a public API, own Zapier or Make apps, custom payloads and headers, refund and quiz
events. Also: one receiver that hangs holds up to 5 of a process's 10 places for 15 s, until it rests; with three
hanging at once the others can wait that long, once.
