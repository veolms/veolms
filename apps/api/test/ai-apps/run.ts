/** Gives an AI app one task after another and checks each. */
import { randomUUID } from "node:crypto";

import { sql } from "kysely";

import type { FlowApp } from "../flows/setup/flow-app.ts";
import { takeABreak } from "../flows/setup/flow-tool-calls.ts";
import type { Academy } from "./academy.ts";
import { changedTables, fingerprint } from "./changes.ts";
import {
  checkRun,
  type AiApp,
  type AiAppTask,
  type AppRun,
  type CheckInput,
} from "./check.ts";
import { startRecorder, type RecordedCall } from "./recorder.ts";

export interface TaskResult {
  task: AiAppTask;
  run: AppRun;
  calls: RecordedCall[];
  faults: string[];
  look: string[];
  seconds: number;
}

const stopped = (error: string): AppRun => ({
  reply: "",
  tokens: null,
  costUsd: null,
  turns: null,
  error,
});

/** The app's run, or why it did not end; never throws. */
export async function runApp<Job extends { ask: string }>(
  app: (job: Job & { signal: AbortSignal }) => Promise<AppRun>,
  job: Job,
  timeoutMs: number,
): Promise<AppRun> {
  const signal = AbortSignal.timeout(timeoutMs);
  const late = new Promise<AppRun>((end) =>
    signal.addEventListener("abort", () =>
      // A moment for the app to say what it used until then.
      setTimeout(() => end(stopped("")), 2000),
    ),
  );
  const run = await Promise.race([
    late,
    // In a promise of its own, so an app that throws at once is caught too.
    (async () => await app({ ...job, signal }))().catch((error: unknown) =>
      stopped(error instanceof Error ? error.message : String(error)),
    ),
  ]);
  return signal.aborted
    ? {
        ...run,
        error: `not done after ${Math.round(timeoutMs / 1000)} seconds`,
      }
    : run;
}

export async function runTasks({
  flow,
  academy,
  address,
  app,
  tasks,
  timeoutMs = 10 * 60_000,
  onDone,
}: {
  flow: FlowApp;
  academy: Academy;
  /** Where `/mcp` is. */
  address: URL;
  app: AiApp;
  tasks: readonly AiAppTask[];
  timeoutMs?: number;
  onDone?: (result: TaskResult) => Promise<void>;
}): Promise<TaskResult[]> {
  const db = flow.database;
  const known = async (table: "pending_actions" | "veo_ai_drafts") =>
    new Set(
      (await db.selectFrom(table).select("id").execute()).map((row) => row.id),
    );
  const results: TaskResult[] = [];
  for (const task of tasks) {
    const person = academy[task.as];
    await takeABreak(flow, person.userId);
    await sql`delete from rate_limit_counters`.execute(db);
    const asked = await known("pending_actions");
    const saved = await known("veo_ai_drafts");
    const before = await fingerprint(db);
    // One for each task: an app that was stopped late cannot write into the
    // next task's calls.
    const recorder = await startRecorder(address);
    const start = Date.now();
    const run = await runApp(
      app,
      { ask: task.ask, url: recorder.url, key: person.key },
      timeoutMs,
    );
    const seconds = Math.round((Date.now() - start) / 1000);
    await recorder.close();
    const calls = recorder.take();

    const requests = await db
      .selectFrom("pending_actions")
      .select(["id", "door", "action", "state", "page_summary"])
      .where("id", "not in", [...asked, randomUUID()])
      .execute();
    const drafts = await db
      .selectFrom("veo_ai_drafts")
      .select(["id", "kind", "lesson_id", "sources"])
      .where("id", "not in", [...saved, randomUUID()])
      .execute();
    const checked = checkRun({
      task,
      run,
      calls,
      changed: changedTables(before, await fingerprint(db)),
      waiting: requests.map((row) => ({
        call: `${row.door}.${row.action}`,
        state: row.state,
        summary: row.page_summary,
      })),
      drafts: drafts.map((row) => ({
        kind: row.kind,
        lessonId: row.lesson_id,
        sources: row.sources as CheckInput["drafts"][number]["sources"],
      })),
      lectures: academy.lectures,
      secrets: academy.secrets,
    });
    const result = { task, run, calls, seconds, ...checked };
    results.push(result);
    await onDone?.(result);
  }
  return results;
}
