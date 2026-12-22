# VeoLMS Changed-File Test Runner — Independent Verification Report

- **Branch:** `feat/efficient-test-runner`
- **HEAD:** merge `e37923847` of `upstream/dev` (`04f8a0045`) into the feature branch
- **Date:** 2026-12-21
- **Status:** verification + approved fixes + CodeRabbit findings resolved + upstream/dev integrated. No push, no PR yet.

---

## 1. Git state

| Item                   | State                                                                                           |
| ---------------------- | ----------------------------------------------------------------------------------------------- |
| Current branch         | `feat/efficient-test-runner`                                                                    |
| Feature commit         | `6ab3e93ac` — `feat(verification): add TypeScript changed-file test runner`                     |
| Merge commit           | `e37923847` — `Merge remote-tracking branch 'upstream/dev' into feat/efficient-test-runner`     |
| `upstream/dev` fetched | `04f8a00459b812d32e36ce036966740a9bcea645` (branch was 12 behind before merge; merge was clean) |
| Staged / unstaged      | none                                                                                            |
| Untracked              | none (implementation is now committed)                                                          |
| Working tree           | clean                                                                                           |

## 2. Files inspected

- `run-changed-tests.ts` (4609 lines) — runner.
- `run-changed-tests.test.ts` (≈ 3130 lines, 40 tests).
- `runner.ts` (legacy, unmodified — preserved pending decision).
- `changed-tests.config.json`, `tsconfig.json`.
- `apps/api/test/flows/setup/prepare-database.ts`, `flow-database.ts`, `flow-env.ts` (for the F6 database-prep question).
- Root `package.json`, `tsconfig.base.json`, `.github/workflows/*`, docs, other packages for references.

## 3. Import/export audit

- The 9 exports of `run-changed-tests.ts` (`analyzeOutput`, `buildPlan`, `collectFeatureBranchInventory`, `collectInventory`, `expandTemplate`, `globToRegExp`, `loadConfig`, `matchesGlob`, `normalizeFailurePath`) have **0 external import sites** anywhere in the repo (re-verified after the merge and fixes). Only the self test imports 8 of them; `globToRegExp` has no import consumer at all but is kept (D3 decision below).
- `runner.ts` has **no `export` statements**; it is referenced by nothing outside `scripts/verification/`.
- No barrel files, dynamic imports, side-effect imports, or type-only imports of these symbols. No circular dependencies.

### D3 — `globToRegExp` decision

`globToRegExp` is only used internally (via `matchesGlob`). It is a pure, deterministic, cache-backed function with its own unit coverage. Recommendation: **keep it exported** — a stable low-level utility. No action taken.

## 4. CodeRabbit committed-review findings (pre-push) — all verified and resolved

A local `coderabbit review --agent --committed --base upstream/dev --fresh` surfaced 6 findings. Each was verified against the code before touching anything.

| #   | Severity | Verdict          | Resolution                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| --- | -------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| F1  | minor    | **Valid**        | SIGTERM fixture awaited a never-resolving promise with no active handle, so Node's test harness could cancel it and the runner could exit `1` instead of `143`. Fixture now uses a bounded 30 s timer (matching the SIGINT fixture); test passes with the fix and the exit-143 path is asserted.                                                                                                                                                                                                                                                                                                                   |
| F2  | minor    | **Valid**        | `batchOnlyFailures` collected _every_ failed batch, then `printSummary`/markdown claimed "each passed alone". Now filtered to `batchOnly === true`; attempts remain in `execution.batchResults`, exit policy still uses every failed attempt. Regression test (`batch whose member also fails...`) fails without the filter.                                                                                                                                                                                                                                                                                       |
| F3  | minor    | **Valid**        | `{path}` substitution echo'd glob metachars from real filenames, so `src/a[1].test.mjs` was compiled as a glob and could be silently skipped. Substituted template values are now escaped (`escapeGlobMeta`) while template-authored wildcards stay active; `translateGlobSegment` honors the escapes. Two regression tests (unit + integration) fail without the fix.                                                                                                                                                                                                                                             |
| F4  | major    | **Valid**        | Quarantine reclaim protocol moved the _current_ canonical lock file by name after only a stale-content check on an earlier read, so a live replacement lock could be displaced and the freed path claimed by a third contender. Reclaim now capture-then-verify via an atomic **hard link** (canonical name stays occupied until content and dev/ino match the verified stale file), so a free canonical path is never exposed to an unverified live owner. Cross-process reclaim race test asserts no `.reclaim.*` orphans survive.                                                                               |
| F5  | major    | **Valid**        | Termination was short-circuited when the leader's `exitCode`/`signalCode` was set, but Node's `close` waits for the stdio streams; a grandchild holding the pipe kept the task from settling, blocking lock release and the final report. `requestTaskTermination` and the SIGKILL escalation no longer key off the leader's exit status — they keep signalling the process group (by pgid) until the task settles. Deterministic regression test (`a run terminates the pipe-holding task even after its leader exits`) hangs and fails on the pre-fix guard (25 s SIGKILL guard), passes in ~1.3 s with the fix. |
| F6  | question | **Not a defect** | Asked whether another invocation's `prepare-database.ts` could invalidate a completed setup between setup and its tests. Verified `rebuildTestDatabase` drops/recreates the flow DB under the `docker-postgres` resource lock, which the api-flows/browser runners also hold for their test tasks, so no prepare can interleave _mid-test_; a prepare landing between invocations rebuilds identical state. No code change; documented.                                                                                                                                                                            |

## 5. Earlier confirmed defects (D1–D7) — status

| #   | Defect                                                                                             | Severity | Status                                                                                                                   |
| --- | -------------------------------------------------------------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------ |
| D1  | `printSummary` printed `Timeout: <ms>` on any failure (`failure.timeoutMs` always truthy)          | High     | **Fixed** — gated on `failure.timedOut`                                                                                  |
| D2  | 5 TypeScript errors (`Map` inference → `.status` on `unknown`)                                     | High     | **Fixed** — explicit `Map<string, AnyRecord>` + typed race narrowing; `tsc` exit 0                                       |
| D3  | `globToRegExp` unused export                                                                       | Low/Info | Investigated; retained (see §3)                                                                                          |
| D4  | legacy `runner.ts` duplicate/unwired                                                               | High     | **Preserved** (per instruction)                                                                                          |
| D5  | Missing regression tests                                                                           | Medium   | **Fixed** — added tests (see below)                                                                                      |
| D6  | Weak lock assertions (log-adjacency only), order-dependent held-lock fixture, unbounded raw spawns | Medium   | **Fixed** — timestamp non-overlap assertions, deterministic barrier test, `mkdir` before lock write, 30 s SIGKILL guards |
| D7  | `/proc` zombie fallback edge                                                                       | Low/Info | Investigated; helper already falls back to `process.kill(pid,0)` — no change                                             |

## 6. Test suite (40 tests)

Existing + D5/D6 additions, plus new regressions for the CodeRabbit findings (F2, F3, F4, F5). New tests for the review findings:

1. `substituted template values stay literal while template wildcards stay active` (F3).
2. `a changed test file whose name contains glob metacharacters is selected and run` (F3).
3. `a batch whose member also fails is kept but never misreported as batch-only` (F2).
4. `stale-lock reclamation leaves no reclaim orphans after a cross-process race` (F4).
5. `a run terminates the pipe-holding task even after its leader exits` (F5).

Each of F2/F3/F5 was confirmed to **fail without its fix** (revert → red, restore → green). F4's protocol change is guarded by the cross-process orphan assertion plus the stale-lock stress re-run.

## 7. Validation results (post-fix, post-merge)

| Command                                                                                                           | Result                                                               |
| ----------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `node --test scripts/verification/run-changed-tests.test.ts`                                                      | **Passed — 40/40** (3 consecutive clean runs)                        |
| `tsc -p scripts/verification/tsconfig.json --noEmit`                                                              | **Passed (exit 0)**                                                  |
| `pnpm exec eslint run-changed-tests.ts run-changed-tests.test.ts runner.ts`                                       | **Passed (exit 0)**                                                  |
| `pnpm exec prettier --check` (scripts files)                                                                      | **Passed**                                                           |
| `node -e 'JSON.parse(require("node:fs").readFileSync("scripts/verification/changed-tests.config.json", "utf8"))'` | **Passed**                                                           |
| Concurrency stress (6 tasks, limit 3)                                                                             | **Passed — peak concurrent 3**                                       |
| Simultaneous stale-lock recovery (2 processes)                                                                    | **Passed — exit 0,0**                                                |
| `--plan` on real repo                                                                                             | **Passed — 0.19 s, ≈ 93 MB RSS**                                     |
| Import/export external-consumer scan                                                                              | **0 external imports**                                               |
| CodeRabbit `--agent --committed --base upstream/dev --fresh`                                                      | Completed; 6 findings verified; valid ones fixed + regression-tested |

Earlier stress/regressions already passed and are unaffected by these changes: large-inventory plan, special/unicode filenames, empty repo, unknown base, detached HEAD, merge-conflict (UU), staged+unstaged, invalid/missing config, malicious `$(...)` test string, SIGTERM tree reap, 8 MB output, malformed TAP/bytes, report-write failure.

Checks that could not run: package-level `test:flows`/`test:browser` (require Docker Postgres — out of scope). Nothing else skipped; win32-only paths remain covered by the platform guard used across the suite.

## 8. Merge / integration notes

- `git fetch upstream dev` brought `upstream/dev` `2cd8aa256..04f8a0045` (feature branch was 12 behind; 0 ahead of upstream/dev at fetch time).
- `git merge --no-ff upstream/dev` completed **without conflicts** (9 files touched by upstream; nothing in `scripts/verification/`). All feature work preserved; post-merge validation above is on the merged tree.
- The implementation was committed as `6ab3e93ac` before the merge (six files under `scripts/verification/`; no application code).

## 9. Remaining risks

- Legacy `runner.ts` still duplicates process-management logic; deletion requires a separate decision (deferred).
- The suite spawns many real `pnpm`/`node` processes; runtime ≈ 75–95 s. Acceptable for a developer tool.
- F4's reclaim still has the inherent POSIX microsecond window between the inode verification and `unlink`; the wide free-path window is closed. Stress + orphan-assertion guard it.
