/**
 * The staff Quizzes list (GET /quizzes/overview): search, filters, order and
 * pages are the server's, and it says nothing about learners to someone who
 * may not see their results.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

import { clearAllCaches } from "@veolms/api-core";
import { grantPlatformRole } from "@veolms/database";

import { SYSTEM_ROLES } from "../../../../packages/database/src/seed/rbac.ts";
import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import type { FlowClient } from "./setup/flow-app.ts";
import { createCourse, enrollForFree } from "./setup/flow-courses.ts";
import type { FlowCourse } from "./setup/flow-courses.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);

interface Row {
  id: string;
  title: string;
  status: string;
  lessons: {
    courseId: string;
    lessonTitle: string;
    live: boolean;
    resultsVisible: boolean;
  }[];
  results: {
    attempted: number;
    passed: number;
    failed: number;
    averageScore: number | null;
  } | null;
}
interface List {
  quizzes: Row[];
  total: number;
  nextOffset: number | null;
  courses: {
    id: string;
    title: string;
    thumbnailUrl: string | null;
    quizzes: number;
  }[];
  statusCounts: Record<string, number>;
  canSeeResults: boolean;
  summary: {
    totalQuizzes: number;
    learners: number | null;
    averageScore: number | null;
    passRate: number | null;
  };
}

async function list(client: FlowClient, query = "") {
  const response = await client.get<List>(`/v1/quizzes/overview${query}`);
  assert.equal(response.status, 200, JSON.stringify(response.body));
  return response.body.data!;
}
// The whole suite shares one database: the word marks this file's own quizzes.
const MARK = "Zq95 ";
const titles = (data: List) =>
  data.quizzes.map((quiz) => quiz.title.replace(MARK, ""));

async function newQuiz(title: string) {
  const created = await admin.post<{ id: string }>("/v1/quizzes/complete", {
    title: MARK + title,
    questions: [
      {
        questionType: "single_choice",
        prompt: "2 + 2 = ?",
        points: 1,
        options: [
          { text: "4", isCorrect: true },
          { text: "5", isCorrect: false },
        ],
      },
    ],
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  return created.body.data!.id;
}

/** Published and put on a lesson; answers the assignment's id. */
async function attach(course: FlowCourse, lesson: number, quizId: string) {
  const published = await admin.post<{
    versions: { id: string; publishedAt: string | null }[];
  }>(`/v1/quizzes/${quizId}/publish`, {});
  assert.equal(published.status, 200, JSON.stringify(published.body));
  const version = published.body.data!.versions.find((v) => v.publishedAt)!;
  const attached = await admin.post<{ id: string }>(
    `/v1/courses/${course.id}/lessons/${course.lessons[lesson]!.id}/quiz-assignment`,
    { quizVersionId: version.id },
  );
  assert.equal(attached.status, 201, JSON.stringify(attached.body));
  return attached.body.data!.id;
}

/** A learner of the course takes the quiz once, rightly or wrongly. */
async function take(course: FlowCourse, assignmentId: string, right: boolean) {
  const { client } = await signedUpLearner(flow, "quizlist");
  assert.equal((await enrollForFree(client, course)).status, 200);
  const started = await client.post<{
    id: string;
    questions: { id: string; options: { id: string; text: string }[] }[];
  }>(`/v1/quiz-assignments/${assignmentId}/attempts`, {});
  assert.ok(started.body.data, JSON.stringify(started.body));
  const attempt = started.body.data!;
  const question = attempt.questions[0]!;
  const option = question.options.find((o) => o.text === (right ? "4" : "5"))!;
  const saved = await client.put(`/v1/quiz-attempts/${attempt.id}/answers`, {
    answers: [
      {
        questionId: question.id,
        responseValue: { selectedOptionIds: [option.id] },
      },
    ],
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const submitted = await client.post(
    `/v1/quiz-attempts/${attempt.id}/submit`,
    {},
  );
  assert.equal(submitted.status, 200, JSON.stringify(submitted.body));
  return client;
}

const course = await createCourse(flow, {
  pricing: "free",
  title: "Listed course",
  lessons: [{ preview: true }, {}, {}],
});
const other = await createCourse(flow, {
  pricing: "free",
  title: `${MARK}another course`,
  lessons: [{}],
});

// What other files left in the library, counted before this one adds its own.
const before = await list(admin);

const hard = await newQuiz("Alpha hard one");
const easy = await newQuiz("Beta easy one");
const loose = await newQuiz("Gamma on no lesson");
const elsewhere = await newQuiz("Delta elsewhere");
const hardOn = await attach(course, 0, hard);
const easyOn = await attach(course, 1, easy);
await attach(other, 0, elsewhere);
await take(course, hardOn, false);
await take(course, easyOn, true);
await take(course, easyOn, true);

await test("each quiz comes with its lesson and results, in one answer", async () => {
  const data = await list(admin);
  assert.equal(data.total, before.total + 4);
  assert.equal(data.canSeeResults, true);
  const row = data.quizzes.find((quiz) => quiz.id === easy)!;
  assert.equal(row.lessons[0]!.courseId, course.id);
  assert.deepEqual(row.results, {
    attempted: 2,
    passed: 2,
    failed: 0,
    averageScore: 100,
  });
  assert.deepEqual(data.quizzes.find((q) => q.id === loose)!.lessons, []);
  assert.equal(data.courses.find((c) => c.id === course.id)!.quizzes, 2);
  assert.deepEqual(data.statusCounts, {
    draft: before.statusCounts.draft! + 1,
    published: before.statusCounts.published! + 3,
    archived: before.statusCounts.archived,
  });
  assert.equal(data.summary.totalQuizzes, before.summary.totalQuizzes + 4);
  assert.equal(data.summary.learners, null);
});

await test("search, filters and order run over the whole list, page by page", async () => {
  assert.deepEqual(titles(await list(admin, "?search=zq95+beta")), [
    "Beta easy one",
  ]);
  // A course title finds its quizzes.
  assert.equal((await list(admin, "?search=zq95+another")).total, 1);
  const filtered = await list(admin, `?courseIds=${course.id}`);
  assert.equal(filtered.total, 2);
  assert.equal(filtered.summary.totalQuizzes, 2);
  assert.equal(filtered.summary.learners, 3);
  assert.equal(filtered.summary.passRate, (2 / 3) * 100);
  assert.deepEqual(
    titles(
      await list(
        admin,
        `?courseIds=${course.id}&courseMode=exclude&search=zq95&sort=name`,
      ),
    ),
    ["Delta elsewhere", "Gamma on no lesson"],
  );
  assert.deepEqual(titles(await list(admin, "?search=zq95&statuses=draft")), [
    "Gamma on no lesson",
  ]);
  // Lowest pass rate first; quizzes without results after them all.
  const byPass = await list(admin, "?search=zq95&sort=pass&limit=2");
  assert.deepEqual(titles(byPass), ["Alpha hard one", "Beta easy one"]);
  assert.equal(byPass.total, 4);
  assert.equal(byPass.nextOffset, 2);
  assert.equal(
    (await list(admin, "?search=zq95&sort=pass&offset=2")).quizzes.length,
    2,
  );
  assert.deepEqual(
    titles(await list(admin, "?search=zq95&sort=tried&limit=1")),
    ["Beta easy one"],
  );
  // The open quiz is found whatever the filters say.
  assert.deepEqual(titles(await list(admin, `?quizId=${hard}&search=zzz`)), [
    "Alpha hard one",
  ]);
});

await test("an instructor sees only the quizzes they wrote, also on their own course", async () => {
  const account = await signedUpLearner(flow, "quizteacher");
  await grantPlatformRole(flow.database, {
    userId: account.userId,
    roleId: SYSTEM_ROLES.instructor.id,
  });
  await flow.database
    .updateTable("courses")
    .set({ creator_id: account.userId })
    .where("id", "=", other.id)
    .execute();
  clearAllCaches();
  const instructor = flow.visitor();
  await instructor.signIn(account.learner.email);

  // The admin's quiz on their course stays hidden, as before.
  assert.equal((await list(instructor)).total, 0);

  // Their quiz on a course that is not theirs: listed, with no results.
  await flow.database
    .updateTable("quizzes")
    .set({ creator_id: account.userId })
    .where("id", "=", hard)
    .execute();
  const data = await list(instructor, "?sort=pass");
  assert.deepEqual(titles(data), ["Alpha hard one"]);
  assert.equal(data.quizzes[0]!.results, null);
  assert.equal(data.summary.passRate, null);
  assert.equal(data.summary.averageScore, null);
  assert.equal(
    (await list(instructor, `?courseIds=${course.id}`)).summary.learners,
    0,
  );
});

await test("someone who may read quizzes but not results is told nothing about learners", async () => {
  const account = await signedUpLearner(flow, "quizreader");
  await grantPlatformRole(flow.database, {
    userId: account.userId,
    roleId: SYSTEM_ROLES.instructor.id,
  });
  const permission = await flow.database
    .selectFrom("permissions")
    .select("id")
    .where("permission_key", "=", "submission.read")
    .executeTakeFirstOrThrow();
  const removed = await flow.database
    .deleteFrom("role_permissions")
    .where("role_id", "=", SYSTEM_ROLES.instructor.id)
    .where("permission_id", "=", permission.id)
    .returningAll()
    .execute();
  try {
    await flow.database
      .updateTable("quizzes")
      .set({ creator_id: account.userId })
      .where("id", "=", easy)
      .execute();
    clearAllCaches();
    const reader = flow.visitor();
    await reader.signIn(account.learner.email);

    const data = await list(reader);
    assert.equal(data.canSeeResults, false);
    assert.equal(data.quizzes[0]!.results, null);
    assert.deepEqual(data.summary, {
      totalQuizzes: 1,
      learners: null,
      averageScore: null,
      passRate: null,
    });
    // Both orders are made of results.
    for (const sort of ["pass", "tried"]) {
      const ordered = await reader.get(`/v1/quizzes/overview?sort=${sort}`);
      assert.equal(ordered.status, 403, JSON.stringify(ordered.body));
    }
  } finally {
    await flow.database
      .insertInto("role_permissions")
      .values(removed)
      .execute();
    clearAllCaches();
  }
});

await test("a lesson says whether it is out and whose results are readable, and keeps a draft course to itself", async () => {
  const account = await signedUpLearner(flow, "quizauthor");
  await grantPlatformRole(flow.database, {
    userId: account.userId,
    roleId: SYSTEM_ROLES.instructor.id,
  });
  const theirs = await createCourse(flow, {
    pricing: "free",
    title: "Author's course",
    lessons: [{}],
  });
  const foreign = await createCourse(flow, {
    pricing: "free",
    title: "Hidden draft course",
    lessons: [{}],
  });
  await flow.database
    .updateTable("courses")
    .set({ creator_id: account.userId })
    .where("id", "=", theirs.id)
    .execute();
  const quizId = await newQuiz("Zeta on two courses");
  await attach(theirs, 0, quizId);
  const version = await flow.database
    .selectFrom("quiz_versions")
    .select("id")
    .where("quiz_id", "=", quizId)
    .where("published_at", "is not", null)
    .executeTakeFirstOrThrow();
  const second = await admin.post(
    `/v1/courses/${foreign.id}/lessons/${foreign.lessons[0]!.id}/quiz-assignment`,
    { quizVersionId: version.id },
  );
  assert.equal(second.status, 201, JSON.stringify(second.body));
  await flow.database
    .updateTable("quizzes")
    .set({ creator_id: account.userId })
    .where("id", "=", quizId)
    .execute();
  await flow.database
    .updateTable("courses")
    .set({ status: "draft" })
    .where("id", "=", foreign.id)
    .execute();
  clearAllCaches();
  const author = flow.visitor();
  await author.signIn(account.learner.email);

  const read = async (client: FlowClient) => {
    const data = await list(client, `?quizId=${quizId}`);
    const lessons = data.quizzes[0]!.lessons;
    const on = (id: string) => lessons.find((l) => l.courseId === id)!;
    const card = (id: string) => data.courses.find((c) => c.id === id)!;
    return { data, on, card };
  };
  const seen = await read(author);
  assert.deepEqual(
    [seen.on(theirs.id).live, seen.on(theirs.id).resultsVisible],
    [true, true],
  );
  assert.deepEqual(
    [seen.on(foreign.id).live, seen.on(foreign.id).resultsVisible],
    [false, false],
  );
  assert.deepEqual(
    [seen.card(foreign.id).title, seen.card(foreign.id).thumbnailUrl],
    ["A draft course", null],
  );
  assert.equal(seen.on(foreign.id).lessonTitle, "Lesson");
  assert.equal((await list(author, "?search=hidden+draft")).total, 0);
  // Archived is kept from them the same way.
  await flow.database
    .updateTable("courses")
    .set({ status: "archived" })
    .where("id", "=", foreign.id)
    .execute();
  clearAllCaches();
  const archived = await read(author);
  assert.deepEqual(
    [
      archived.card(foreign.id).title,
      archived.card(foreign.id).thumbnailUrl,
      archived.on(foreign.id).lessonTitle,
    ],
    ["An archived course", null, "Lesson"],
  );
  assert.equal((await list(author, "?search=hidden+draft")).total, 0);
  // Who may see the course sees its name.
  assert.equal(
    (await read(admin)).card(foreign.id).title,
    "Hidden draft course",
  );
});

await test("a deleted lesson's quiz link shows and counts nothing", async () => {
  const gone = await createCourse(flow, {
    pricing: "free",
    title: "Shrinking course",
    lessons: [{}, {}],
  });
  const quizId = await newQuiz("Eta on a lesson that goes");
  await take(gone, await attach(gone, 1, quizId), true);
  const removed = await admin.delete(
    `/v1/courses/${gone.id}/lessons/${gone.lessons[1]!.id}`,
  );
  assert.equal(removed.status, 200, JSON.stringify(removed.body));

  const data = await list(admin, `?quizId=${quizId}`);
  assert.deepEqual(data.quizzes[0]!.lessons, []);
  assert.equal(data.quizzes[0]!.results!.attempted, 0);
  assert.equal(
    (await list(admin, `?courseIds=${gone.id}`)).summary.passRate,
    null,
  );
});

await test("an attempt that ran out of time is failed everywhere, and an open one leaves the rates alone", async () => {
  const timed = await createCourse(flow, {
    pricing: "free",
    title: "Timed course",
    lessons: [{}],
  });
  const quizId = await newQuiz("Theta timed");
  const on = await attach(timed, 0, quizId);
  const passer = await take(timed, on, true);
  const late = await take(timed, on, true);
  await flow.database
    .updateTable("quiz_assignments")
    // With a pass mark of 0, "no score" must still not pass.
    .set({ max_attempts: 2, pass_percentage: 0 })
    .where("id", "=", on)
    .execute();
  clearAllCaches();
  // As the clock closes an attempt: expired, with no score.
  const lateId = (await late.whoAmI())!;
  await flow.database
    .updateTable("quiz_attempts")
    .set({
      status: "expired",
      score_obtained: null,
      score_percentage: null,
      is_passed: null,
    })
    .where("assignment_id", "=", on)
    .where("user_id", "=", lateId)
    .execute();
  // The one who passed starts again: nothing to show for this attempt yet.
  const again = await passer.post(`/v1/quiz-assignments/${on}/attempts`, {});
  assert.ok(again.body.data, JSON.stringify(again.body));

  const row = (await list(admin, `?quizId=${quizId}`)).quizzes[0]!;
  assert.deepEqual(
    [row.results!.passed, row.results!.failed, row.results!.averageScore],
    [0, 1, 100],
  );
  const analytics = await admin.get<{
    passed: number;
    failed: number;
    averageScore: number;
    scoredAttempts: number;
  }>(`/v1/quiz-assignments/${on}/analytics`);
  const data = analytics.body.data!;
  assert.deepEqual(
    [data.passed, data.failed, data.averageScore, data.scoredAttempts],
    [0, 1, 100, 1],
  );
  const report = await admin.get<{
    quizzes: { assignmentId: string; status: string }[];
  }>(`/v1/students/${lateId}/quiz-report`);
  assert.equal(
    report.body.data!.quizzes.find((q) => q.assignmentId === on)!.status,
    "failed",
  );
  const whole = await admin.get<{
    passRate: number;
    quizzes: { passRate: number }[];
  }>(`/v1/courses/${timed.id}/quiz-analytics`);
  assert.equal(whole.status, 200, JSON.stringify(whole.body));
  assert.deepEqual(
    [whole.body.data!.passRate, whole.body.data!.quizzes[0]!.passRate],
    [0, 0],
  );
});

await test("a learner has no list", async () => {
  const { client } = await signedUpLearner(flow, "quiznobody");
  const response = await client.get("/v1/quizzes/overview");
  assert.equal(response.status, 403);
});

await test("an answer nobody has checked yet is neither passed nor failed", async () => {
  const quizId = await newQuiz("Epsilon being checked");
  const checked = await createCourse(flow, {
    pricing: "free",
    title: "Written course",
    lessons: [{}],
  });
  const on = await attach(checked, 0, quizId);
  await take(checked, on, true);
  await take(checked, on, false);
  // As a written answer waits for its score: handed in, no score, a check due.
  const waiting = await flow.database
    .selectFrom("quiz_attempts")
    .select(["id", "user_id"])
    .where("assignment_id", "=", on)
    .where("score_percentage", ">", 50)
    .executeTakeFirstOrThrow();
  await flow.database
    .updateTable("quiz_attempts")
    .set({
      status: "submitted",
      score_obtained: null,
      score_percentage: null,
      is_passed: null,
      grading_next_at: new Date(Date.now() + 86_400_000),
    })
    .where("id", "=", waiting.id)
    .execute();

  const analytics = await admin.get<{
    attempted: number;
    passed: number;
    failed: number;
    beingChecked: number;
    notAttempted: number;
    assignedStudents: number;
    averageScore: number;
    students: {
      studentId: string;
      status: string;
      latestScore: number | null;
      latestMarks: unknown;
    }[];
  }>(`/v1/quiz-assignments/${on}/analytics`);
  assert.equal(analytics.status, 200, JSON.stringify(analytics.body));
  const data = analytics.body.data!;
  assert.deepEqual(
    [data.attempted, data.passed, data.failed, data.beingChecked],
    [2, 0, 1, 1],
  );
  assert.equal(
    data.passed + data.failed + data.beingChecked + data.notAttempted,
    data.assignedStudents,
  );
  assert.equal(data.averageScore, 0);
  const student = data.students.find((s) => s.studentId === waiting.user_id)!;
  assert.deepEqual(
    [student.status, student.latestScore, student.latestMarks],
    ["being_checked", null, null],
  );

  const report = await admin.get<{
    completedQuizzes: number;
    quizzes: { assignmentId: string; status: string }[];
  }>(`/v1/students/${waiting.user_id}/quiz-report`);
  assert.equal(report.status, 200, JSON.stringify(report.body));
  assert.equal(
    report.body.data!.quizzes.find((q) => q.assignmentId === on)!.status,
    "being_checked",
  );
  assert.equal(report.body.data!.completedQuizzes, 0);

  const row = (await list(admin, `?quizId=${quizId}`)).quizzes[0]!;
  assert.deepEqual(
    [row.results!.attempted, row.results!.passed, row.results!.failed],
    [2, 0, 1],
  );
});

await test("a student's other quizzes are only ones that open with them on it", async () => {
  const mine = await createCourse(flow, {
    pricing: "free",
    title: "Report course",
    lessons: [{}, {}, {}, {}],
  });
  const done = await newQuiz("Iota taken");
  const doneOn = await attach(mine, 0, done);
  const open = await newQuiz("Kappa untaken");
  const openOn = await attach(mine, 1, open);
  const hidden = await newQuiz("Lambda back to draft");
  const hiddenOn = await attach(mine, 2, hidden);
  const lost = await newQuiz("Mu taken, lesson gone");
  const lostOn = await attach(mine, 3, lost);
  const client = await take(mine, doneOn, true);
  const second = await client.post<{ id: string }>(
    `/v1/quiz-assignments/${lostOn}/attempts`,
    {},
  );
  assert.ok(second.body.data, JSON.stringify(second.body));
  await flow.database
    .updateTable("quizzes")
    .set({ status: "draft" })
    .where("id", "=", hidden)
    .execute();
  const removed = await admin.delete(
    `/v1/courses/${mine.id}/lessons/${mine.lessons[3]!.id}`,
  );
  assert.equal(removed.status, 200, JSON.stringify(removed.body));
  clearAllCaches();

  const report = await admin.get<{
    quizzes: { assignmentId: string; quizId?: string }[];
  }>(`/v1/students/${(await client.whoAmI())!}/quiz-report`);
  assert.equal(report.status, 200, JSON.stringify(report.body));
  const rows = new Map(
    report.body.data!.quizzes.map((row) => [row.assignmentId, row.quizId]),
  );
  assert.equal(rows.get(doneOn), done);
  assert.equal(rows.get(openOn), open);
  // A draft nobody can take, and a course they are not in.
  assert.equal(rows.has(hiddenOn), false);
  assert.equal(rows.has(hardOn), false);
  assert.equal(rows.size, 3);
  // Their history stays, but there is no quiz page to open.
  assert.equal(rows.has(lostOn), true);
  assert.equal(rows.get(lostOn), undefined);
});

await test("a lesson is out only when a learner can start its quiz now", async () => {
  const shut = await createCourse(flow, {
    pricing: "free",
    title: "Shut quizzes course",
    lessons: [{}, {}, {}],
  });
  const later = await newQuiz("Nu opens later");
  const laterOn = await attach(shut, 0, later);
  const ended = await newQuiz("Xi has ended");
  const endedOn = await attach(shut, 1, ended);
  const usual = await newQuiz("Omicron usual");
  await attach(shut, 2, usual);
  const dated = (id: string, set: Record<string, Date>) =>
    flow.database
      .updateTable("quiz_assignments")
      .set(set)
      .where("id", "=", id)
      .execute();
  await dated(laterOn, { available_from: new Date(Date.now() + 86_400_000) });
  await dated(endedOn, { available_until: new Date(Date.now() - 86_400_000) });
  const live = async (id: string) =>
    (await list(admin, `?quizId=${id}`)).quizzes[0]!.lessons[0]!.live;
  assert.deepEqual(
    [await live(later), await live(ended), await live(usual)],
    [false, false, true],
  );
  // The course's own switch for its quizzes.
  await flow.database
    .insertInto("course_settings")
    .values({
      id: randomUUID(),
      course_id: shut.id,
      quizzes_published: false,
    })
    .onConflict((conflict) =>
      conflict.column("course_id").doUpdateSet({ quizzes_published: false }),
    )
    .execute();
  clearAllCaches();
  assert.equal(await live(usual), false);
});

await test("order by name counts the numbers in a name as numbers", async () => {
  for (const title of ["Num S1L10", "Num S1L7"]) await newQuiz(title);
  assert.deepEqual(titles(await list(admin, "?search=zq95+num&sort=name")), [
    "Num S1L7",
    "Num S1L10",
  ]);
});

await flow.close();
