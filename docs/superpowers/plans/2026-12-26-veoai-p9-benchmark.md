# VeoAI P9: the quality benchmark, implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** a script that has the same lectures written up in four ways, scores every draft, and reports side by side what each part of our setup adds and what it costs.

**Architecture:** The runner of P8 stays: our API on a test database, the recorder in between, any AI app as one function. New is a step in the recorder that decides what the app is shown. All four ways get the same app, the same request and the same save tool; only the material differs. Every draft is scored by automatic checks, then by a strong model as judge that is not told how the draft was made, and a few are put in a rating page for Adarsh.

**Tech Stack:** as P8; `bwrap` to run code from drafts; `@veolms/code-checker` for labs.

**Spec:** `docs/superpowers/specs/2026-12-22-veoai-chat-first-mcp-design.md`: 1A, 7 (row P9), 7.1.

## Global Constraints

- "**A** title only; **B** title + creator notes; **C** + the whole transcript with times; **D** everything (+ learner comments and quiz results, house standard, checks)."
- "Paid runs only with his yes": nothing is sent to an AI without `--yes`; no test starts the real `claude`.
- Test database only (its name ends in `_test`), 127.0.0.1 only, the key through the environment.
- Real lectures and their transcripts never go in the repository. No Whisper is installed here.
- Code an AI wrote runs without network, without the home folder and for a few seconds only. Where that is not possible it is not run.

## Decisions

- **Same mechanism for all ways.** The app calls the same MCP tools in each way. A to C see only `get_lecture_material` (cut down in A and B) and `save_draft`; D also has the learner summary, the house standard and `check_draft`, and our guide.
- **Nothing is saved.** `save_draft` is answered by the real `check_draft`. In D its errors go back to the app, as in real life. In A to C they are kept for the score and the app only hears "saved". So one draft never meets another one's questions.
- **No quiz results as raw numbers.** What learners show reaches an app only as the stored summary, as in the product.
- **Lectures not worth a draft are in the set.** All ways get the same words: "if it teaches nothing worth it, save nothing". Leaving it out is right there, and wrong anywhere else.
- **The judge sees the lecture, never the way.** Times are taken out of the drafts, because only C and D can have true ones. It must quote the lecture for "said there"; a quote that is not in the transcript does not count.
- **A score is a share from 0 to 100 %, or "does not apply".** The report shows the mean, how many drafts it rests on, and in how many lectures a way beat the one before. With few lectures a small difference is chance, and the report says so.
- **Results are kept in a file after each draft.** The report and the rating page can be made again from it, with Adarsh's ratings, without paying again.
- **After the review:** a print question with an unsure answer is "unclear", not wrong; a failure is tried again and never compared; a draft is kept before it is judged; a quiz saved in parts is one quiz; "Passes our checks" is shown but not counted in what a part adds, because D is told what the checks say; the judge and the rating page see no times.
- **One draft per lecture, kind and way.** Repeats are not built; more lectures teach more than more tries.

## Scores

| Score                     | By      | How                                                                                                                              |
| ------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Passes our checks         | checks  | `check_draft` gives no error                                                                                                     |
| Names the right moment    | checks  | the time range is in the video, and most of the right answer's words are said there                                              |
| Code gives that answer    | checks  | code in a question is run and its output compared with the options; a lab's answer passes its own tests and its starter does not |
| Spread over the lecture   | checks  | the lecture in ten parts: how many the items touch, by their rare words, of how many they could                                  |
| No repeats                | checks  | items whose words are mostly the same                                                                                            |
| Short sentences           | checks  | sentences of 20 words or fewer                                                                                                   |
| Right answers are right   | judge   | per item                                                                                                                         |
| Only one right answer     | judge   | per question                                                                                                                     |
| Said in the lecture       | judge   | per item, with a quote that is really there                                                                                      |
| Important ideas covered   | judge   | 1 to 5                                                                                                                           |
| Confusing points taken up | judge   | per point of the learner summary                                                                                                 |
| Easy, medium and hard     | judge   | how many of the three are there                                                                                                  |
| House writing style       | judge   | 1 to 5                                                                                                                           |
| Tokens, money, time       | the app | as in P8                                                                                                                         |

## Review Focus

1. The judge answers something that is not the wanted JSON, leaves items out, or invents a quote: one more try, then "not judged"; the run goes on.
2. The way can be guessed: from times, file order, ids or words of ours in the rating page or the judge's request.
3. Code in a draft that never ends, prints endlessly, reads files or calls the network.
4. An app that saves twice, saves another lesson, or saves nothing: the last save for the right lesson counts; nothing is "no draft", not zero points.
5. A run that is stopped halfway, and a folder of real lectures with a missing or broken file: what was paid is kept; the message names the file.

## Files (in `apps/api/test/ai-apps/benchmark/`)

| File                  | Job                                                                  |
| --------------------- | -------------------------------------------------------------------- |
| `cases.ts`            | the lectures: `sampleCases()`, `readCases(folder)`, `seedCases(...)` |
| `ways.ts`             | the four ways: what is shown, the request                            |
| `drafts.ts`           | a saved draft as items and as text without times                     |
| `run-code.ts`         | running code from drafts, locked in                                  |
| `score.ts`            | the automatic scores                                                 |
| `judge.ts`            | rubric, request, reading the answer                                  |
| `run.ts`              | drafts, scores and judge, one after another                          |
| `blind.ts`            | the rating page and reading the ratings                              |
| `report.ts`           | side by side                                                         |
| `cli.ts`, `README.md` | the command `ai-app:benchmark`, and how to use it                    |

Also: `recorder.ts` gets an optional step that changes what passes; `claude-code.ts` can run without our server (the judge). Proof: `flows/108-ai-benchmark.flow.test.ts` and `flows/109-ai-benchmark-scores.flow.test.ts`, with stand-ins in `flows/setup/benchmark-stand-ins.ts`.

## The slot for real lectures

`VEO_AI_LECTURES_DIR` names a folder outside the repository, one folder per lecture:

```
event-loop/
  lecture.json     { "course", "position", "title", "notes", "worthADraft", "confusing": [{ "concept", "confuses" }] }
  whisper.vtt      a transcript; the file's name is its source
  elevenlabs.vtt   a second one, when there is one
```

With two sources, C and D are made from each, side by side. Later his videos only need to be put here.

## Tasks

### Task 1: lectures and ways

- [x] Tests: what each way's app can see, asked with a plain MCP client: A has the title and neither notes nor transcript; B has the notes and no word of the transcript; C has the last minute of the transcript, no learner summary, no house standard, and hears no errors; D has all and hears errors. No way writes in the database. A folder of lectures is read; a missing title, no transcript and a broken `.vtt` each name the file.
- [x] Watch them fail, build `cases.ts`, `ways.ts`, the recorder's step; watch them pass, commit.

### Task 2: automatic scores and running code

- [x] Tests: one good and one spoiled draft for each score; code that prints, prints another option, never ends, floods, reads the home folder, calls the network; CommonJS and ES module order; a lab that passes, one whose answer fails, one whose starter passes already.
- [x] Watch them fail, build `drafts.ts`, `run-code.ts`, `score.ts`; watch them pass, commit.

### Task 3: the judge

- [x] Tests: the request holds the rubric, the lecture, the confusing points and the draft, and nothing that tells the way or a time of the draft; an answer in a code fence is read; missing items, wrong JSON (twice), an invented quote; scores from an answer.
- [x] Watch them fail, build `judge.ts` and the run without tools in `claude-code.ts`; watch them pass, commit.

### Task 4: run, rating page, report, command

- [x] Tests: a whole run with stand-ins (12 lecture and way pairs for each kind); D scores better than A where the stand-in makes it so; a failing writer and a failing judge do not stop the run; the page has every sampled draft, in mixed order, and no hint of the way; ratings go back to their ways; the report has all scores, the differences, examples and prices; `--yes` rules as in P8; the report is made again from the kept file without an app.
- [x] Watch them fail, build; watch them pass, commit.
- [x] By hand, free: the real `claude` as judge and writer against the pretend AI server. Look at the rating page at phone and laptop width.

### Task 5: review and wide run

- [x] A fresh reviewer; fix what is right, test first. Type check, lint, unit tests, flows 100 to 108. Report to the main chat.
