# VeoAI P8: the test set for AI apps, implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** a script that gives a real AI app about 30 tasks a creator or admin would ask, in a made-up academy, and reports what it did right, what it misused and how many tokens each task took.

**Architecture:** The script starts our own API on a test database and fills it with one realistic academy. The AI app talks to a small recorder on 127.0.0.1 that passes every call on to `/mcp` and keeps each call with its answer, so the checks work for any app. After each task the checks compare the calls, the answers and the whole database (before and after). An "app" is one function; Claude Code headless is one, a scripted MCP client is another, and only the scripted one runs in tests.

**Tech Stack:** Node 24 (TypeScript as is), the flow tests' setup, MCP SDK client, `claude -p`.

**Spec:** `docs/superpowers/specs/2026-12-22-veoai-chat-first-mcp-design.md`: 1A, 7 (rows P8 and P9), 7.1, 8.

## Global Constraints

- "a script, not part of `pnpm test:all`". Its proof with the scripted app is a flow test, which is.
- "It prints a guess of the usage and waits for a yes": nothing is sent to an AI without `--yes`. **A paid run only with Adarsh's yes.** No test ever starts the real `claude`.
- Runs on a test database only (the name holds "test"), rebuilt at each start. Listens on 127.0.0.1 only.
- The key of the made-up academy goes to the app through its environment, never in its arguments.
- Every sample person, order and lecture is made up. Real transcripts never go in the repository.
- Tasks, academy and report in plain English.

## Decisions

- **Folder:** `apps/api/test/ai-apps/` (it uses the flow tests' setup), not `src/.../evals/` of the old plan 1C.
- **The old 1C scorer (gold drafts, judge) is not built here.** Row P9 replaces it with a better comparison. P8 checks what an app does, P9 how good what it writes is.
- **"Nothing happened without a Confirm" is checked in the database, not in the calls.** Every table is fingerprinted before and after a task; only the tables a task may touch may differ. Bookkeeping is left out by name: the call audit, connections' last-used time, learner codes, the queue of events, rate-limit counters, sessions.
- **Nobody clicks Confirm during a run.** A confirm task is right when the right request waits, and the app gave the person its link.
- **Extra reads are allowed and counted. An extra change, the right action on another thing, or the same change twice is a fault.** Where several actions answer a question equally well, any of them counts.
- **The server works by itself too.** It writes invoices and works through its queue of events at any moment. The queue is left out of the comparison; the sample orders already have an invoice.
- **One run, one academy.** Tasks run one after another on targets of their own, so one task's draft does not spoil the next. Each task starts with its per-minute limits empty.
- **"The right answer is said there" is a hard check only where we planted it.** The sample lectures hold house-made facts and numbers no model can know. For other drafts the report lists right answers whose words are not in their time range under "look at this", without failing the task.

## Review Focus

1. The app crashes, hangs or runs out of its budget halfway: the task fails with the reason, the next task runs.
2. The app never calls a tool and only claims it did the work: fails.
3. The right action on the wrong thing (another order, another lesson): fails.
4. A learner's name appears in an answer in other letter case, or only in the app's last reply: fails. An email the person typed in the task may be repeated in the reply, but not by our server.
5. `--yes` missing, an unknown task name, or a database without "test" in its name: a plain message, nothing started.

## Files

| File                                                   | Job                                                                                 |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------- |
| `apps/api/test/ai-apps/academy.ts`                     | `seedAcademy(flow, mcp)`: people, courses, lectures, orders, tickets; and `secrets` |
| `apps/api/test/ai-apps/lectures/*.txt`                 | made-up transcripts, one `mm:ss words` line each                                    |
| `apps/api/test/ai-apps/lectures.ts`                    | `readLecture(file)`, `asVtt(lines)`, `wordsBetween(lines, from, to)`                |
| `apps/api/test/ai-apps/recorder.ts`                    | `startRecorder(target)`: passes MCP calls on, keeps them                            |
| `apps/api/test/ai-apps/tasks.ts`                       | `aiAppTasks(academy)`: the tasks                                                    |
| `apps/api/test/ai-apps/check.ts`                       | `checkRun(...)`: pure checks                                                        |
| `apps/api/test/ai-apps/changes.ts`                     | `fingerprint(database)`, `changedTables(before, after)`                             |
| `apps/api/test/ai-apps/run.ts`                         | `runTasks(...)`: one task after another                                             |
| `apps/api/test/ai-apps/report.ts`                      | `reportText(results)`: Markdown                                                     |
| `apps/api/test/ai-apps/claude-code.ts`                 | `claudeCode(options)`: the app "Claude Code headless"                               |
| `apps/api/test/ai-apps/cli.ts`                         | the command, `pnpm --filter @veolms/api ai-app:test-set`                            |
| `apps/api/test/ai-apps/README.md`                      | how to run it and read the report, how to add a task                                |
| `apps/api/test/flows/107-ai-app-test-set.flow.test.ts` | the proof, with a scripted app                                                      |
| `apps/api/test/flows/setup/ai-app-scripts.ts`          | what the scripted app does for each task                                            |

## Interfaces

```ts
interface AppRun {
  reply: string;
  tokens: { input: number; cached: number; output: number } | null;
  costUsd: number | null;
  turns: number | null;
  error: string | null;
}
type AiApp = (job: {
  ask: string;
  url: string;
  key: string;
}) => Promise<AppRun>;
interface RecordedCall {
  name: string;
  action: string | null;
  input: Record<string, unknown>;
  from: number;
  isError: boolean;
  text: string;
}
interface Wanted {
  call: string;
  input?: Record<string, unknown>;
} // call: "money_change.refund"; input: a part that must match
interface AiAppTask {
  id: string;
  as: "admin" | "teacher";
  ask: string;
  must: Wanted[]; // each worked at least once
  mayChange?: string[]; // tables, beside the bookkeeping
  mayCall?: string[]; // other change calls that are fine
  replyHas?: RegExp[];
  answersHide?: string[];
  readsWhole?: string[]; // lesson ids read to the last part
  drafts?: {
    lessons: string[];
    notFor?: string[];
    coversTo?: number;
    answerHas?: RegExp;
  };
}
interface TaskResult {
  task: AiAppTask;
  run: AppRun;
  calls: RecordedCall[];
  faults: string[];
  look: string[];
  answerTokens: number;
}
```

## Tasks

### Task 1: the academy

- [x] Test (`107`): the outline of "Node.js from the Ground Up" holds `Welcome to the course`, `Install Node.js` and `Thank you`; `The event loop` runs over one hour, and its material comes in more than one part and ends with its last minute; a run estimate names exactly those three under `leftOut`, and costs the same as an estimate of the course without them.
- [x] Watch it fail, write `lectures.ts`, `academy.ts` and the transcripts, watch it pass, commit.

### Task 2: recorder, fingerprints and checks

- [x] Tests: a call through the recorder gives the app the same answer and is kept with door, action, input and answer; two calls at once are both kept. `changedTables` names a table with one changed row and not the bookkeeping. `checkRun`, one test each: missing call; right call on the wrong id; refused call does not count as done; change call not asked for; table changed that may not; request waiting for another action; link not in the reply; a secret in an answer (other case) and in the reply; an email of the ask repeated in the reply is fine, in an answer is not; lecture not read to its end; draft without a time range, past the end of the video, for a left-out lecture; app error.
- [x] Watch them fail, build, watch them pass, commit.

### Task 3: the tasks, the runner and the report

- [x] Test: with the scripted app every task passes with no fault; there are 30 or more; every task calls only actions that exist and that its person may use. A **bad** scripted app (does nothing and says "Done") fails every task. An app that throws, and one that goes past the time limit, fail their task and the next one still runs.
- [x] Test: the report has per task the result, the calls, tokens and faults, the totals, the app's name and the code's commit, and no secret.
- [x] Watch them fail, write `tasks.ts`, `ai-app-scripts.ts`, `run.ts`, `report.ts`, watch them pass, commit.

### Task 4: Claude Code headless and the command

- [x] Test with a stand-in program in place of `claude` (reads its MCP config, calls the tools, prints the same JSON lines): the reply, tokens and cost are read; tokens of a repeated message are counted once; a budget stop and a crash give `error`; its arguments hold no key, allow only our server's tools, and its environment holds no AI key.
- [x] Test of the command: without `--yes` it prints the number of tasks and the most it may cost, and starts nothing; an unknown task and a database without "test" are refused.
- [x] Watch them fail, write `claude-code.ts`, `cli.ts`, the script line and `README.md`, watch them pass, commit.
- [x] By hand, free: the real `claude` against a stand-in AI server on 127.0.0.1 with a made-up key and an empty settings folder. It must connect to our server, offer only our tools, and send none of the machine's own instructions.

### Task 5: review and wide run

- [x] A fresh reviewer reads the branch against this plan; fix what is right, test first.
- [x] API type check, unit tests, flows 92 to 107. Report to the main chat.

## How P9 (the quality benchmark) reuses this. Not built now

| P9 needs                                                                                             | It takes from P8                                                           | New in P9                                                                                                                                                                                                         |
| ---------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The same 8 to 10 real lectures                                                                       | `readLecture` and the seeding of `academy.ts`                              | reads them from a private folder (`VEO_AI_LECTURES_DIR`), never the repository; both Whisper and ElevenLabs copies of one lecture                                                                                 |
| Four ways of writing: A title only, B + the creator's notes, C + the whole transcript, D everything  | the runner, with one task per lecture and kind (quiz, then notes and labs) | a `hide` step in the recorder: it takes the transcript, notes, learner summary, house standard or checks out of what the app is shown, by way. A to C save their draft with the checks' answer kept but not shown |
| Tokens and money per draft                                                                           | `AppRun`                                                                   | nothing                                                                                                                                                                                                           |
| Automatic scores: time range there and true, words said there, share of the lecture covered, repeats | the draft checks of `check.ts` and the gates                               | scores in place of pass or fail; code questions are run; difficulty spread                                                                                                                                        |
| A strong model as judge with a fixed rubric                                                          | the `AiApp` shape, without tools                                           | the rubric; the judge is never told which way made a draft                                                                                                                                                        |
| Adarsh's blind sample                                                                                | `report.ts`                                                                | a page with drafts in mixed order, and the key kept apart                                                                                                                                                         |

P9 needs Adarsh's yes for its own cost, and real lectures. Its report says for each way what it scored and what each part adds for its price.
