/**
 * Coding submissions carry a check status: old rows mean "checked, from the
 * website", and one editor attempt id is stored once. A claimed pass of a
 * node or function lab counts only after the server re-runs the code; a
 * pending check counts as neither a pass nor a fail anywhere.
 */
import { FLOW_DATABASE_URL } from "./setup/flow-env.ts";

import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { clearAllCaches } from "@veolms/api-core";
import { sql } from "kysely";
import type { CheckInput } from "@veolms/code-checker";
import { generateSealingKeyPair, sealAttempt } from "@veolms/code-checker/seal";
import type { CodingTestResult } from "@veolms/contracts";

import {
  setCheckInlineWaitMsForTests,
  setCodeCheckRunnerForTests,
  type CodeCheckRunner,
} from "../../src/modules/coding-practice/check/check-runner.ts";
import { createAccessService } from "../../src/modules/access/access.service.ts";
import { createCourseService } from "../../src/modules/courses/course/course.service.ts";
import { createLearnerService } from "../../src/modules/coding-practice/learner/learner.service.ts";
import { createLearningActivityCredit } from "../../src/modules/learning-progress/index.ts";
import { inProcessRunner } from "../../src/modules/coding-practice/check/in-process-runner.ts";
import { trustRunner } from "../../src/modules/coding-practice/check/trust-runner.ts";
import { settledChecksSince } from "../../src/modules/coding-practice/check/settled-checks.ts";
import { createNotificationStreamHub } from "../../src/modules/notifications/notification-stream.ts";
import {
  checkStore,
  sweepStuckChecks,
} from "../../src/modules/coding-practice/check/check.worker.ts";
import {
  insertCheckingSubmission,
  findSubmissionByAttempt,
  listAttemptsToPass,
  recordAttempt,
} from "../../src/modules/coding-practice/shared/coding.repository.ts";
import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
  type FlowClient,
} from "./setup/flow-app.ts";
import { createCourse, enrollForFree } from "./setup/flow-courses.ts";
import {
  bearer,
  createLab,
  editorTokenFor,
  openStream,
} from "./setup/flow-labs.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);

async function labAndLearner() {
  const course = await createCourse(flow, { pricing: "free" });
  const { assignmentId } = await createLab(
    flow,
    admin,
    course,
    course.lessons[1]!.id,
  );
  const { userId } = await signedUpLearner(flow);
  const version = await flow.database
    .selectFrom("coding_assignments as a")
    .innerJoin(
      "coding_exercise_versions as v",
      "v.exercise_id",
      "a.exercise_id",
    )
    .select(["v.id", "v.suite_hash"])
    .where("a.id", "=", assignmentId)
    .executeTakeFirstOrThrow();
  return { assignmentId, userId, version };
}

await test("the migration gives old submissions status checked from the website", async () => {
  const { assignmentId, userId, version } = await labAndLearner();
  const id = crypto.randomUUID();
  await flow.database
    .insertInto("coding_submissions")
    .values({
      id,
      user_id: userId,
      assignment_id: assignmentId,
      exercise_version_id: version.id,
      suite_hash: version.suite_hash,
      passed: true,
      passed_count: 2,
      total_count: 2,
      failed_test_ids: [],
    })
    .execute();
  const row = await flow.database
    .selectFrom("coding_submissions")
    .select(["status", "source", "attempt_id", "check_tries"])
    .where("id", "=", id)
    .executeTakeFirstOrThrow();
  assert.equal(row.status, "checked");
  assert.equal(row.source, "website");
  assert.equal(row.attempt_id, null);
  assert.equal(row.check_tries, 0);
});

await test("inserting the same attempt id twice keeps one row", async () => {
  const { assignmentId, userId, version } = await labAndLearner();
  const attemptId = crypto.randomUUID();
  const input = (id: string) => ({
    id,
    userId,
    assignmentId,
    versionId: version.id,
    suiteHash: version.suite_hash,
    attemptId,
    source: "editor" as const,
    files: [{ path: "index.js", content: "x" }],
    clientPassed: true,
    clientResults: [],
    durationMs: 5,
    solveSeconds: 9,
    now: new Date(),
  });
  const first = await insertCheckingSubmission(
    flow.database,
    input(crypto.randomUUID()),
  );
  const second = await insertCheckingSubmission(
    flow.database,
    input(crypto.randomUUID()),
  );
  assert.equal(first?.inserted, true);
  assert.equal(second?.inserted, false);
  assert.equal(second?.id, first?.id);
  const found = await findSubmissionByAttempt(flow.database, {
    userId,
    attemptId,
  });
  assert.equal(found?.id, first?.id);
  assert.equal(found?.status, "checking");
  const rows = await flow.database
    .selectFrom("coding_submissions")
    .select("id")
    .where("attempt_id", "=", attemptId)
    .execute();
  assert.equal(rows.length, 1);
});

await test("an attempt id already used by another learner is not handed back", async () => {
  const { assignmentId, userId, version } = await labAndLearner();
  const other = await signedUpLearner(flow);
  const attemptId = crypto.randomUUID();
  const input = (who: string) => ({
    id: crypto.randomUUID(),
    userId: who,
    assignmentId,
    versionId: version.id,
    suiteHash: version.suite_hash,
    attemptId,
    source: "editor" as const,
    files: [],
    clientPassed: true,
    clientResults: [],
    durationMs: null,
    solveSeconds: null,
    now: new Date(),
  });
  const mine = await insertCheckingSubmission(flow.database, input(userId));
  assert.equal(mine?.inserted, true);
  const theirs = await insertCheckingSubmission(
    flow.database,
    input(other.userId),
  );
  assert.equal(theirs, null);
  const rows = await flow.database
    .selectFrom("coding_submissions")
    .select(["id", "user_id"])
    .where("attempt_id", "=", attemptId)
    .execute();
  assert.deepEqual(rows, [{ id: mine!.id, user_id: userId }]);
});

/* ------------------------------------------------ the checked submit flow */

const PASSING_CODE = "function sum(a, b) {\n  return a + b;\n}\n";
const WRONG_CODE = "function sum(a, b) {\n  return 0;\n}\n";

interface Answer {
  submissionId: string;
  attemptId: string | null;
  passed: boolean;
  passedCount: number;
  totalCount: number;
  firstPass: boolean;
  check: {
    status: "checking" | "checked" | "error";
    clientPassed: boolean;
    agreed: boolean | null;
    serverNodeVersion: string | null;
    results: { id: string; passed: boolean }[];
  };
  state: { attempts: number; failedAttempts: number; passed: boolean };
}
interface Outline {
  sections: { lessons: { id: string; labs?: { done: boolean }[] }[] }[];
}

/** A free course with a `sum` lab, and an enrolled learner holding an editor token. */
async function attemptSetup(label: string) {
  const course = await createCourse(flow, { pricing: "free" });
  const lab = await createLab(flow, admin, course, course.lessons[1]!.id);
  const { client, userId } = await signedUpLearner(flow, label);
  assert.equal((await enrollForFree(client, course)).status, 200);
  const opened = await client.get<{
    exercise: {
      versionId: string;
      suiteHash: string;
      tests: { cases: { id: string }[] };
    };
  }>(`/v1/coding-assignments/${lab.assignmentId}`);
  assert.equal(opened.status, 200, JSON.stringify(opened.body));
  const { versionId, suiteHash, tests } = opened.body.data!.exercise;
  const { editor, token } = await editorTokenFor(flow, client);
  const keyAnswer = await editor.request<{ kid: string; publicKey: string }>(
    "GET",
    "/v1/coding-attempts/sealing-key",
    undefined,
    bearer(token),
  );
  assert.equal(keyAnswer.status, 200, JSON.stringify(keyAnswer.body));
  const ids = tests.cases.map((item) => item.id);
  return {
    course,
    lab,
    client,
    userId,
    editor,
    token,
    key: keyAnswer.body.data!,
    versionId,
    suiteHash,
    ids,
    /** The website's submit: the code, and what the learner's own run said. */
    website: (
      code: string,
      claimedPassed = true,
      /** Null: a page loaded before attempt ids sends none. */
      attemptId: string | null = crypto.randomUUID(),
    ) =>
      client.post<Answer>(
        `/v1/coding-assignments/${lab.assignmentId}/submissions`,
        {
          attemptId: attemptId ?? undefined,
          versionId,
          suiteHash,
          files: [{ path: "index.js", content: code }],
          results: ids.map((id) => ({ id, passed: claimedPassed })),
        },
      ),
    /** What the extension seals: one run, as its computer saw it. */
    sealed: (
      code: string,
      claimedPassed = true,
      options: {
        attemptId?: string;
        versionId?: string;
        madeAt?: string;
      } = {},
    ) => {
      const attemptId = options.attemptId ?? crypto.randomUUID();
      const envelope = sealAttempt(
        {
          attemptId,
          assignmentId: lab.assignmentId,
          versionId: options.versionId ?? versionId,
          suiteHash,
          files: [{ path: "index.js", content: code }],
          results: ids.map((id) => ({ id, passed: claimedPassed })),
          durationMs: 12,
          madeAt: options.madeAt ?? new Date().toISOString(),
          nodeVersion: process.version,
        },
        keyAnswer.body.data!,
      );
      return { attemptId, envelope };
    },
    send: (body: unknown, as?: { editor: FlowClient; token: string }) =>
      (as?.editor ?? editor).request<Answer>(
        "POST",
        `/v1/coding-assignments/${lab.assignmentId}/attempts`,
        body,
        bearer(as?.token ?? token),
      ),
    read: (attemptId: string, as?: { editor: FlowClient; token: string }) =>
      (as?.editor ?? editor).request<Answer>(
        "GET",
        `/v1/coding-assignments/${lab.assignmentId}/attempts/${attemptId}`,
        undefined,
        bearer(as?.token ?? token),
      ),
    labDone: async () => {
      const outline = await client.get<Outline>(
        `/v1/editor/courses/${course.id}/outline`,
      );
      assert.equal(outline.status, 200, JSON.stringify(outline.body));
      return outline.body
        .data!.sections.flatMap((section) => section.lessons)
        .find((lesson) => lesson.id === course.lessons[1]!.id)!.labs![0]!.done;
    },
    rows: () =>
      flow.database
        .selectFrom("coding_submissions")
        .selectAll()
        .where("user_id", "=", userId)
        .orderBy("created_at")
        .execute(),
  };
}

/** Runs `body` with a runner in place, and puts the real one back. */
async function withRunner(runner: CodeCheckRunner, body: () => Promise<void>) {
  setCodeCheckRunnerForTests(runner);
  try {
    await body();
  } finally {
    setCodeCheckRunnerForTests(null);
    setCheckInlineWaitMsForTests(null);
  }
}

/** The real in-process runner, counting how often the server really ran code. */
function countingRunner(
  onCheck?: () => Promise<void>,
): CodeCheckRunner & { calls: number } {
  const runner = {
    kind: "in-process" as const,
    calls: 0,
    async check(input: CheckInput, client: CodingTestResult[]) {
      runner.calls += 1;
      await onCheck?.();
      return await inProcessRunner.check(input, client);
    },
  };
  return runner;
}

/** Counts how many times a stream got an event. */
function eventCounter(stream: { text(): string }, name: string) {
  return () => stream.text().split(`event: ${name}\n`).length - 1;
}
const settled = async (count: () => number, wanted: number) => {
  for (let i = 0; i < 80 && count() < wanted; i += 1) await sleep(100);
  await sleep(500); // a stray extra event would land by now
  assert.equal(count(), wanted);
};

await test("a website submit of passing code is checked by the server and counts once", async () => {
  const setup = await attemptSetup("checkedpass");
  const stream = await openStream(flow, bearer(setup.token));
  const learningChanged = eventCounter(stream, "learning.changed");
  const runner = countingRunner();
  try {
    await withRunner(runner, async () => {
      const answer = await setup.website(PASSING_CODE);
      assert.equal(answer.status, 200, JSON.stringify(answer.body));
      const data = answer.body.data!;
      assert.equal(data.passed, true);
      assert.equal(data.firstPass, true);
      assert.equal(data.check.status, "checked");
      assert.equal(data.check.agreed, true);
      assert.equal(data.check.serverNodeVersion, process.version);
      assert.equal(data.state.attempts, 1);
      assert.equal(runner.calls, 1);
    });
    assert.equal(await setup.labDone(), true);
    await settled(learningChanged, 1);
    // The same lab again is not a first pass: no second event.
    const again = await setup.website(PASSING_CODE);
    assert.equal(again.body.data!.firstPass, false);
    await settled(learningChanged, 1);
  } finally {
    stream.close();
  }
});

await test("a website submit sent again with the same attempt id stores one submission and answers the first", async () => {
  const setup = await attemptSetup("websiteretry");
  const runner = countingRunner();
  await withRunner(runner, async () => {
    const attemptId = crypto.randomUUID();
    const first = await setup.website(PASSING_CODE, true, attemptId);
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.equal(first.body.data!.attemptId, attemptId);
    // The reply was lost; the page sends the same submit again, even after the lab changed.
    const again = await setup.website(PASSING_CODE, true, attemptId);
    assert.equal(again.status, 200, JSON.stringify(again.body));
    assert.equal(again.body.data!.submissionId, first.body.data!.submissionId);
    assert.equal(again.body.data!.state.attempts, 1);
    assert.equal((await setup.rows()).length, 1);
    assert.equal(runner.calls, 1);
    // A new submit is a new attempt.
    const next = await setup.website(PASSING_CODE, true, crypto.randomUUID());
    assert.notEqual(
      next.body.data!.submissionId,
      first.body.data!.submissionId,
    );
    assert.equal((await setup.rows()).length, 2);
  });
});

await test("a website submit retried while its check is still pending does not start a second check", async () => {
  const setup = await attemptSetup("websitepending");
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const runner = countingRunner(() => gate);
  setCheckInlineWaitMsForTests(50);
  await withRunner(runner, async () => {
    const attemptId = crypto.randomUUID();
    const first = await setup.website(PASSING_CODE, true, attemptId);
    assert.equal(first.body.data!.check.status, "checking");
    const again = await setup.website(PASSING_CODE, true, attemptId);
    assert.equal(again.status, 200, JSON.stringify(again.body));
    assert.equal(again.body.data!.check.status, "checking");
    assert.equal(again.body.data!.submissionId, first.body.data!.submissionId);
    assert.equal((await setup.rows()).length, 1);
    release();
    for (let i = 0; i < 80 && runner.calls < 1; i += 1) await sleep(100);
    await sleep(300);
    assert.equal(runner.calls, 1);
  });
});

await test("a client pass the server fails is stored as failed and marked disagreed", async () => {
  const setup = await attemptSetup("disagree");
  const answer = await setup.website(WRONG_CODE, true);
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  const data = answer.body.data!;
  assert.equal(data.passed, false);
  assert.equal(data.firstPass, false);
  assert.equal(data.check.status, "checked");
  assert.equal(data.check.clientPassed, true);
  assert.equal(data.check.agreed, false);
  assert.ok(data.check.results.some((r) => r.id === "t1" && !r.passed));
  assert.equal(data.state.failedAttempts, 1);
  assert.equal(data.state.passed, false);
  assert.equal(await setup.labDone(), false);
  const [row] = await setup.rows();
  assert.equal(row!.passed, false);
  assert.equal(row!.client_passed, true);
});

await test("a client fail is stored without running the checker", async () => {
  const setup = await attemptSetup("clientfail");
  const runner = countingRunner();
  await withRunner(runner, async () => {
    const answer = await setup.website(WRONG_CODE, false);
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    const data = answer.body.data!;
    assert.equal(data.passed, false);
    assert.equal(data.check.status, "checked");
    assert.equal(data.check.clientPassed, false);
    assert.equal(data.check.agreed, true);
    assert.equal(data.state.failedAttempts, 1);
    const sealed = setup.sealed(WRONG_CODE, false);
    assert.equal((await setup.send({ envelope: sealed.envelope })).status, 200);
  });
  assert.equal(runner.calls, 0);
});

await test("a sealed attempt from the extension token is opened, checked and answered", async () => {
  const setup = await attemptSetup("sealedpass");
  const { attemptId, envelope } = setup.sealed(PASSING_CODE);
  const answer = await setup.send({ envelope });
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  const data = answer.body.data!;
  assert.equal(data.attemptId, attemptId);
  assert.equal(data.passed, true);
  assert.equal(data.firstPass, true);
  assert.equal(data.check.status, "checked");
  assert.equal(data.check.agreed, true);
  const [row] = await setup.rows();
  assert.equal(row!.source, "editor");
  assert.equal(row!.attempt_id, attemptId);
  assert.equal(row!.solve_seconds, null);
  assert.equal(await setup.labDone(), true);
  const history = await setup.editor.request<{
    submissions: { id: string; status: string; source: string }[];
  }>(
    "GET",
    `/v1/coding-assignments/${setup.lab.assignmentId}/submissions`,
    undefined,
    bearer(setup.token),
  );
  assert.equal(history.status, 200, JSON.stringify(history.body));
  assert.deepEqual(
    history.body.data!.submissions.map((s) => [s.status, s.source]),
    [["checked", "editor"]],
  );
});

await test("a page loaded before attempt ids gets only the answer fields it knows", async () => {
  const setup = await attemptSetup("oldpage");
  // Its reader refuses unknown fields and would send the same submit again.
  const answer = await setup.website(PASSING_CODE, true, null);
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  assert.deepEqual(Object.keys(answer.body.data!).sort(), [
    "firstPass",
    "passed",
    "passedCount",
    "state",
    "submissionId",
    "totalCount",
  ]);
  assert.equal(answer.body.data!.passed, true);
  assert.equal(answer.body.data!.firstPass, true);
});

await test("the same attempt id twice stores one submission and answers the same result", async () => {
  const setup = await attemptSetup("sameattempt");
  const runner = countingRunner();
  await withRunner(runner, async () => {
    const { attemptId, envelope } = setup.sealed(PASSING_CODE);
    const first = await setup.send({ envelope });
    const second = await setup.send({ envelope });
    assert.equal(second.status, 200, JSON.stringify(second.body));
    assert.deepEqual(second.body.data, first.body.data);
    assert.equal(first.body.data!.firstPass, true);
    assert.equal(first.body.data!.state.attempts, 1);
    assert.equal(runner.calls, 1);
    const again = await setup.read(attemptId);
    assert.deepEqual(again.body.data, first.body.data);
  });
  assert.equal((await setup.rows()).length, 1);
});

await test("an envelope for an old version is refused with CODING_VERSION_CHANGED", async () => {
  const setup = await attemptSetup("oldversion");
  const { envelope } = setup.sealed(PASSING_CODE);
  const written = await admin.patch<{ editable: { suiteHash: string } }>(
    `/v1/coding-exercises/${setup.lab.exerciseId}`,
    { statement: "Write `sum(a, b)`, now with a longer statement." },
  );
  assert.equal(written.status, 200, JSON.stringify(written.body));
  const published = await admin.post(
    `/v1/coding-exercises/${setup.lab.exerciseId}/publish`,
    {
      suiteHash: written.body.data!.editable.suiteHash,
      solutionPassed: true,
      starterFailed: true,
    },
  );
  assert.equal(published.status, 200, JSON.stringify(published.body));
  clearAllCaches();
  const answer = await setup.send({ envelope });
  assert.equal(answer.status, 409);
  assert.equal(answer.body.error?.code, "CODING_VERSION_CHANGED");
  assert.equal((await setup.rows()).length, 0);
});

await test("a changed byte, a stranger's key or another lab's envelope is refused and stores nothing", async () => {
  const setup = await attemptSetup("brokenattempt");
  const { envelope } = setup.sealed(PASSING_CODE);
  const flipped = {
    ...envelope,
    ct: `${envelope.ct[0] === "A" ? "B" : "A"}${envelope.ct.slice(1)}`,
  };
  const broken = await setup.send({ envelope: flipped });
  assert.equal(broken.status, 400);
  assert.equal(broken.body.error?.code, "CODING_ATTEMPT_BROKEN");

  const stranger = generateSealingKeyPair();
  const unknown = await setup.send({
    envelope: sealAttempt(
      {
        attemptId: crypto.randomUUID(),
        assignmentId: setup.lab.assignmentId,
        versionId: setup.versionId,
        suiteHash: setup.suiteHash,
        files: [{ path: "index.js", content: PASSING_CODE }],
        results: setup.ids.map((id) => ({ id, passed: true })),
        durationMs: 1,
        madeAt: new Date().toISOString(),
        nodeVersion: process.version,
      },
      { kid: "someone-else", publicKey: stranger.publicKey },
    ),
  });
  // 503, not 400: the extension's outbox keeps and retries it.
  assert.equal(unknown.status, 503);
  assert.equal(unknown.body.error?.code, "CODING_SEALING_UNKNOWN_KEY");

  // Sealed for this lab, sent to another lab of the same course the learner
  // can open: refused for the mismatch, not for access.
  const second = await createLab(
    flow,
    admin,
    setup.course,
    setup.course.lessons[2]!.id,
    "Another lab",
  );
  const secondOpen = await setup.client.get(
    `/v1/coding-assignments/${second.assignmentId}`,
  );
  assert.equal(secondOpen.status, 200, JSON.stringify(secondOpen.body));
  const wrongRoute = await setup.editor.request<Answer>(
    "POST",
    `/v1/coding-assignments/${second.assignmentId}/attempts`,
    { envelope },
    bearer(setup.token),
  );
  assert.equal(wrongRoute.status, 400, JSON.stringify(wrongRoute.body));
  assert.equal(wrongRoute.body.error?.code, "CODING_ATTEMPT_BROKEN");
  assert.equal((await setup.rows()).length, 0);
});

await test("another learner cannot read my attempt, and cannot send my attempt id", async () => {
  const setup = await attemptSetup("mine");
  const { attemptId, envelope } = setup.sealed(PASSING_CODE);
  assert.equal((await setup.send({ envelope })).status, 200);
  const other = await signedUpLearner(flow, "notmine");
  assert.equal((await enrollForFree(other.client, setup.course)).status, 200);
  const otherEditor = await editorTokenFor(flow, other.client);
  const peek = await setup.read(attemptId, otherEditor);
  assert.equal(peek.status, 404);
  assert.equal(peek.body.error?.code, "CODING_ATTEMPT_NOT_FOUND");
  const theirs = await setup.send({ envelope }, otherEditor);
  assert.equal(theirs.status, 409);
  assert.equal(theirs.body.error?.code, "CODING_ATTEMPT_CONFLICT");
  assert.equal((await setup.read(attemptId)).status, 200);
});

await test("the website page reads its own submit by attempt id with its session, until the check ends; nobody else can", async () => {
  const setup = await attemptSetup("websiteread");
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const runner = countingRunner(() => gate);
  setCheckInlineWaitMsForTests(50);
  try {
    await withRunner(runner, async () => {
      const attemptId = crypto.randomUUID();
      const first = await setup.website(PASSING_CODE, true, attemptId);
      assert.equal(first.body.data!.check.status, "checking");
      const path = `/v1/coding-assignments/${setup.lab.assignmentId}/attempts/${attemptId}`;
      // The learner's own web session, not an extension token.
      const pending = await setup.client.get<Answer>(path);
      assert.equal(pending.status, 200, JSON.stringify(pending.body));
      assert.equal(
        pending.body.data!.submissionId,
        first.body.data!.submissionId,
      );
      assert.equal(pending.body.data!.check.status, "checking");

      const other = await signedUpLearner(flow, "websitereadother");
      assert.equal(
        (await enrollForFree(other.client, setup.course)).status,
        200,
      );
      const peek = await other.client.get<Answer>(path);
      assert.equal(peek.status, 404);
      assert.equal(peek.body.error?.code, "CODING_ATTEMPT_NOT_FOUND");
      const unknown = await setup.client.get<Answer>(
        path.replace(attemptId, crypto.randomUUID()),
      );
      assert.equal(unknown.status, 404);

      release();
      let final = pending.body.data!;
      for (let i = 0; i < 80 && final.check.status === "checking"; i += 1) {
        await sleep(100);
        final = (await setup.client.get<Answer>(path)).body.data!;
      }
      assert.equal(final.check.status, "checked");
      assert.equal(final.passed, true);
      assert.equal(final.state.attempts, 1);
    });
  } finally {
    release(); // a failed assertion must not leave the checker waiting
  }
});

await test("a check slower than the inline wait answers checking and finishes later; a pending check counts nowhere", async () => {
  const setup = await attemptSetup("slowcheck");
  const stream = await openStream(flow, bearer(setup.token));
  const codingChecked = eventCounter(stream, "coding.checked");
  const learningChanged = eventCounter(stream, "learning.changed");
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const runner = countingRunner(() => gate);
  setCheckInlineWaitMsForTests(50);
  try {
    await withRunner(runner, async () => {
      const { attemptId, envelope } = setup.sealed(PASSING_CODE);
      const answer = await setup.send({ envelope });
      assert.equal(answer.status, 200, JSON.stringify(answer.body));
      const pending = answer.body.data!;
      assert.equal(pending.check.status, "checking");
      assert.equal(pending.check.clientPassed, true);
      assert.equal(pending.check.agreed, null);
      assert.equal(pending.passed, false);
      assert.equal(pending.firstPass, false);
      assert.equal(pending.totalCount, 0);
      assert.deepEqual(pending.check.results, []);

      // While it is pending it is no pass and no fail, anywhere.
      assert.equal(pending.state.attempts, 0);
      assert.equal(pending.state.failedAttempts, 0);
      assert.equal(await setup.labDone(), false);
      const stats = await setup.client.get<{
        submissions: number;
        recent: unknown[];
        solved: { easy: number; medium: number; hard: number };
      }>(`/v1/practice/me?courseId=${setup.course.id}`);
      assert.equal(stats.body.data!.submissions, 0);
      assert.deepEqual(stats.body.data!.recent, []);
      assert.equal(Object.values(stats.body.data!.solved).join(), "0,0,0");
      assert.equal(codingChecked(), 0);

      release();
      let final = pending;
      for (let i = 0; i < 80 && final.check.status !== "checked"; i += 1) {
        await sleep(100);
        final = (await setup.read(attemptId)).body.data!;
      }
      assert.equal(final.check.status, "checked");
      assert.equal(final.passed, true);
      assert.equal(final.firstPass, true);
      assert.equal(final.state.attempts, 1);
      assert.equal(await setup.labDone(), true);
      await settled(codingChecked, 1);
      await settled(learningChanged, 1);
    });
    assert.equal(runner.calls, 1);
  } finally {
    stream.close();
  }
});

await test("a check that throws stays checking, is not counted, and is marked for a retry", async () => {
  const setup = await attemptSetup("throwcheck");
  await withRunner(
    {
      kind: "lambda",
      check: async () => {
        throw new Error("the checker is down");
      },
    },
    async () => {
      const { envelope } = setup.sealed(PASSING_CODE);
      const answer = await setup.send({ envelope });
      assert.equal(answer.status, 200, JSON.stringify(answer.body));
      assert.equal(answer.body.data!.check.status, "checking");
      assert.equal(answer.body.data!.passed, false);
      assert.equal(answer.body.data!.state.attempts, 0);
    },
  );
  const [row] = await setup.rows();
  assert.equal(row!.status, "checking");
  assert.equal(row!.check_error, "the checker is down");
  assert.ok(row!.check_next_at! > new Date());
  assert.equal(row!.check_lease_until, null);
  assert.equal(await setup.labDone(), false);
});

await test("a stored check is leased so the sweep leaves it alone while this process works on it", async () => {
  const setup = await attemptSetup("leased");
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  setCheckInlineWaitMsForTests(50);
  await withRunner(
    countingRunner(() => gate),
    async () => {
      const { envelope } = setup.sealed(PASSING_CODE);
      const answer = await setup.send({ envelope });
      assert.equal(answer.body.data!.check.status, "checking");
      const [row] = await setup.rows();
      assert.ok(row!.check_lease_until! > new Date(Date.now() + 60_000));
      release();
      for (let i = 0; i < 80; i += 1) {
        if ((await setup.rows())[0]!.status === "checked") break;
        await sleep(100);
      }
      const [done] = await setup.rows();
      assert.equal(done!.status, "checked");
      assert.equal(done!.check_lease_until, null);
    },
  );
});

await test("two finishers of one checking row count it once", async () => {
  const setup = await attemptSetup("race");
  const stream = await openStream(flow, bearer(setup.token));
  const codingChecked = eventCounter(stream, "coding.checked");
  const learningChanged = eventCounter(stream, "learning.changed");
  const submissionId = crypto.randomUUID();
  const inserted = await insertCheckingSubmission(flow.database, {
    id: submissionId,
    userId: setup.userId,
    assignmentId: setup.lab.assignmentId,
    versionId: setup.versionId,
    suiteHash: setup.suiteHash,
    attemptId: crypto.randomUUID(),
    source: "editor",
    files: [{ path: "index.js", content: PASSING_CODE }],
    clientPassed: true,
    clientResults: setup.ids.map((id) => ({ id, passed: true })),
    durationMs: 5,
    solveSeconds: null,
    now: new Date(),
  });
  assert.equal(inserted?.inserted, true);
  const runner = countingRunner();
  const service = createLearnerService({
    database: flow.database,
    getAcademyId: async () => null,
    authService: {} as never,
    courseService: createCourseService({
      database: flow.database,
      services: flow.services,
    }),
    accessService: createAccessService(),
    activityCredit: createLearningActivityCredit({
      database: flow.database,
      clock: flow.clock,
    }),
    runner: () => runner,
    sealing: { current: null, privateKeys: {} },
  });
  try {
    await Promise.all([
      service.finishPendingCheck(submissionId),
      service.finishPendingCheck(submissionId),
    ]);
    const state = await flow.database
      .selectFrom("coding_learner_states")
      .select(["attempts_count", "failed_attempts_count"])
      .where("user_id", "=", setup.userId)
      .executeTakeFirstOrThrow();
    assert.equal(state.attempts_count, 1);
    assert.equal(state.failed_attempts_count, 0);
    assert.equal((await setup.rows())[0]!.status, "checked");
    await settled(codingChecked, 1);
    await settled(learningChanged, 1);
  } finally {
    stream.close();
  }
});

await test("two first passes of one learner settling at once credit one completion", async () => {
  const setup = await attemptSetup("tworaces");
  const stream = await openStream(flow, bearer(setup.token));
  const learningChanged = eventCounter(stream, "learning.changed");
  const ids = [crypto.randomUUID(), crypto.randomUUID()];
  for (const id of ids)
    await insertCheckingSubmission(flow.database, {
      id,
      userId: setup.userId,
      assignmentId: setup.lab.assignmentId,
      versionId: setup.versionId,
      suiteHash: setup.suiteHash,
      attemptId: crypto.randomUUID(),
      source: "editor",
      files: [{ path: "index.js", content: PASSING_CODE }],
      clientPassed: true,
      clientResults: setup.ids.map((id) => ({ id, passed: true })),
      durationMs: 5,
      solveSeconds: null,
      now: new Date(),
    });
  // Both checks finish together: neither sees the other's pass yet.
  let started = 0;
  let release!: () => void;
  const both = new Promise<void>((resolve) => (release = resolve));
  const runner = countingRunner(async () => {
    started += 1;
    if (started === 2) release();
    await both;
  });
  const service = createLearnerService({
    database: flow.database,
    getAcademyId: async () => null,
    authService: {} as never,
    courseService: createCourseService({
      database: flow.database,
      services: flow.services,
    }),
    accessService: createAccessService(),
    activityCredit: createLearningActivityCredit({
      database: flow.database,
      clock: flow.clock,
    }),
    runner: () => runner,
    sealing: { current: null, privateKeys: {} },
  });
  try {
    await Promise.all(ids.map((id) => service.finishPendingCheck(id)));
    const state = await flow.database
      .selectFrom("coding_learner_states")
      .select("attempts_count")
      .where("user_id", "=", setup.userId)
      .executeTakeFirstOrThrow();
    assert.equal(state.attempts_count, 2);
    await settled(learningChanged, 1);
  } finally {
    stream.close();
  }
});

await test("the submission that set the first pass is named, even when two settle in the same millisecond", async () => {
  const { assignmentId, userId, version } = await labAndLearner();
  const now = new Date();
  const [first, second] = [crypto.randomUUID(), crypto.randomUUID()];
  const record = (submissionId: string) =>
    recordAttempt(flow.database, {
      userId,
      assignmentId,
      versionId: version.id,
      submissionId,
      passed: true,
      solveSeconds: null,
      now,
    });
  assert.equal((await record(first)).first_pass_submission_id, first);
  assert.equal((await record(second)).first_pass_submission_id, first);
});

await test("attempts to pass count what was made before the first passing attempt was made, not before it was settled", async () => {
  const { assignmentId, userId, version } = await labAndLearner();
  const at = (hour: number) => new Date(Date.UTC(2026, 11, 1, hour));
  const row = (id: string, passed: boolean, createdAt: Date) =>
    flow.database
      .insertInto("coding_submissions")
      .values({
        id,
        user_id: userId,
        assignment_id: assignmentId,
        exercise_version_id: version.id,
        suite_hash: version.suite_hash,
        passed,
        passed_count: passed ? 2 : 0,
        total_count: 2,
        failed_test_ids: [],
        created_at: createdAt,
        source: "editor",
        status: "checked",
      })
      .execute();
  const pass = crypto.randomUUID();
  await row(crypto.randomUUID(), false, at(9));
  await row(pass, true, at(10));
  // Made after the passing attempt, but sent and settled later.
  await row(crypto.randomUUID(), false, at(11));
  await recordAttempt(flow.database, {
    userId,
    assignmentId,
    versionId: version.id,
    submissionId: pass,
    passed: true,
    solveSeconds: null,
    now: at(12),
  });
  assert.deepEqual(await listAttemptsToPass(flow.database, assignmentId), [2]);
});

await test("a sealed attempt for a lab the server cannot run is refused", async () => {
  const setup = await attemptSetup("sealedweb");
  await flow.database
    .updateTable("coding_exercises")
    .set({ kind: "web" })
    .where("id", "=", setup.lab.exerciseId)
    .execute();
  const answer = await setup.send({
    envelope: setup.sealed(PASSING_CODE).envelope,
  });
  assert.equal(answer.status, 400, JSON.stringify(answer.body));
  assert.equal(answer.body.error?.code, "CODING_ATTEMPT_BROKEN");
  assert.equal((await setup.rows()).length, 0);
});

await test("labs the server cannot run, and a server set to trust, keep today's behaviour", async () => {
  const web = await attemptSetup("weblab");
  await flow.database
    .updateTable("coding_exercises")
    .set({ kind: "web" })
    .where("id", "=", web.lab.exerciseId)
    .execute();
  const webRunner = countingRunner();
  await withRunner(webRunner, async () => {
    const answer = await web.website(WRONG_CODE, true);
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    assert.equal(answer.body.data!.passed, true);
    assert.equal(answer.body.data!.check.status, "checked");
    assert.equal(answer.body.data!.check.agreed, true);
    assert.equal(answer.body.data!.check.serverNodeVersion, null);
  });
  assert.equal(webRunner.calls, 0);

  const trusting = await attemptSetup("trustlab");
  await withRunner(
    {
      kind: "trust",
      check: async () => {
        throw new Error("a trusting server never runs code");
      },
    },
    async () => {
      const answer = await trusting.website(WRONG_CODE, true);
      assert.equal(answer.status, 200, JSON.stringify(answer.body));
      assert.equal(answer.body.data!.passed, true);
      assert.equal(answer.body.data!.check.serverNodeVersion, null);
    },
  );
});

await test("an editor attempt is dated by its own computer's clock, never in the future", async () => {
  const setup = await attemptSetup("madeat");
  const past = new Date(Date.now() - 3_600_000).toISOString();
  const future = new Date(Date.now() + 3_600_000).toISOString();
  const old = setup.sealed(WRONG_CODE, false, { madeAt: past });
  const ahead = setup.sealed(WRONG_CODE, false, { madeAt: future });
  assert.equal((await setup.send({ envelope: old.envelope })).status, 200);
  const before = Date.now();
  assert.equal((await setup.send({ envelope: ahead.envelope })).status, 200);
  const rows = await setup.rows();
  const created = (id: string) =>
    rows.find((r) => r.attempt_id === id)!.created_at.getTime();
  assert.equal(created(old.attemptId), new Date(past).getTime());
  assert.ok(created(ahead.attemptId) <= Date.now());
  assert.ok(created(ahead.attemptId) >= before - 1000);
});

await test("a server set to trust still tells the stream when an editor attempt is stored", async () => {
  const setup = await attemptSetup("trustsignal");
  const stream = await openStream(flow, bearer(setup.token));
  const codingChecked = eventCounter(stream, "coding.checked");
  try {
    await withRunner(
      {
        kind: "trust",
        check: async () => {
          throw new Error("a trusting server never runs code");
        },
      },
      async () => {
        const { envelope } = setup.sealed(PASSING_CODE);
        const answer = await setup.send({ envelope });
        assert.equal(answer.status, 200, JSON.stringify(answer.body));
        assert.equal(answer.body.data!.check.status, "checked");
        // The same envelope again stores nothing and says nothing.
        await setup.send({ envelope });
      },
    );
    await settled(codingChecked, 1);
  } finally {
    stream.close();
  }
});

await test("editor attempts are kept past five failures; website failed submits still keep five", async () => {
  const setup = await attemptSetup("keepattempts");
  for (let n = 0; n < 7; n += 1) {
    const sealed = setup.sealed(`function sum(a, b) { return ${n}; }`, false);
    assert.equal((await setup.send({ envelope: sealed.envelope })).status, 200);
    assert.equal(
      (await setup.website(`function sum(a, b) { return ${n}; }`, false))
        .status,
      200,
    );
  }
  const rows = await setup.rows();
  const kept = (source: string) =>
    rows.filter((row) => row.source === source && row.files !== null).length;
  assert.equal(rows.filter((row) => row.source === "editor").length, 7);
  assert.equal(kept("editor"), 7);
  assert.equal(rows.filter((row) => row.source === "website").length, 7);
  assert.equal(kept("website"), 5);
  // A pruned failure keeps no copy of the test report either.
  const websiteRows = rows.filter((row) => row.source === "website");
  assert.equal(
    websiteRows.filter((row) => row.client_results !== null).length,
    5,
  );
  assert.ok(websiteRows.every((row) => row.total_count > 0));
});

await test("a 64 KB file of control characters (six times larger once sealed as JSON) is accepted", async () => {
  const setup = await attemptSetup("nulbig");
  const sealed = setup.sealed("\u0001".repeat(64 * 1024), false);
  const sent = await setup.send({ envelope: sealed.envelope });
  assert.equal(sent.status, 200, JSON.stringify(sent.body).slice(0, 300));
});

await test("code holding a NUL character is refused with a 400, never a 500 the extension would retry forever", async () => {
  const setup = await attemptSetup("nul");
  const code = `${PASSING_CODE}// \u0000`;
  const sealed = await setup.send({ envelope: setup.sealed(code).envelope });
  assert.equal(sealed.status, 400, JSON.stringify(sealed.body));
  assert.equal(sealed.body.error?.code, "CODING_ATTEMPT_BROKEN");
  const website = await setup.website(code);
  assert.equal(website.status, 400, JSON.stringify(website.body));
  assert.equal(website.body.error?.code, "INVALID_CHARACTERS");
  assert.equal((await setup.rows()).length, 0);
});

await test("history can be limited to editor or website submissions before the limit applies", async () => {
  const setup = await attemptSetup("sourcefilter");
  assert.equal(
    (await setup.send({ envelope: setup.sealed(WRONG_CODE, false).envelope }))
      .status,
    200,
  );
  // More website submits than the history shows: they would push the editor attempt out.
  for (let n = 0; n < 21; n += 1)
    assert.equal((await setup.website(WRONG_CODE, false)).status, 200);
  const list = (query: string) =>
    setup.editor.request<{ submissions: { source: string }[] }>(
      "GET",
      `/v1/coding-assignments/${setup.lab.assignmentId}/submissions${query}`,
      undefined,
      bearer(setup.token),
    );
  const all = await list("");
  assert.equal(all.status, 200);
  assert.equal(all.body.data!.submissions.length, 20);
  assert.ok(
    all.body.data!.submissions.every((row) => row.source === "website"),
  );
  const editorOnly = await list("?source=editor");
  assert.deepEqual(
    editorOnly.body.data!.submissions.map((row) => row.source),
    ["editor"],
  );
  const websiteOnly = await list("?source=website");
  assert.equal(websiteOnly.body.data!.submissions.length, 20);
  assert.equal((await list("?source=other")).status, 400);
});

await test("a verdict settled while LISTEN was down is sent when it comes back", async () => {
  const { assignmentId, userId, version } = await labAndLearner();
  const heard: string[] = [];
  const quiet = { info() {}, warn() {} };
  const hub = createNotificationStreamHub({
    connectionString: FLOW_DATABASE_URL,
    logger: quiet,
    settledCodingChecks: (userIds, since) =>
      settledChecksSince(flow.database, userIds, since),
  });
  const waitFor = async (done: () => boolean) => {
    for (let i = 0; i < 100 && !done(); i += 1) await sleep(100);
    assert.ok(done());
  };
  try {
    hub.subscribe(userId, {
      changed() {},
      learningChanged() {},
      codingChecked: (event) => void heard.push(event.submissionId),
      close() {},
    });
    await waitFor(() => hub.isListening());
    // Cut every LISTEN connection (the flow app's own included; it reconnects).
    await sql`select pg_terminate_backend(pid) from pg_stat_activity
      where application_name = 'veolms-notification-stream'
        and pid <> pg_backend_pid()`.execute(flow.database);
    await waitFor(() => !hub.isListening());
    const id = crypto.randomUUID();
    await flow.database
      .insertInto("coding_submissions")
      .values({
        id,
        user_id: userId,
        assignment_id: assignmentId,
        exercise_version_id: version.id,
        suite_hash: version.suite_hash,
        passed: true,
        passed_count: 2,
        total_count: 2,
        failed_test_ids: [],
        status: "checked",
        checked_at: new Date(),
      })
      .execute();
    await waitFor(() => heard.includes(id));
  } finally {
    await hub.stop();
  }
});

await test("the sweep takes a due checking row, and gives up on one a day old", async () => {
  const setup = await attemptSetup("sweep");
  await withRunner(
    {
      kind: "lambda",
      check: async () => {
        throw new Error("the checker is down");
      },
    },
    async () => {
      await setup.send({ envelope: setup.sealed(PASSING_CODE).envelope });
    },
  );
  const [row] = await setup.rows();
  const store = checkStore(flow.database);
  const due = (created: Date) =>
    flow.database
      .updateTable("coding_submissions")
      .set({ check_next_at: new Date(), received_at: created })
      .where("id", "=", row!.id)
      .execute();
  await due(new Date());
  const seen: string[] = [];
  const first = await sweepStuckChecks({
    store,
    finish: async (id) => void seen.push(id),
  });
  assert.deepEqual(seen, [row!.id]);
  assert.equal(first.finished, 1);
  // Its lease now holds it: a second sweep leaves it alone.
  assert.equal(
    (await sweepStuckChecks({ store, finish: async () => undefined })).finished,
    0,
  );
  await flow.database
    .updateTable("coding_submissions")
    .set({ check_lease_until: null })
    .where("id", "=", row!.id)
    .execute();
  await due(new Date(Date.now() - 25 * 3600_000));
  const last = await sweepStuckChecks({ store, finish: async () => undefined });
  assert.equal(last.gaveUp, 1);
  const [gone] = await setup.rows();
  assert.equal(gone!.status, "error");
  assert.equal(gone!.check_error, "gave up");
});

/** A sealed attempt whose failing results carry `message` (the setup helper sends none). */
function sealedWithMessage(
  setup: Awaited<ReturnType<typeof attemptSetup>>,
  message: string,
) {
  return sealAttempt(
    {
      attemptId: crypto.randomUUID(),
      assignmentId: setup.lab.assignmentId,
      versionId: setup.versionId,
      suiteHash: setup.suiteHash,
      files: [{ path: "index.js", content: WRONG_CODE }],
      results: setup.ids.map((id) => ({ id, passed: false, message })),
      durationMs: 12,
      madeAt: new Date().toISOString(),
      nodeVersion: process.version,
    },
    setup.key,
  );
}

await test("a NUL character in a result message is never a 500: it is dropped from the stored message", async () => {
  const setup = await attemptSetup("nulmessage");
  const sealed = await setup.send({
    envelope: sealedWithMessage(setup, "expected 1\u0000 got 2"),
  });
  assert.equal(sealed.status, 200, JSON.stringify(sealed.body));
  const [row] = await setup.rows();
  assert.equal(
    (row!.client_results as { message?: string }[])[0]!.message,
    "expected 1 got 2",
  );
});

/** A learner service on `runner`, for the worker passes the app runs by itself. */
function serviceOn(runner: CodeCheckRunner) {
  return createLearnerService({
    database: flow.database,
    getAcademyId: async () => null,
    authService: {} as never,
    courseService: createCourseService({
      database: flow.database,
      services: flow.services,
    }),
    accessService: createAccessService(),
    activityCredit: createLearningActivityCredit({
      database: flow.database,
      clock: flow.clock,
    }),
    runner: () => runner,
    sealing: { current: null, privateKeys: {} },
  });
}

await test("a worker whose runner trusts the learner never settles a pending check from the stored results", async () => {
  const setup = await attemptSetup("trustworker");
  await withRunner(
    {
      kind: "lambda",
      check: async () => {
        throw new Error("the checker is down");
      },
    },
    async () => {
      const answer = await setup.send({
        envelope: setup.sealed(WRONG_CODE, true).envelope,
      });
      assert.equal(answer.body.data!.check.status, "checking");
    },
  );
  const [row] = await setup.rows();
  await serviceOn(trustRunner).finishPendingCheck(row!.id);
  const [after] = await setup.rows();
  assert.equal(after!.status, "checking");
  assert.equal(after!.passed, false);
  assert.equal(after!.server_rerun, false);
  assert.equal(await setup.labDone(), false);
  const state = await flow.database
    .selectFrom("coding_learner_states")
    .select("attempts_count")
    .where("user_id", "=", setup.userId)
    .executeTakeFirst();
  assert.equal(state?.attempts_count ?? 0, 0);
});

await test("rerun is true only when the server ran the checker: on the answer, the verdict read and the history", async () => {
  const setup = await attemptSetup("rerun");
  const history = async () =>
    (
      await setup.editor.request<{
        submissions: { id: string; rerun: boolean }[];
      }>(
        "GET",
        `/v1/coding-assignments/${setup.lab.assignmentId}/submissions`,
        undefined,
        bearer(setup.token),
      )
    ).body.data!.submissions;
  const ran = setup.sealed(PASSING_CODE);
  const answer = await setup.send({ envelope: ran.envelope });
  assert.equal(answer.body.data!.check.status, "checked");
  assert.equal((answer.body.data as unknown as { rerun: boolean }).rerun, true);
  const read = await setup.read(ran.attemptId);
  assert.equal((read.body.data as unknown as { rerun: boolean }).rerun, true);
  assert.deepEqual(
    (await history()).map((item) => item.rerun),
    [true],
  );

  // Accepted without a run: a failed attempt, and a server set to trust.
  const failed = await setup.send({
    envelope: setup.sealed(WRONG_CODE, false).envelope,
  });
  assert.equal(
    (failed.body.data as unknown as { rerun: boolean }).rerun,
    false,
  );
  await withRunner(
    {
      kind: "trust",
      check: async () => {
        throw new Error("a trusting server never runs code");
      },
    },
    async () => {
      const trusted = await setup.send({
        envelope: setup.sealed(PASSING_CODE).envelope,
      });
      assert.equal(trusted.body.data!.passed, true);
      assert.equal(
        (trusted.body.data as unknown as { rerun: boolean }).rerun,
        false,
      );
    },
  );
  // A row from before the column existed reads false.
  const [oldest] = await setup.rows();
  await flow.database
    .updateTable("coding_submissions")
    .set({ server_rerun: false })
    .where("id", "=", oldest!.id)
    .execute();
  const rows = await history();
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map((item) => item.rerun).sort(), [
    false,
    false,
    false,
  ]);
});

await test("a check given up as an error is resent like a verdict, and every page of them is", async () => {
  const setup = await attemptSetup("replay");
  await withRunner(
    {
      kind: "lambda",
      check: async () => {
        throw new Error("the checker is down");
      },
    },
    async () => {
      await setup.send({ envelope: setup.sealed(PASSING_CODE).envelope });
    },
  );
  const [stuck] = await setup.rows();
  const since = new Date(Date.now() - 1000);
  const store = checkStore(flow.database);
  await flow.database
    .updateTable("coding_submissions")
    .set({
      check_next_at: new Date(),
      check_lease_until: null,
      received_at: new Date(Date.now() - 25 * 3600_000),
    })
    .where("id", "=", stuck!.id)
    .execute();
  assert.equal(
    (await sweepStuckChecks({ store, finish: async () => undefined })).gaveUp,
    1,
  );
  const resent = await settledChecksSince(flow.database, [setup.userId], since);
  assert.deepEqual(
    resent.map((item) => item.event.submissionId),
    [stuck!.id],
  );

  // More rows than one page: none is left out.
  const { assignmentId, userId, version } = await labAndLearner();
  const ids: string[] = [];
  for (let n = 0; n < 5; n += 1) {
    const id = crypto.randomUUID();
    ids.push(id);
    await flow.database
      .insertInto("coding_submissions")
      .values({
        id,
        user_id: userId,
        assignment_id: assignmentId,
        exercise_version_id: version.id,
        suite_hash: version.suite_hash,
        passed: true,
        passed_count: 2,
        total_count: 2,
        failed_test_ids: [],
        status: n % 2 ? "error" : "checked",
        checked_at: new Date(),
      })
      .execute();
  }
  const pages = await settledChecksSince(flow.database, [userId], since, 2);
  assert.deepEqual(
    pages.map((item) => item.event.submissionId).sort(),
    [...ids].sort(),
  );
});

await test("a verdict resend that fails while LISTEN stays up is tried again, then stops with the hub", async () => {
  const { userId } = await labAndLearner();
  const quiet = { info() {}, warn() {} };
  let calls = 0;
  const hub = createNotificationStreamHub({
    connectionString: FLOW_DATABASE_URL,
    logger: quiet,
    settledCodingChecks: async () => {
      calls += 1;
      if (calls === 1) throw new Error("the database blinked");
      return [];
    },
  });
  try {
    hub.subscribe(userId, {
      changed() {},
      learningChanged() {},
      codingChecked() {},
      close() {},
    });
    for (let i = 0; i < 100 && calls < 2; i += 1) await sleep(100);
    assert.equal(calls, 2);
  } finally {
    await hub.stop();
  }
  await sleep(300);
  assert.equal(calls, 2);
});

await test("two verdict resends never overlap, and a failed one keeps the earliest unresolved time", async () => {
  const { userId } = await labAndLearner();
  const quiet = { info() {}, warn() {} };
  const sinces: number[] = [];
  let running = 0;
  let busiest = 0;
  const hub = createNotificationStreamHub({
    connectionString: FLOW_DATABASE_URL,
    logger: quiet,
    settledCodingChecks: async (_users, since) => {
      sinces.push(since.getTime());
      running += 1;
      busiest = Math.max(busiest, running);
      try {
        if (sinces.length === 1) {
          // Slow and failing: LISTEN drops and returns meanwhile.
          await sleep(2_500);
          throw new Error("the database blinked");
        }
        return [];
      } finally {
        running -= 1;
      }
    },
  });
  try {
    hub.subscribe(userId, {
      changed() {},
      learningChanged() {},
      codingChecked() {},
      close() {},
    });
    for (let i = 0; i < 100 && !hub.isListening(); i += 1) await sleep(100);
    await sleep(300);
    await sql`select pg_terminate_backend(pid) from pg_stat_activity
      where application_name = 'veolms-notification-stream'
        and pid <> pg_backend_pid()`.execute(flow.database);
    for (let i = 0; i < 100 && sinces.length < 2; i += 1) await sleep(100);
    assert.ok(sinces.length >= 2);
    assert.equal(busiest, 1);
    // The second try starts from the first one's window, not the later drop.
    assert.equal(sinces[1], sinces[0]);
  } finally {
    await hub.stop();
  }
});

await test("the give-up counts from when the server received an attempt, not from when the learner made it offline", async () => {
  const setup = await attemptSetup("backdated");
  const threeDaysAgo = new Date(Date.now() - 3 * 24 * 3600_000).toISOString();
  await withRunner(
    {
      kind: "lambda",
      check: async () => {
        throw new Error("the checker is down");
      },
    },
    async () => {
      await setup.send({
        envelope: setup.sealed(PASSING_CODE, true, { madeAt: threeDaysAgo })
          .envelope,
      });
    },
  );
  const [row] = await setup.rows();
  assert.ok(row!.created_at.getTime() < Date.now() - 2 * 24 * 3600_000);
  assert.ok(row!.received_at.getTime() > Date.now() - 60_000);
  await flow.database
    .updateTable("coding_submissions")
    .set({ check_next_at: new Date(), check_lease_until: null })
    .where("id", "=", row!.id)
    .execute();
  const seen: string[] = [];
  const counts = await sweepStuckChecks({
    store: checkStore(flow.database),
    finish: async (id) => void seen.push(id),
  });
  assert.equal(counts.gaveUp, 0);
  assert.deepEqual(seen, [row!.id]);
  assert.equal((await setup.rows())[0]!.status, "checking");
});

await flow.close();
