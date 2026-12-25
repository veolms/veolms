/** Has the lectures written up in each way, and each draft scored. */
import { sql } from "kysely";

import type { FlowApp } from "../../flows/setup/flow-app.ts";
import { takeABreak } from "../../flows/setup/flow-tool-calls.ts";
import type { AiApp, AppRun } from "../check.ts";
import { startRecorder, type RecordedCall } from "../recorder.ts";
import { runApp } from "../run.ts";
import type { Lecture } from "../lectures.ts";
import type { BenchCase, FindLecture } from "./cases.ts";
import { readDraft } from "./drafts.ts";
import { JUDGE_SCORES, judgeDraft, type Judge } from "./judge.ts";
import { checkScores, type Scores } from "./score.ts";
import { requestFor, shapeFor, type Kind, type Way } from "./ways.ts";

export interface PlannedRun {
  id: string;
  caseId: string;
  title: string;
  kind: Kind;
  way: Way;
  /** Where the transcript comes from. */
  source: string;
  worthADraft: boolean;
}

/** All that is kept of one draft; the report is made from these. */
export interface Entry extends PlannedRun {
  /** The code it was made with. */
  commit?: string;
  /** What was saved; null when nothing was. */
  input: Record<string, unknown> | null;
  run: AppRun;
  seconds: number;
  scores: Scores | null;
  faults: string[];
  /** The judge's words on it. */
  why: string | null;
  judgeError: string | null;
  judgeCostUsd: number;
}

export const plannedRuns = (
  cases: readonly BenchCase[],
  kinds: readonly Kind[],
  ways: readonly Way[],
): PlannedRun[] =>
  cases.flatMap(({ id: caseId, title, worthADraft, transcripts }) =>
    kinds.flatMap((kind) =>
      ways.flatMap((way) => {
        const sources = Object.keys(transcripts);
        // A and B do not see a transcript: one of each will do.
        return (way === "A" || way === "B" ? sources.slice(0, 1) : sources).map(
          (source) => ({
            id: `${caseId}/${kind}/${way}/${source}`,
            ...{ caseId, title, kind, way, source, worthADraft },
          }),
        );
      }),
    ),
  );

/** Kept so until its scores are there. */
export const NOT_YET = "it is not judged yet";

/** Not one that failed: that one is worth another try. */
export const isDone = (have: readonly Entry[], id: string) =>
  have.some(
    (one) => one.id === id && !one.judgeError && (one.input || !one.run.error),
  );

/**
 * What the app made of this lecture. Where our checks refused all it tried,
 * the last try: a person would have to mend that one.
 */
function draftIn(calls: RecordedCall[], kind: Kind, lessonId: string) {
  const tries = calls.filter(
    (call) =>
      call.name === "save_draft" &&
      call.action === kind &&
      call.input.lessonId === lessonId &&
      !call.isError,
  );
  const saved = tries.filter(
    (call) => (JSON.parse(call.text) as { saved?: boolean }).saved,
  );
  const last = (saved.at(-1) ?? tries.at(-1))?.input ?? null;
  if (kind !== "quiz" || saved.length < 2) return last;
  // Each save adds its questions to the quiz of the lesson.
  const all = new Map(
    saved
      .flatMap((call) => call.input.questions as { prompt: string }[])
      .map((question) => [question.prompt, question]),
  );
  return { ...last, questions: [...all.values()] };
}

export async function runBenchmark({
  flow,
  address,
  person,
  find,
  cases,
  kinds,
  ways,
  writer,
  judge,
  timeoutMs = 15 * 60_000,
  have = [],
  onDone,
}: {
  flow: FlowApp;
  address: URL;
  /** The teacher the lectures belong to. */
  person: {
    userId: string;
    key: string;
    call(
      name: string,
      args: Record<string, unknown>,
    ): Promise<{ text: string }>;
  };
  find: FindLecture;
  cases: readonly BenchCase[];
  kinds: readonly Kind[];
  ways: readonly Way[];
  writer: AiApp;
  judge: Judge;
  timeoutMs?: number;
  /** Of a run that was stopped: what is there is not paid again. */
  have?: readonly Entry[];
  /** Twice for a draft that is judged: when it is made, and when it is scored. */
  onDone?: (entry: Entry) => Promise<void>;
}): Promise<Entry[]> {
  const entries: Entry[] = [];
  let failures = 0;
  for (const planned of plannedRuns(cases, kinds, ways)) {
    if (isDone(have, planned.id)) continue;
    // Out of money, or not signed in: the rest would fail as well.
    if (failures === 2) break;
    const { caseId, source, worthADraft } = planned;
    const one = cases.find((lecture) => lecture.id === caseId)!;
    const kept = have.find((entry) => entry.id === planned.id && entry.input);
    const entry = kept ? structuredClone(kept) : await write(planned);
    entries.push(entry);
    await onDone?.(entry);
    if (entry.input && worthADraft) {
      await score(entry, one, one.transcripts[source]!);
      await onDone?.(entry);
    }
    failures = isDone([entry], entry.id) ? 0 : failures + 1;
  }
  return entries;

  async function write(planned: PlannedRun): Promise<Entry> {
    const { caseId, kind, way, source, title, worthADraft } = planned;
    const at = find(caseId, source);
    await takeABreak(flow, person.userId);
    await sql`delete from rate_limit_counters`.execute(flow.database);
    const { text: material } = await person.call("get_lecture_material", {
      ...at,
    });
    const recorder = await startRecorder(
      address,
      shapeFor(way, { title, material }),
    );
    const start = Date.now();
    const run = await runApp(
      writer,
      {
        ask: requestFor(kind, title, at),
        url: recorder.url,
        key: person.key,
      },
      timeoutMs,
    );
    const seconds = Math.round((Date.now() - start) / 1000);
    await recorder.close();
    const input = draftIn(recorder.take(), kind, at.lessonId);
    return {
      ...planned,
      ...{ input, run, seconds, faults: [], why: null },
      judgeError: input && worthADraft ? NOT_YET : null,
      judgeCostUsd: 0,
      // An app that failed did not choose to leave the lecture out.
      scores:
        input || !run.error
          ? { choice: (input !== null) === worthADraft ? 1 : 0 }
          : null,
    };
  }

  /** Never throws: the draft is paid. */
  async function score(entry: Entry, one: BenchCase, lecture: Lecture) {
    try {
      const draft = readDraft(entry.kind, entry.input!);
      const checks = await checkScores(draft, lecture, {
        timesShown: entry.way === "C" || entry.way === "D",
      });
      const { judgement, error, costUsd } = await judgeDraft(
        judge,
        { draft, lecture, confusing: one.confusing },
        timeoutMs,
      );
      entry.scores = { ...entry.scores, ...checks.scores };
      for (const name of Object.keys(JUDGE_SCORES))
        entry.scores[name] =
          judgement?.scores[name as keyof typeof JUDGE_SCORES] ?? null;
      entry.faults = [...checks.faults, ...(judgement?.faults ?? [])];
      entry.why = judgement?.why ?? null;
      entry.judgeError = error;
      entry.judgeCostUsd += costUsd;
    } catch (error) {
      entry.judgeError = `It could not be scored: ${error instanceof Error ? error.message : String(error)}`;
    }
  }
}
