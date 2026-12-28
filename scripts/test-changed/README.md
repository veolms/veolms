# pnpm test:changed

Runs only the tests your change can break, and prints a short result.

Use it after each fix in a fix round. Run `pnpm test:all` once before pushing to `dev`:
the full run is still the safety net.

## What it does

1. **Finds what changed.** Everything since your branch left `origin/dev`: commits,
   unsaved edits and new files.
2. **Picks the tests.**
   - A changed test file runs itself.
   - **Unit tests:** a unit test runs when it uses the changed file, directly or through
     other files. This covers the API, the packages, the web app and the VS Code extension.
   - **API flow tests:** a flow test runs when it calls an address of an API module that
     the change reaches.
     - A change inside a module reaches that module.
     - A shared helper reaches every module that uses it.
     - A change to code the whole API uses (like `apps/api/src/app.ts`) runs every flow
       test.
   - **Browser journeys:** they run from the hand-written rules in `rules.json`, one rule
     per part of the web app.
   - Tests that failed in the last run always run again.
3. **Runs them** with the repo's own commands. Unit tests run first, then flows, then
   journeys. Full logs go to `.tmp/test-changed/<time>/logs/`.
   A group that prints nothing for 15 minutes is stopped and reported as hung; all its
   tests run again next time. Ctrl+C stops everything the run started.
4. **Prints a few lines.** There is one PASS or FAIL line per group. Each failure shows
   the file and line, the first lines of the error, and its log.

Some changes run everything: the lockfile, any `package.json`, `tsconfig` files, shared
config, database migrations and schema, test setup, and this tool itself. The full list
is `runAll` in `rules.json`.

Docs, reports and other `.md` files need no tests (`noTests` in `rules.json`).

## Options

| Option         | What it does                                                        |
| -------------- | ------------------------------------------------------------------- |
| `--plan`       | Show what would run and why, without running anything.              |
| `--failed`     | Run only the tests that failed last time.                           |
| `--all`        | Run everything.                                                     |
| `--base <ref>` | Compare with another commit instead of where the branch left `dev`. |

Every run writes `plan.md`: each chosen test and the reason it was chosen. A run that
runs tests also writes `report.json` for scripts; `--plan` runs nothing, so it writes
no report. Each run gets its own folder under `.tmp/test-changed/`.

The latest `report.json` and `last.json` are also written atomically to the runner state
folder (`.tmp/test-changed/` by default, or `TEST_CHANGED_TMP_DIR`). `last.json` updates
take a short local lock so concurrent runs do not lose each other's saved failures.
Corrupted state is reported and rebuilt instead of stopping the run. Reports, plans and
state use temporary-file-and-rename writes, so an interrupted run does not leave
half-written JSON; logs are append-only and cut-off child result files are tolerated.

## CI and cancellation

`CI=true` (or `1`) is recorded in `report.json`; output is the same short summary and
diagnostics go to stderr with a `test:changed:` prefix. Exit codes are deterministic:
`0` success or `--plan`, `1` tests failed, `2` runner/config/filesystem/report error,
and `130` when stopped by a signal. `TEST_CHANGED_TMP_DIR` can point at a predictable
artifact folder in CI. Cancellation is non-interactive: Ctrl+C/SIGTERM asks every child
process tree to stop, then forces leftovers after the grace period; on Windows system
tools are invoked directly without POSIX signals. A second signal forces immediately.
The runner does not delete files outside its own run/state paths.

## Checking selection for false negatives

`pnpm test:changed:verify` compares what `test:changed` would select with a conservative
"could be relevant" full test set and prints every omitted test as a false negative. It
never runs tests and does not update `last.json` or reports from normal runs. Use
`--base <ref>`, `--all`, `--failed`, `--against=all|relevant`, `--json`, and
`--report <file>` as needed. `--all` and a missing base compare against every discovered
test; `--failed` checks that every known last failure is selected again. Exit code `0`
means no false negatives, `1` means at least one was reported, and `2` is a
runner/config error.

## Database safety for covered tests

Flow, browser-journey and manual-check database preparation all use the shared guard in
`apps/api/test/flows/setup/database-safety.ts`. It rejects malformed or missing URLs,
production-like environments/hosts/names (independently of `NODE_ENV`), maintenance
database names, and names that do not contain `test`. Errors never include connection
URLs or credentials.

## The notes at the end

- **Used by the whole API, ran all flow tests:** the change reaches code every API
  request goes through, so every flow test ran.
- **Not covered by any browser test:** no journey rule covers this web file. Shared web
  code (components, lib, shell, routes) is like this on purpose. Check it by hand, or add
  a rule when a journey does cover it.

## Adding a journey rule

Add an entry to `areas` in `rules.json`:

```json
{
  "name": "chat",
  "paths": ["apps/web/src/chat/**"],
  "flows": [],
  "journeys": ["apps/web/tests/journeys/16-chat-mentions.spec.ts"]
}
```

`flows` can stay empty: flow tests are found by themselves. When the full run before a
push catches something `test:changed` missed, add the rule that would have caught it.

## The tool's own tests

```sh
node --test --test-concurrency=1 "scripts/test-changed/*.test.mjs"
```
