# Caching

The API keeps data that is read often and changes rarely in process memory.
Every cache is built on `createCache` from `@veolms/api-core`, so they all
behave the same way and are cleared, measured and switched off in one place.

## How it fits together

```text
write committed ──► invalidateCache(["course:<id>"])
                        │
                        ├─► every cache in this process drops entries tagged course:<id>
                        └─► cache bus ──► Postgres NOTIFY veolms_cache
                                              │
        every other API process (LISTEN) ◄────┘  drops the same entries
```

- **Caches** (`createCache`) are least-recently-used, bounded by bytes and
  entries, and expire entries after a TTL. Callers asking for a key while it
  loads share one load; a failed load is never kept.
- **Tags** label entries (`tags.ts`): `course:<id>`, `user:<id>`, `site`,
  `catalog`, ... One `invalidateCache(tags)` clears them in every cache.
- **The cache bus** (`bus.ts`) carries invalidations to every other process
  through Postgres LISTEN/NOTIFY: one listening connection per process, no
  other infrastructure. A process that loses that connection clears all of
  its caches when it reconnects, since it may have missed messages. TTLs stay
  as the bound if anything is lost.
- **Only a process that hears the others uses a long TTL.** While the bus is
  off, not connected yet or its connection is lost, no cache serves anything
  stored more than 30 s ago (`UNSYNCED_TTL_MS`), whatever its TTL. A
  connection that silently died is noticed within 15 s: it is asked
  `select 1` every 10 s and given 5 s to answer.
- **A write is answered after the others were told**: the answer to anything
  but `GET`, `HEAD` or `OPTIONS` waits for the publish in flight, 500 ms at
  most, so that what is read back at once is not another process's old copy.
- **A publish that fails** (a database hiccup) is tried again after about 1,
  5 and then every 15 s, for the 5 minutes a sign-in can be kept, and then
  given up with an error in the log. Nobody waits for these. A stopping
  process tries once more, for 2 s at most.
- **Successful writes under `/courses/:id/...` and the site-wide routes** are
  invalidated automatically by api-core's factory
  (`detectSiteContentChange`). Anything else invalidates explicitly.

## Adding a cache

```ts
import { cacheTags, createCache } from "@veolms/api-core";

// Module level: one per kind of data, shared by every service instance.
const lessonOrder = createCache<OrderedLesson[]>({
  name: "courses.lesson-order", // unique; shows up in the ops heartbeat
  ttlMs: 5 * 60_000,
  maxBytes: 8 * 1024 * 1024,
});

export function getLessonOrder(courseId: string) {
  return lessonOrder.fetch(
    courseId,
    () => repo.listOrderedLessons(db, courseId),
    {
      tags: [cacheTags.course(courseId)],
    },
  );
}
```

After a write that changes it, once the transaction has committed:

```ts
invalidateCache([cacheTags.course(courseId)]);
```

From a process that is not an API server (CLI, one-shot job):

```ts
await publishCacheInvalidation(database, [cacheTags.course(courseId)]);
```

## Rules

1. **Invalidate after commit**, never inside the transaction: another process
   could reload the old data before the commit and keep it.
2. **Never cache** what decides money or access at the moment it is used:
   prices used to charge, coupons and their usage, orders, payments, refunds,
   idempotency keys, invoice numbers, gateway secrets, access grants and
   enrollments. Read those live.
3. **No signed URLs or tokens in a cache** unless the TTL is well under their
   lifetime; sign at response time instead.
4. **Cached values are shared**: never mutate one.
5. **Pick a TTL for the worst case** (a lost message): minutes for
   configuration and course content, seconds for anything that grants access.
   The exception is the sign-in (the session, the user's roles and MFA),
   kept 5 minutes by default (`SESSION_AUTH_CACHE_TTL_MS`) because every
   signed-in request reads it. A sign-out or role change still shows at once,
   carried by the bus, and a process that does not hear the bus keeps it 30 s
   at most. The price is the worst case while the bus is listening: a change
   that was never published (every retry failed, or the process stopped first),
   is seen only when the entry expires, up to 5 minutes later.
6. Tests: `clearAllCaches()` between cases, or `CACHE_ENABLED=false`.

## Operations

| Env                 | Default | Effect                                                                                                                                     |
| ------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `CACHE_ENABLED`     | true    | `false` sends every read to the database (diagnosing a suspected stale answer without a deploy). That process publishes nothing either.    |
| `CACHE_BUS_ENABLED` | true    | `false` stops cross-process invalidation: nothing is published, and what this process has cached is served at most 30 s after it was read. |

A process with either set to `false` does not tell the others about its own
changes, so processes that still listen see them only within each TTL (up to
5 minutes for a sign-in). Use the same values everywhere, except briefly.

A change made with plain SQL on sessions, users or roles is not published:
processes show it within 5 minutes. To have it seen at once, publish after
committing (this clears every cache):

```sql
select pg_notify('veolms_cache', '{"v":1,"o":"manual","t":["*"]}');
```

The ops heartbeat logs `caches`: entries, bytes, hits, misses, loads,
evictions and invalidations per cache.

Each API process holds one extra database connection for the bus: size
`max_connections` for `processes × (DATABASE_POOL_MAX + 1)`. The bus needs a
direct or session-mode connection; behind a transaction-mode pooler, point
it at a direct URL or turn it off. Past a few dozen processes, the bus can
move to Redis pub/sub behind the same interface without touching any cache.
