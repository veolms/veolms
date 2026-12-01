import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  captureBackgroundScope,
  groupByScope,
  hasBackgroundScopes,
  runBackgroundScopes,
  runDetached,
  setBackgroundWorkHooks,
  type BackgroundScope,
} from "@veolms/api-core";

after(() => setBackgroundWorkHooks({}));

await test("with no hooks there is one scope, and a job runs once with the whole limit", async () => {
  setBackgroundWorkHooks({});
  assert.equal(hasBackgroundScopes(), false);
  const results = await runBackgroundScopes("job", async (turn) =>
    turn.share(10),
  );
  assert.deepEqual(results, [10]);
  const scope = captureBackgroundScope();
  assert.equal(scope.key, "");
  assert.equal(
    scope.run(() => 7),
    7,
  );
  assert.equal(await scope.isOpen(), true);
  assert.equal(
    runDetached(() => 3),
    3,
  );
});

await test("a job runs once inside each scope, with an equal share of its limit", async () => {
  const current = new AsyncLocalStorage<string>();
  const scope = (key: string): BackgroundScope => ({
    key,
    run: (work) => current.run(key, work),
    isOpen: async () => true,
  });
  setBackgroundWorkHooks({
    eachScope: async (_job, _queue, run) => {
      const results = [];
      for (const key of ["a", "b", "c"]) {
        results.push(await current.run(key, () => run(3)));
      }
      return results;
    },
    captureScope: () => scope(current.getStore() ?? ""),
    detached: (work) => current.exit(work),
  });
  try {
    assert.equal(hasBackgroundScopes(), true);
    const seen = await runBackgroundScopes("job", async (turn) => ({
      scope: current.getStore(),
      share: turn.share(10),
      // Never less than one place, however many scopes there are.
      smallest: turn.share(2),
    }));
    assert.deepEqual(seen, [
      { scope: "a", share: 3, smallest: 1 },
      { scope: "b", share: 3, smallest: 1 },
      { scope: "c", share: 3, smallest: 1 },
    ]);

    // What is gathered in a scope is finished in it, whoever writes it.
    const gathered = [
      current.run("a", () => ({ id: 1, scope: captureBackgroundScope() })),
      current.run("b", () => ({ id: 2, scope: captureBackgroundScope() })),
      current.run("a", () => ({ id: 3, scope: captureBackgroundScope() })),
    ];
    const written = current.run("b", () =>
      groupByScope(gathered).map(({ scope: kept, entries }) =>
        kept.run(() => ({
          scope: current.getStore(),
          ids: entries.map((entry) => entry.id),
        })),
      ),
    );
    assert.deepEqual(written, [
      { scope: "a", ids: [1, 3] },
      { scope: "b", ids: [2] },
    ]);

    // What the whole process keeps is made outside every scope.
    assert.equal(
      current.run("a", () => runDetached(() => current.getStore())),
      undefined,
    );
  } finally {
    setBackgroundWorkHooks({});
  }
});

/**
 * Anything that reaches the database outside a request must go through the
 * helpers of background-work.ts (a job once inside each scope, a buffer
 * written inside the scope it was gathered in, a timer made outside every
 * scope). A deployment that keeps several sets of rows in one database
 * depends on it: a timer made inside a request keeps that request's scope
 * for ever, and a job that runs across all scopes lets one decide for all.
 *
 * So every source file with a timer or a LISTEN handler either uses those
 * helpers or is named here with the reason it needs none. A new file with a
 * timer fails this test until someone has looked at what its timer reaches.
 */
const NO_DATABASE_BEHIND_ITS_TIMER: Record<string, string> = {
  "apps/api/src/cli/import-youtube.ts": "a script run by hand, one process",
  "apps/api/src/jobs/notification-worker.ts":
    "its loop calls the notification processor, which visits each scope",
  "apps/api/src/lib/media-tools/process.ts": "a child process's timeout",
  "apps/api/src/modules/chat/realtime/presence.ts":
    "its beat asks the hub for the people of each scope and writes inside it",
  "apps/api/src/modules/chat/realtime/update-coalescer.ts":
    "publishes one message's update for the request that sent it; a message is one scope's",
  "apps/api/src/modules/links/links.service.ts":
    "a second purge of the edge cache: an HTTP call, no database",
  "apps/api/src/modules/media/master-manifest-cache.ts":
    "a time limit on a storage read",
  "apps/api/src/modules/media/media.controller.ts":
    "a pause inside one request's own stream",
  "apps/api/src/modules/media/storyboard-presence-cache.ts":
    "a time limit on a storage read",
  "apps/api/src/modules/media/youtube-import/source/http.ts":
    "a time limit on an HTTP call",
  "packages/api-core/src/cache/bus.ts":
    "LISTEN for cache invalidations: it drops entries, and reads nothing",
  "packages/api-core/src/capacity.ts": "samples CPU and event-loop delay",
  "packages/api-core/src/factory.ts": "a test-only response delay",
  "packages/api-core/src/load-shedding.ts": "samples event-loop delay",
  "packages/api-core/src/server.ts": "waits for open responses at shutdown",
  "packages/database/src/routing.ts":
    "asks the read copy how far behind it is: no table of any scope",
  "packages/services/src/course-static-pages/course-static-page-refresh.service.ts":
    "calls the page builder over HTTP; no database",
  "packages/services/src/video/distributed.dispatcher.ts":
    "a time limit on an HTTP call",
  "packages/storage/src/index.ts": "a pause between storage retries",
  "packages/config/src/index.ts": "no timer: the word is in a setting's text",
};

const TIMER =
  /\bset(?:Interval|Timeout|Immediate)\(|\.on\(\s*"notification"|[`"']LISTEN\s/u;
const HELPER =
  /\b(?:runBackgroundScopes|captureBackgroundScope|runDetached|runBackgroundPass|runBackgroundItem|watchScopeClosed)\b/u;

function sourceFiles(directory: string, found: string[] = []): string[] {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "migrations") continue;
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) sourceFiles(full, found);
    else if (/\.ts$/u.test(entry.name) && !/\.test\.ts$/u.test(entry.name)) {
      found.push(full);
    }
  }
  return found;
}

await test("every timer and LISTEN handler goes through the background helpers, or is known to reach no database", () => {
  const root = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../../../..",
  );
  const roots = [
    "apps/api/src",
    "packages/api-core/src",
    "packages/config/src",
    "packages/database/src",
    "packages/services/src",
    "packages/storage/src",
  ];
  const unknown: string[] = [];
  const withTimers = new Set<string>();
  for (const directory of roots) {
    for (const file of sourceFiles(path.join(root, directory))) {
      const text = fs.readFileSync(file, "utf8");
      if (!TIMER.test(text)) continue;
      const name = path.relative(root, file).split(path.sep).join("/");
      withTimers.add(name);
      if (HELPER.test(text)) continue;
      if (!(name in NO_DATABASE_BEHIND_ITS_TIMER)) unknown.push(name);
    }
  }
  assert.deepEqual(
    unknown,
    [],
    "These files have a timer or a LISTEN handler and do not use the helpers of background-work.ts. Use them, or add the file to NO_DATABASE_BEHIND_ITS_TIMER with the reason.",
  );
  const gone = Object.keys(NO_DATABASE_BEHIND_ITS_TIMER).filter(
    (name) => !withTimers.has(name) && name !== "packages/config/src/index.ts",
  );
  assert.deepEqual(gone, [], "Listed, but no longer has a timer: remove it.");
});
