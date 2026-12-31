# pnpm test:changed

Runs only the tests your change can break, and prints a short result.

Use it after each fix in a fix round. GitHub does the same on every pull request, and runs
everything each night: the full run is still the safety net.

## On GitHub

`.github/workflows/tests.yml` makes the plan (`--plan --machines <file>`), then starts one
machine for each part of it, and each runs its own files with `run-files.mjs`.
`machines.mjs` shares the files out by how long each takes (`seconds.json`), so all
machines finish at about the same time. A new test file counts as an average one; when one
machine takes much longer than the others, correct the numbers in `seconds.json`.

On a failure, open the run's summary for the error, and its artifacts for the logs, the
recording and the trace. The `plan` artifact says why each test was chosen.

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
     per part of the web app. A web file no rule covers runs the short set instead
     (`sharedWeb` in `rules.json`: signing in, watching lessons, progress, the staff list).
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

## The notes at the end

- **Used by the whole API, ran all flow tests:** the change reaches code every API
  request goes through, so every flow test ran.
- **Not covered by any browser test:** no journey rule covers this web file, so only the
  short set ran. Shared web code (components, lib, shell, routes) is like this on purpose.
  Check the change itself by hand, or add a rule when a journey does cover it.
- The journeys use the development server. What the build does after bundling
  (`apps/web/scripts/*.mjs`) is not tested by them, also when a rule picks them.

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

`flows` can stay empty: flow tests are found by themselves. When the night's full run
catches something `test:changed` missed, add the rule that would have caught it.

## The tool's own tests

```sh
node --test --test-concurrency=1 "scripts/test-changed/*.test.mjs"
```
