# The quality benchmark

How much better does an AI write with our setup, and what does each part of it cost? This has the same lectures written up in four ways and puts the scores side by side.

| Way | What the AI is shown                                                    |
| --- | ----------------------------------------------------------------------- |
| A   | the title only                                                          |
| B   | the title and the creator's notes                                       |
| C   | all that, and the whole transcript with times                           |
| D   | everything: also what confuses learners, the house rules and our checks |

The request and the tools to read and save are the same in all four. Nothing is saved in the academy: a draft is only checked, scored and kept in the results.

**A run costs money** (or counts towards the Claude subscription of this computer). Start one only when the owner said yes.

## Run it

```bash
# Says how many drafts, and what they cost at most. Starts nothing.
pnpm --filter @veolms/api ai-app:benchmark

# One lecture, for real.
pnpm --filter @veolms/api ai-app:benchmark --yes --only event-loop
```

| Option                  | What it does                                                              |
| ----------------------- | ------------------------------------------------------------------------- |
| `--yes`                 | really runs it                                                            |
| `--only a,b`            | these lectures only                                                       |
| `--kinds quiz,note,lab` | what is written; `quiz` when left out                                     |
| `--ways A,D`            | these ways only                                                           |
| `--model opus`          | another writer than `sonnet`                                              |
| `--judge sonnet`        | another judge than `opus`                                                 |
| `--max-usd 0.5`         | stops one draft, or one judgement, at this price (1 dollar when left out) |
| `--sample 2`            | how many lectures of each kind go on the rating page                      |
| `--out folder`          | where all of it goes (`apps/api/ai-benchmark` when left out)              |
| `--report`              | only makes the report again from the kept results: free                   |

A run that was stopped goes on where it was when it is started again with the same options. For a new run name another folder.

It needs the test Postgres. Its database is `veolms_ai_apps_test`, or the one in `FLOW_TEST_DATABASE_URL`; **it is dropped and built again at each start**. Code in drafts is run with `bwrap`, without network and without your files; where `bwrap` is missing it is not run, and that score stays empty.

## What comes out

- `report.md`: the scores side by side, what each part adds for its cost, and an example.
- `rate-these.html`: a page with a few drafts to mark, in mixed order. It does not say how a draft was made.
- `key.json`: which draft is which. **Do not show it to the person who marks.**
- `results.json`: all drafts and scores.

The person who marked the drafts copies the marks from the page. Put them in `marks.txt` in the same folder and run `--report`: they become a row of the report.

## Real lectures

Put them in a folder **outside the repository**, one folder for each lecture, and name it in `VEO_AI_LECTURES_DIR`:

```
event-loop/
  lecture.json
  whisper.vtt
  elevenlabs.vtt
```

```json
{
  "title": "The event loop",
  "notes": "What the creator wrote about it.",
  "worthADraft": true,
  "confusing": [
    {
      "concept": "process.nextTick",
      "confuses": "They think it waits for the next round."
    }
  ]
}
```

A transcript's file name says where it comes from. With two of them, C and D are made from each and stand side by side. `worthADraft` is `false` for a welcome, a setup or a goodbye: leaving those out is right.

Without that folder the made-up lectures are used. They prove that the benchmark works; they say little about real teaching.

## The scores

Some need no AI (`score.ts`); for the others a strong model reads the lecture and the draft with a fixed rubric (`judge.ts`). It is not told how a draft was made. Raise `RUBRIC_VERSION` whenever the rubric changes: scores of two rubrics do not compare.

Limits to know:

- One draft for each lecture and way. An AI does not write the same twice, so with few lectures a small difference is chance.
- The judge is an AI too. The marks of a person say whether to trust it.
- "Names the right moment" and "Spread over the lecture" compare words. They cannot see a thing said in other words.
- Labs for the browser (React, web pages) are not run.
