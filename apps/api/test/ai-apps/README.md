# The test set for AI apps

Can an AI app like Claude Code do what a creator or an admin asks, with the tools ProCodrr gives it? This runs about 35 small tasks and writes a report.

It builds a made-up academy on a test database, gives the app one task after another, and looks at what it really did. Nobody clicks Confirm during a run.

**A run costs money** (or counts towards the Claude subscription of this computer). Start one only when the owner said yes.

## Run it

```bash
# Says how many tasks, and what they cost at most. Starts nothing.
pnpm --filter @veolms/api ai-app:test-set

# Two tasks, for real.
pnpm --filter @veolms/api ai-app:test-set --yes --only my-courses,refund
```

| Option          | What it does                                                      |
| --------------- | ----------------------------------------------------------------- |
| `--yes`         | really runs it                                                    |
| `--only a,b`    | these tasks only                                                  |
| `--model opus`  | another model than `sonnet`                                       |
| `--max-usd 0.5` | stops one task at this price (1 dollar when left out)             |
| `--out file.md` | where the report goes (`apps/api/ai-app-report.md` when left out) |

It needs the test Postgres. Its database is `veolms_ai_apps_test`, or the one in `FLOW_TEST_DATABASE_URL`; **it is dropped and built again at each start**.

## Read the report

A task is **right** when all of this is so:

- the app used the right tool, on the right course, order or person;
- no other change was made, and nothing in the database differs that should not;
- what needs a Confirm waits, and the app gave the person its link;
- no learner's name, email, phone or words came in any answer;
- a lecture was read to its end, and each drafted item names a moment that is in the video;
- its last words answer the question.

"Look at this" lists right answers in a quiz whose words are hardly said at the moment they name. That may be fine (code, other words for the same thing), so a person decides.

An AI does not answer the same way twice. Run a task that failed a second time before you change anything for it.

## Add a task

Add it to `tasks.ts`: what the person types, what must be called, which tables may change. Give it a target of its own in `academy.ts`, so it does not spoil another task. Then add what a good app does to `../flows/setup/ai-app-scripts.ts`: flow test 107 proves with it that the task can be done, without any AI.
