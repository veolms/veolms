# API operations notes

Operational knobs and duties introduced by the 2026-10 performance &
reliability work (see `PERFORMANCE_AUDIT.md` for the measurements behind
them). Everything here applies to `apps/api`.

## Health endpoints

| Endpoint         | Meaning                                                                                                                                                                                                                             |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /v1/health` | Liveness only — process accepts requests. Does **not** touch the database.                                                                                                                                                          |
| `GET /v1/ready`  | Readiness — pings PostgreSQL (`503` when unreachable). Use this for load-balancer readiness and the deploy health check (`API_HEALTHCHECK_URL`), since `/health` reports ok even while every request is stuck on an exhausted pool. |

## Connecting VeoLMS Media without Docker

For an academy that runs from source (`pnpm start:api`, pm2 or systemd). In
the checkout on the server, as the user that owns `.env`:

```bash
pnpm connect:media
```

1. `WEB_URL` in `.env` must already be the academy's public https address.
2. Choose what to connect: video streaming and file storage, or only one of
   them. The settings of the other stay as they are.
3. Open the link it prints, approve the connection, paste the 6-digit code. It
   saves the settings in `.env` (readable only by its owner) and keeps the
   earlier file as `.env.before-settings`.
4. Restart the API and any other VeoLMS process yourself, then press Enter. It
   checks that the running API has the new settings and that they work before it
   turns off older keys. Type `undo` instead to put the earlier `.env` back.
5. After connecting file storage, rebuild and publish the website
   (`pnpm build:web`): the media address is part of its files.

If `API_PUBLIC_URL` is not set, connecting video streaming sets it to the address the website calls the
API at, because VeoLMS Media reports finished videos to
`<API_PUBLIC_URL>/v1/webhooks/veo-media`.

## Database pool (per process)

Defaults are safe for one API instance against a small database. Size
`DATABASE_POOL_MAX` against the database's connection limit **times the
number of processes** (API instances + notification worker + job scripts).
On Neon, check the plan's connection limit / pooler mode first.

| Env                             | Default  | Notes                                                                                                    |
| ------------------------------- | -------- | -------------------------------------------------------------------------------------------------------- |
| `DATABASE_POOL_MAX`             | 10       | Max connections for this process's pool.                                                                 |
| `DATABASE_CONNECT_TIMEOUT_MS`   | 5000     | Fail fast instead of queueing forever on pool exhaustion.                                                |
| `DATABASE_STATEMENT_TIMEOUT_MS` | 30000    | Server-side bound per statement. Migrations/reset disable it themselves.                                 |
| `DATABASE_APPLICATION_NAME`     | `veolms` | Shows in `pg_stat_activity`; entry points set their own (`veolms-api`, `veolms-notification-worker`, …). |
| `DATABASE_PREPARED_STATEMENTS`  | on       | Often-run queries are prepared once per connection (see below). `false` turns it off.                    |

With prepared statements on, a query text used 10 times within a minute is
planned once per connection instead of on every run (at most 300 texts per
process). Like the cache bus, this needs a **direct or session-mode**
connection, not a transaction-mode pooler. To undo it, set
`DATABASE_PREPARED_STATEMENTS=false` and restart the process.

## Notification delivery

The outbox/email processor runs **inside the API process by default**
(`NOTIFICATION_INLINE_WORKER=true`, cycle every
`NOTIFICATION_INLINE_INTERVAL_SECONDS`, default 5s). Nothing else in the
repo or deploy pipeline schedules the standalone worker, so without this,
notifications and emails simply never flow.

Running it in every replica — or alongside the dedicated
`pnpm notifications:watch` process — is safe: claims use
`FOR UPDATE SKIP LOCKED` with a lease, attempts count at claim time, and
every status write is fenced on the claim's lease. If you prefer a
dedicated worker process, set `NOTIFICATION_INLINE_WORKER=false` and run
`notifications:watch` under systemd/pm2.

## Ops heartbeat

Once per `OPS_HEARTBEAT_SECONDS` (default 60, `0` disables) the API logs a
single structured line (`job: "ops-heartbeat"`):

```json
{
  "pools": [
    { "name": "veolms-api", "max": 10, "total": 5, "idle": 5, "waiting": 0 }
  ],
  "webhookQueue": { "unprocessed": 0, "dead": 0 },
  "outbox": { "pending": 0, "processing": 0, "failed": 0 },
  "emailBacklog": 0,
  "outgoingWebhooks": {
    "waiting": 0,
    "oldestDueSeconds": 0,
    "failed": 0,
    "failingWebhooks": 0,
    "heldWebhooks": 0,
    "recordingErrors": 0
  }
}
```

Alert on: sustained `pools[].waiting > 0` (pool starvation), growing
`webhookQueue.unprocessed`, any `webhookQueue.dead` (payment events that
exhausted retries — inspect `webhook_events.error`, clear `dead_at` to
requeue), growing `outbox.failed`, a growing `emailBacklog`,
`outgoingWebhooks.oldestDueSeconds` above 300, or any
`outgoingWebhooks.recordingErrors`.

## Outgoing webhooks

The messages of Platform → Webhooks ([webhooks.md](webhooks.md)) are sent by
every API process. `webhookQueue` above is something else: what the payment
gateway sends to us.

**When messages pile up** (`outgoingWebhooks.waiting` grows):

1. `oldestDueSeconds` is small: nothing is wrong. The messages wait for their
   next try, or for a webhook that is off or stopped.
2. `failingWebhooks` or `heldWebhooks` is above 0: a receiver is down. The page
   says which one and what it answered. Others are not held up by it.
3. `oldestDueSeconds` grows with no failing webhook: more arrives than one
   webhook takes (300 a minute), or the API is so busy that webhook work keeps
   giving way: look at `pools[].waiting`. It catches up by itself.
4. Nothing is sent at all: `OUTGOING_WEBHOOKS_INTERVAL_SECONDS` is 0 in every
   process, or the log has `job: "outgoing-webhooks"` errors.

Receivers see the address of this server, as they do for link previews. If it
must stay hidden (behind Cloudflare, say), an outgoing proxy would be needed;
there is no setting for one yet.

To stop all sending at once set `OUTGOING_WEBHOOKS_ENABLED=false` and restart;
what waits goes out when it is on again, what happens meanwhile does not.
`recordingErrors` counts events this process could not save; the sale or
sign-up itself succeeded, and the log names them ("Webhook events were not
recorded").

## Retention scripts (still need external scheduling)

These are one-shot scripts that nothing schedules; run them from cron or a
systemd timer (weekly is fine):

```bash
pnpm purge:sessions        # sessions older than SESSION_RETENTION_DAYS (30)
pnpm purge:quiz-attempts   # expire overdue in-progress quiz attempts
pnpm purge:course-deletions

# Discussion uploads that were never attached to a post, older than
# DISCUSSION_UPLOAD_ORPHAN_RETENTION_DAYS (7), and mentioned by no post, note,
# lesson or course text. Reports only; add "-- --apply" to remove them.
pnpm --filter @veolms/api purge:discussion-uploads
```

Webhook events (processed, >30 days) and processed outbox events are
cleaned automatically by the in-process schedulers.

### Discussion uploads: optional in-process purge

Instead of scheduling `purge:discussion-uploads` externally, the API can run
the same removal itself. It is **off by default**, because it deletes stored
files:

| Env                                       | Default | Notes                                                                                                                      |
| ----------------------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------- |
| `DISCUSSION_UPLOAD_PURGE_INTERVAL_HOURS`  | 0       | `0` = never runs. `1`–`168` = the API removes abandoned uploads 30 seconds after it starts and then every that many hours. |
| `DISCUSSION_UPLOAD_ORPHAN_RETENTION_DAYS` | 7       | How old an unattached upload must be before either the script or the in-process purge may remove it.                       |

What it removes is exactly what the script removes with `--apply`: uploads
attached to no thread, reply or note, older than the retention days, and
mentioned by no post, note, lesson or course text. At most 1000 uploads per
run; the rest go on the next run. The row is kept, marked `deleted`.

Each run logs one line with `job: "discussion-upload-retention"` and the
counts (`examined`, `referenced`, `removable`, `removableBytes`, `skipped`,
`failed`). The line is a warning when `failed > 0` (files that could not be
removed; they are tried again next run). To see what a run would remove
before turning it on, run the script without `--apply`.

Every API instance runs its own timer; that is safe (an upload's row is
claimed before its file is removed). In production the purge does not start
without `STORAGE_ACCESS_KEY_ID` and `STORAGE_SECRET_ACCESS_KEY`, and says so
in the log, for the same reason the script refuses `--apply` without them.

## Two-factor lockout (break-glass reset)

Someone who has lost their passkey or authenticator app signs in with one of
the backup codes issued when the factor was set up. When those are gone too,
nothing a signed-out visitor can reach removes a factor — the sign-in first
step is a code sent to the mailbox, so a mailbox-based reset would make the
second step worthless. The way back in is an operator, after confirming out
of band that the request comes from the account's owner:

```bash
pnpm --filter @veolms/api user:mfa-reset <email-or-phone>   # asks to confirm
pnpm --filter @veolms/api user:mfa-reset <email-or-phone> --yes
```

It removes the account's passkeys, authenticator app and backup codes and
ends all its sessions. Administrators and instructors are asked to set up
two-factor again on their next sign-in; other accounts sign in with the first
step alone. Run it on the API host so it reads that environment's `.env`.

## Whose copy of a watermarked video is it

The address of a watermarked lesson, and the mark in the picture, carry a code
instead of the account id. This tells whose code it is, from the
whole address or the code alone (it only reads):

```bash
pnpm --filter @veolms/api video:learner-code "<address or code>"
```

The codes come from `SESSION_SECRET`: after that is changed, codes made before
can no longer be told. Someone not signed in gets a random code.

## Changing MFA_ENCRYPTION_KEY

`MFA_ENCRYPTION_KEY` encrypts authenticator-app secrets
(`user_totp_credentials.secret_encrypted`), creator gateway credentials
(`creator_payment_configs.encrypted_key_id`, `encrypted_key_secret`,
`encrypted_webhook_secret`), AI provider keys
(`ai_provider_keys.api_key_encrypted`, and Anthropic's copy in
`ai_settings.api_key_encrypted`), the storage secret saved by web setup
(`self_host_storage_settings.secret_access_key_encrypted`), outgoing webhooks
(`outgoing_webhook_endpoints.address_encrypted`, `secret_encrypted`,
`previous_secret_encrypted`) and the meeting links of workshops
(`workshop_sessions.join_url_encrypted`). Changing it in `.env` alone makes all of them
unreadable: authenticator sign-in returns 500, and AI features, storage,
webhooks and meeting links lose what was saved. Re-encrypt first, with the API stopped:

```bash
OLD_MFA_ENCRYPTION_KEY=… NEW_MFA_ENCRYPTION_KEY=… \
  pnpm --filter @veolms/api encryption-key:rotate --dry-run   # counts only
OLD_MFA_ENCRYPTION_KEY=… NEW_MFA_ENCRYPTION_KEY=… \
  pnpm --filter @veolms/api encryption-key:rotate             # asks to confirm
```

It rewrites every value in one transaction and writes nothing if any value
fails to decrypt with the old key. Then set `MFA_ENCRYPTION_KEY` to the new key
and start the API. To undo, run it again with the keys swapped (add
`--allow-shipped-default` if the old key was the shipped default). Back up the
database first; dumps taken before the change still hold values encrypted
with the old key.

## Performance-related env added in this work

| Env                                       | Default | Purpose                                                                                                                                                                                                                                                                                                                              |
| ----------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SESSION_AUTH_CACHE_TTL_MS`               | 300000  | Per-user caches: sign-in, roles behind permission checks, side navigation; `0` disables, max 300000. Revocation, role and MFA changes clear them in every process at once; the TTL bounds a lost bus message and a change by plain SQL (docs/caching.md). A process that does not hear the others keeps them 30 s at most.           |
| `COURSE_CACHE_TTL_MS`                     | 30000   | Public course content cache (signed-out overview, curriculum, version); `0` disables, max 30000. Course writes evict in-process; other instances within the TTL.                                                                                                                                                                     |
| `CACHE_ENABLED`                           | true    | Every process-local cache; `false` sends every read to the database. See docs/caching.md.                                                                                                                                                                                                                                            |
| `CACHE_BUS_ENABLED`                       | true    | Cross-process cache invalidation over Postgres LISTEN/NOTIFY (one connection per process). `false`: cached answers are at most 30 s old, and this process's changes are not published.                                                                                                                                               |
| `LEARNING_PROGRESS_SYNC_SECONDS`          | 60      | Seconds between lesson progress batches while a video plays (15–600); pauses, a lesson's end and leaving the page send at once. Raise it in a load spike: pages follow after an API reload.                                                                                                                                          |
| `PLAYER_SWITCHES_OFF`                     | unset   | Player changes to turn off, comma-separated, after an API reload (every server), no deploy: `stepDownReachesScreen`, `autoKeepsAllQualities`, `loaderUntilPicture`, `silentPlaylistAskedAgain`, `preparedLessonKept`, `keepPictureOnReload`, `stillBeforePicture`. Who gets it when: see below.                                      |
| `CAPACITY_CPU_FULL_PERCENT`               | 80      | `GET /v1/ready/capacity` answers 503 (full) from this whole-machine CPU use, 5 s average; the proxy in front sends new requests to another server. Lower on the database boss.                                                                                                                                                       |
| `CAPACITY_CPU_ROOM_PERCENT`               | 65      | Room again only below this, so a server does not flip around one value.                                                                                                                                                                                                                                                              |
| `CAPACITY_MEMORY_FULL_PERCENT`            | 85      | The same for memory in use (page cache not counted).                                                                                                                                                                                                                                                                                 |
| `CAPACITY_MEMORY_ROOM_PERCENT`            | 75      | Room again below this.                                                                                                                                                                                                                                                                                                               |
| `CAPACITY_DRAIN_FILE`                     | unset   | While this file exists the server says full: create it, wait a few seconds, restart, remove it.                                                                                                                                                                                                                                      |
| `DATABASE_READ_URL`                       | unset   | This server's own database copy. GET/HEAD requests send their plain SELECTs there; writes, transactions, locks and background work use `DATABASE_URL` (the boss, through the local HAProxy). A statement the copy refuses is run on the boss. Reads go to the boss while the copy is more than `DATABASE_READ_MAX_LAG_BYTES` behind. |
| `DATABASE_WRITE_POOL_MAX`                 | 4       | With a read URL: connections per process to the boss.                                                                                                                                                                                                                                                                                |
| `DATABASE_WRITE_HOLD_MS`                  | 35000   | During a takeover (Patroni needs ~21 s, up to ~33 s; rehearsed) a request waits this long for the boss (only while nothing was sent: no connection, or the node answering is not the boss), then fails. 0: no wait.                                                                                                                  |
| `DATABASE_READ_MAX_LAG_BYTES`             | 16 MiB  | How far behind the boss the copy may be and still serve reads (checked every second).                                                                                                                                                                                                                                                |
| `NOTIFICATION_INLINE_WORKER`              | true    | See above.                                                                                                                                                                                                                                                                                                                           |
| `NOTIFICATION_INLINE_INTERVAL_SECONDS`    | 5       | Inline processor cycle.                                                                                                                                                                                                                                                                                                              |
| `NOTIFICATION_COURSE_WIDE_EMAIL`          | true    | `false` keeps course-wide notifications (course published, quiz assigned) in-app only, so they send no bulk email. Sign-in codes and account/payment emails are unaffected.                                                                                                                                                          |
| `OUTGOING_WEBHOOKS_ENABLED`               | true    | `false` records and sends no webhook messages.                                                                                                                                                                                                                                                                                       |
| `OUTGOING_WEBHOOKS_INTERVAL_SECONDS`      | 5       | How often this process looks for webhook messages to send. `0`: it sends none, another process must.                                                                                                                                                                                                                                 |
| `OUTGOING_WEBHOOKS_ALLOW_PRIVATE_NETWORK` | false   | Lets webhooks go to private addresses, over `http` and to any port, for an n8n of your own. Never to metadata addresses.                                                                                                                                                                                                             |
| `OPS_HEARTBEAT_SECONDS`                   | 60      | Ops gauge interval; `0` disables.                                                                                                                                                                                                                                                                                                    |

`PLAYER_SWITCHES_OFF` never touches the video that plays; it counts from the
next video a page loads, once the page has heard of it:

- A new tab: at once.
- An open page where a lesson plays: with its next progress batch, about a
  minute (`LEARNING_PROGRESS_SYNC_SECONDS`), or a few seconds after a pause. A
  reload of that tab then has it too. This is for a learner whose progress is
  saved; a guest's page hears of it with its next start answer.
- An open page where nothing plays, or its reload: with the next start answer
  asked from the server. A lesson whose start answer is still kept (until its
  token runs out; up to 2 hours for Veo Media) starts without asking.
- The home page's video: its answer is kept for the life of the page.
- Live streams have no such answer: they only follow what the page heard
  another way.
- Pages from before this setting: after a reload.

`autoKeepsAllQualities` off also takes away the cut of
`stepDownReachesScreen` at normal speed, which needs it. To find which of the
two is at fault, turn `stepDownReachesScreen` off first.

`silentPlaylistAskedAgain`: a playlist request without an answer for 2 s is
sent a second time, once per playlist and lesson, never for keys or video
pieces. The second one asks to go past caches (`Cache-Control: no-cache`), as
the browser would otherwise hold it back; a CDN that obeys this takes it from
storage. Turn the switch off if the CDN or storage shows playlist requests
doubling while it is slow.

`keepPictureOnReload`: when the player repairs itself by loading the lesson on
screen again, the last picture stays until the new first frame. A clear lesson
is drawn into a canvas. A locked one cannot be: its video element stays,
paused, and the lesson loads into the player's second element, so for up to
10 s the page holds two decoders, and the key is asked for once per reload as
before. Only where the second element exists (not on a device short of memory
or with 4 cores or fewer), and not on Apple's browsers, in picture-in-picture
or when the video itself is full screen; there, and with the switch off, the
screen is black during the reload as it was. Turn it off if a wrong or frozen
picture is reported after a repair.

`stillBeforePicture`: a lesson with no first picture 0.4 s after it is opened
shows a still of the place it starts at, from its own storyboard, until the
picture comes. Only where the page has measured its video pieces coming at 10
Mbps or more (on a slower line the still would hold the picture back), so
mostly from the second lesson a page opens; not where a poster stands, nor in
Firefox before 132. It asks for the storyboard's index and one small sheet at
low priority. Turn it off if a still of the wrong place or lesson is reported.

## Migration notes

- Index migrations run as plain `CREATE INDEX` (transactional migrations
  preclude `CONCURRENTLY`). On a database where the affected tables are
  already large, create the indexes manually with
  `CREATE INDEX CONCURRENTLY` first — the migrations use `IF NOT EXISTS`
  and will skip them.
- `payments_active_order_unique` intentionally fails if an order already
  has two concurrently-active (`initiated`/`processing`) payment rows —
  that duplication is the corruption it prevents; resolve such rows
  manually before migrating.
- `20261013100000-shorten-legacy-user-names` and
  `20261013110000-lowercase-user-emails` change account data and cannot be
  undone. The first cuts usernames over 30 characters and display names over
  100 (accounts that could not sign in or have their profile opened), so the
  affected accounts get a new username and profile address. The second
  lower-cases emails stored with capitals by an older Google/GitHub sign-in,
  except where another account already holds the same address in another
  spelling: those are left alone and need a person to decide which account
  is the real one. Checks 5 and 6 in `docs/audit-pre-push-checks.sql` count
  what each will touch and what will be left; run them first.
- `20261227110000-watch-allowance` (the limit on counted watch time) goes live
  in this order:
  1. **The migration, while the old API still runs.** It only adds an empty
     table the old code does not know, so the old code keeps working. It needs
     a short lock on `users`; if a long transaction holds that, it gives up
     after 5 seconds, changes nothing, and can be run again.
  2. **The API.** Restart the processes one by one or together: old and new
     may run side by side. The new code needs the table, so never start it
     first. A learner's first save on it starts from their last saved
     progress; nothing is backfilled.
  3. **The website** needs nothing: the requests have not changed.

  To go back, put the old API back and leave the table. Drop it only when no
  process runs the new code: saving progress fails without it.
