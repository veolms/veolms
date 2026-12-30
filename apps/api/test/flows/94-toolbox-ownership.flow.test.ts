/**
 * VeoAI toolbox ownership (chat-first design, P1).
 *
 * Creator B calls every VeoAI job that takes an id with creator A's course,
 * lessons and quiz: every one is refused, audited as refused, and makes
 * nothing. The list comes from the registry, so a new job with an id fails
 * here until it has a case. Also: the audit cannot be changed or deleted,
 * learner codes are per staff person, and a confirm request is its
 * person's only.
 */
import "./setup/mcp-env.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

import { clearAllCaches } from "@veolms/api-core";
import { grantPlatformRole } from "@veolms/database";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import { createCourse } from "./setup/flow-courses.ts";
import { takeABreak } from "./setup/flow-tool-calls.ts";
import { SYSTEM_ROLES } from "../../../../packages/database/src/seed/rbac.ts";

// App modules load after the flow setup has pointed the settings at the
// flow database (as 11-email-lanes does).
const { createPendingActionService } =
  await import("../../src/modules/veo-ai/confirm/pending-actions.service.ts");
const { codesFor, learnerOf } =
  await import("../../src/modules/veo-ai/tools/learner-codes.repository.ts");
const { VEO_AI_TOOLS } =
  await import("../../src/modules/veo-ai/tools/tools.ts");

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);

async function instructor(name: string) {
  const person = await signedUpLearner(flow, name);
  await grantPlatformRole(flow.database, {
    userId: person.userId,
    roleId: SYSTEM_ROLES.instructor.id,
  });
  return person;
}

const creatorA = await instructor("ownera");
const creatorB = await instructor("ownerb");
const courseA = await createCourse(flow, {
  title: "Owner A's course",
  lessons: [{}, {}],
});
await flow.database
  .updateTable("courses")
  .set({ creator_id: creatorA.userId })
  .where("id", "=", courseA.id)
  .execute();
clearAllCaches();
const asA = flow.visitor();
await asA.signIn(creatorA.learner.email);
const asB = flow.visitor();
await asB.signIn(creatorB.learner.email);

// The lessons' videos are A's too.
const mediaA = courseA.lessons[0]!.mediaId!;
await flow.database
  .updateTable("media_assets")
  .set({ owner_id: creatorA.userId })
  .where("id", "=", mediaA)
  .execute();
const quizLesson = courseA.lessons[0]!.id;
const emptyLesson = courseA.lessons[1]!.id;
const question = {
  questionType: "single_choice",
  prompt: "What does `await` wait for?",
  points: 1,
  options: [
    { text: "A promise to settle", isCorrect: true },
    { text: "A timer", isCorrect: false },
  ],
};

// A published quiz on A's first lesson.
const created = await admin.post<{ id: string }>("/v1/quizzes/complete", {
  title: "Await",
  questions: [question],
});
assert.equal(created.status, 201, JSON.stringify(created.body));
const published = await admin.post<{
  versions: { id: string; publishedAt: string | null }[];
}>(`/v1/quizzes/${created.body.data!.id}/publish`);
const versionId = published.body.data!.versions.find(
  (version) => version.publishedAt,
)!.id;
const attached = await admin.post(
  `/v1/courses/${courseA.id}/lessons/${quizLesson}/quiz-assignment`,
  { quizVersionId: versionId },
);
assert.equal(attached.status, 201, JSON.stringify(attached.body));

/** For every job that takes an id: an input aimed at A's things. */
const onA: Record<string, Record<string, unknown>> = {
  get_course_outline: { courseId: courseA.id },
  get_lecture_material: { courseId: courseA.id, lessonId: quizLesson },
  get_confusion_summary: { courseId: courseA.id, lessonId: quizLesson },
  check_quiz: {
    courseId: courseA.id,
    lessonId: quizLesson,
    withoutTranscript: true,
    questions: [{ ...question, prompt: "A fresh question?" }],
  },
  save_quiz_draft: {
    courseId: courseA.id,
    lessonId: emptyLesson,
    withoutTranscript: true,
    questions: [{ ...question, prompt: "A fresh question?" }],
  },
};
const lessonOfA = { courseId: courseA.id, lessonId: quizLesson };
Object.assign(onA, {
  courses_open: { courseId: courseA.id },
  courses_public_page: { courseId: courseA.id },
  courses_check_before_publish: { courseId: courseA.id },
  courses_preview: { courseId: courseA.id },
  courses_uses: { courseId: courseA.id, kind: "lesson", id: quizLesson },
  courses_lesson_content: lessonOfA,
  courses_notes_draft: lessonOfA,
  courses_notes_link_options: lessonOfA,
  courses_settings: { courseId: courseA.id },
  courses_access_and_price: { courseId: courseA.id },
  courses_media_status: { mediaId: mediaA },
  courses_upload_status: { mediaId: mediaA },
  courses_static_page_status: { courseId: courseA.id },
});
// Every action, and every other job with an example: aimed at A's things.
const labOfA = await admin.post<{ id: string }>(
  `/v1/courses/${courseA.id}/coding-exercises`,
  { lessonId: quizLesson, title: "A's lab", kind: "node" },
);
assert.equal(labOfA.status, 201, JSON.stringify(labOfA.body));
const couponOfA = await admin.post<{ id: string }>("/v1/coupons", {
  code: `OFA${process.pid}`,
  discountType: "percentage",
  discountValue: 10,
  startsAt: new Date().toISOString(),
  expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  restrictedCourseIds: [courseA.id],
});
assert.equal(couponOfA.status, 200, JSON.stringify(couponOfA.body));
const idsOfA = {
  courseId: courseA.id,
  lessonId: quizLesson,
  quizId: created.body.data!.id,
  labId: labOfA.body.data!.id,
  couponId: couponOfA.body.data!.id,
};
const takes = (tool: (typeof VEO_AI_TOOLS)[number], key: string) =>
  key in ((tool.input as unknown as { shape?: object }).shape ?? {});
for (const tool of VEO_AI_TOOLS)
  if (tool.help && tool.name in onA === false) {
    const example = tool.help.example as object;
    onA[tool.name] = {
      ...example,
      ...Object.fromEntries(
        Object.entries(idsOfA).filter(
          // A course to look in may be left out: here it is A's.
          ([key]) => key in example || (key === "courseId" && takes(tool, key)),
        ),
      ),
    };
  }
const ID_FIELDS = [
  "courseId",
  "lessonId",
  "quizId",
  "labId",
  "couponId",
  "mediaId",
];
const takesId = VEO_AI_TOOLS.filter((tool) =>
  ID_FIELDS.some((key) => takes(tool, key)),
);

await test("every job that takes an id has a case here", () => {
  assert.ok(takesId.length >= 5);
  for (const tool of takesId)
    assert.ok(onA[tool.name], `${tool.name} takes an id: add it to onA`);
});

await test("creator B is refused every job on creator A's things; nothing is made", async () => {
  const quizzesBefore = await flow.database
    .selectFrom("quizzes")
    .select("id")
    .execute();
  for (const tool of takesId) {
    await takeABreak(flow, creatorB.userId);
    const response = await asB.post(
      `/v1/veo-ai/tools/${tool.name}`,
      onA[tool.name],
    );
    assert.ok(
      response.status === 403 || response.status === 404,
      `${tool.name}: ${response.status} ${JSON.stringify(response.body)}`,
    );
  }
  const audit = await flow.database
    .selectFrom("veo_ai_tool_calls")
    .select(["tool", "outcome", "finished_at"])
    .where("user_id", "=", creatorB.userId)
    .execute();
  assert.deepEqual(
    audit.map((row) => row.tool).sort(),
    takesId.map((tool) => tool.name).sort(),
  );
  assert.ok(audit.every((row) => row.outcome === "refused" && row.finished_at));
  const quizzesAfter = await flow.database
    .selectFrom("quizzes")
    .select("id")
    .execute();
  assert.equal(quizzesAfter.length, quizzesBefore.length);
});

await test("creator B cannot ask about A's lesson import either", async () => {
  const response = await asB.post(
    "/v1/veo-ai/tools/courses_media_status",
    lessonOfA,
  );
  assert.equal(response.status, 403, JSON.stringify(response.body));
});

await test("creator A reaches their own course, and its lessons, prices and video", async () => {
  for (const name of [
    "courses_open",
    "courses_public_page",
    "courses_check_before_publish",
    "courses_uses",
    "courses_lesson_content",
    "courses_notes_draft",
    "courses_notes_link_options",
    "courses_settings",
    "courses_access_and_price",
    "courses_media_status",
    "courses_static_page_status",
  ]) {
    const answer = await asA.post(`/v1/veo-ai/tools/${name}`, onA[name]);
    assert.equal(answer.status, 200, `${name}: ${JSON.stringify(answer.body)}`);
  }
});

await test("creator A reaches their own course outline", async () => {
  const own = await asA.post(
    "/v1/veo-ai/tools/get_course_outline",
    onA.get_course_outline,
  );
  assert.equal(own.status, 200, JSON.stringify(own.body));
});

await test("a finished audit row cannot be changed, and no row can be deleted", async () => {
  const made = await asB.post("/v1/veo-ai/tools/list_my_courses", {});
  assert.equal(made.status, 200, JSON.stringify(made.body));
  const row = await flow.database
    .selectFrom("veo_ai_tool_calls")
    .select("id")
    .where("user_id", "=", creatorB.userId)
    .executeTakeFirstOrThrow();
  await assert.rejects(
    flow.database
      .updateTable("veo_ai_tool_calls")
      .set({ outcome: "ok" })
      .where("id", "=", row.id)
      .execute(),
    /append only/u,
  );
  await assert.rejects(
    flow.database
      .deleteFrom("veo_ai_tool_calls")
      .where("id", "=", row.id)
      .execute(),
    /append only/u,
  );
});

await test("learner codes: one per staff person and learner, kept, and only theirs", async () => {
  const learner = await signedUpLearner(flow, "codedlearner");
  const [first, again, other] = await Promise.all([
    codesFor(flow.database, creatorA.userId, [learner.userId]),
    codesFor(flow.database, creatorA.userId, [learner.userId]),
    codesFor(flow.database, creatorB.userId, [learner.userId]),
  ]);
  const code = first.get(learner.userId)!;
  assert.match(code, /^L-[A-Z2-9]{6}$/u);
  assert.equal(again.get(learner.userId), code);
  assert.notEqual(other.get(learner.userId), code);
  assert.equal(
    (await learnerOf(flow.database, creatorA.userId, code))?.id,
    learner.userId,
  );
  assert.equal(await learnerOf(flow.database, creatorB.userId, code), null);
});

await test("a confirm request is its person's only, expires after 24 hours, and at most 30 wait", async () => {
  let now = new Date();
  const service = createPendingActionService({
    database: flow.database,
    now: () => now,
  });
  const request = {
    door: "courses_change" as const,
    action: "publish_course",
    courseId: courseA.id,
    input: { courseId: courseA.id },
    stamp: "stamp-1",
    summary: "Publish 'Owner A's course'.",
    pageSummary: "Publish 'Owner A's course'.",
    proof: false,
  };
  const asked = await service.create({ id: creatorA.userId }, request);
  assert.equal(asked.status, "waiting_for_confirm");
  const expires = new Date(asked.expiresAt).getTime() - now.getTime();
  assert.equal(expires, 24 * 3_600_000);

  await assert.rejects(
    service.get({ id: creatorB.userId }, asked.confirmId),
    (error: { statusCode: number }) => error.statusCode === 404,
  );
  const own = await service.get({ id: creatorA.userId }, asked.confirmId);
  assert.equal(own.state, "waiting");
  assert.equal(service.isCurrent(own, "stamp-1"), true);
  assert.equal(service.isCurrent(own, "stamp-2"), false);

  for (let index = 1; index < 30; index += 1)
    await service.create({ id: creatorA.userId }, request);
  await assert.rejects(
    service.create({ id: creatorA.userId }, request),
    (error: { statusCode: number; code: string }) =>
      error.statusCode === 429 && error.code === "VEO_AI_CONFIRM_LIMIT",
  );

  now = new Date(now.getTime() + 25 * 3_600_000);
  const expired = await service.get({ id: creatorA.userId }, asked.confirmId);
  assert.equal(expired.state, "expired");
  assert.deepEqual(await service.listOpen({ id: creatorA.userId }), []);
  // Expired ones free the room again.
  await service.create({ id: creatorA.userId }, request);
});

await flow.close();
