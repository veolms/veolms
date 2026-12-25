/** Has the lectures written up in each way, and each draft scored. */
import { sql } from "kysely";

import type { FlowApp } from "../../flows/setup/flow-app.ts";
import { takeABreak } from "../../flows/setup/flow-tool-calls.ts";
import type { AiApp, AppRun } from "../check.ts";
import { startRecorder, type RecordedCall } from "../recorder.ts";
import { runApp } from "../run.ts";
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

/** What the app saved last for this lecture. */
function lastDraft(calls: RecordedCall[], kind: Kind, lessonId: string) {
  const saved = calls.findLast(
    (call) =>
      call.name === "save_draft" &&
      call.action === kind &&
      call.input.lessonId === lessonId &&
      !call.isError &&
      (JSON.parse(call.text) as { saved?: boolean }).saved,
  );
  return saved?.input ?? null;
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
  /** Of a run that was stopped: these are not paid again. */
  have?: readonly Entry[];
  onDone?: (entry: Entry) => Promise<void>;
}): Promise<Entry[]> {
  const known = new Set(have.map((entry) => entry.id));
  const entries: Entry[] = [];
  for (const planned of plannedRuns(cases, kinds, ways)) {
    if (known.has(planned.id)) continue;
    const { caseId, kind, way, source, title, worthADraft } = planned;
    const one = cases.find((lecture) => lecture.id === caseId)!;
    const lecture = one.transcripts[source]!;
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

    const input = lastDraft(recorder.take(), kind, at.lessonId);
    const entry: Entry = {
      ...planned,
      ...{ input, run, seconds, scores: null, faults: [], why: null },
      ...{ judgeError: null, judgeCostUsd: 0 },
    };
    // An app that failed did not choose to leave the lecture out.
    if (input || !run.error)
      entry.scores = { choice: (input !== null) === worthADraft ? 1 : 0 };
    if (input && worthADraft) {
      const draft = readDraft(kind, input);
      const checks = await checkScores(draft, lecture, {
        timesShown: way === "C" || way === "D",
      });
      const about = { draft, lecture, confusing: one.confusing };
      const { judgement, error, costUsd } = await judgeDraft(
        judge,
        about,
        timeoutMs,
      );
      Object.assign(entry.scores!, checks.scores);
      for (const name of Object.keys(JUDGE_SCORES))
        entry.scores![name] =
          judgement?.scores[name as keyof typeof JUDGE_SCORES] ?? null;
      entry.faults = [...checks.faults, ...(judgement?.faults ?? [])];
      entry.why = judgement?.why ?? null;
      entry.judgeError = error;
      entry.judgeCostUsd = costUsd;
    }
    entries.push(entry);
    await onDone?.(entry);
  }
  return entries;
}
