/**
 * VeoAI tools through the staff route `POST /v1/veo-ai/tools/:name`.
 *
 * Staff read a course and save quiz drafts with the same permission checks
 * the editors use; every call leaves one audit row. An instructor reaches
 * only their own course, a learner or a signed-out visitor nothing. A save
 * runs the quiz gate first and never touches what learners see.
 */
import "./setup/mcp-env.ts";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "node:test";

import { clearAllCaches } from "@veolms/api-core";
import { grantPlatformRole } from "@veolms/database";

import { SYSTEM_ROLES } from "../../../../packages/database/src/seed/rbac.ts";
import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
  type FlowClient,
} from "./setup/flow-app.ts";
import { createCourse, enrollForFree } from "./setup/flow-courses.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);

const courseA = await createCourse(flow, {
  title: "Tools course A",
  pricing: "free",
  lessons: [{ preview: true }, {}, {}],
});
const courseB = await createCourse(flow, { title: "Tools course B" });

const teacher = await signedUpLearner(flow, "toolteacher");
await grantPlatformRole(flow.database, {
  userId: teacher.userId,
  roleId: SYSTEM_ROLES.instructor.id,
});
await flow.database
  .updateTable("courses")
  .set({ creator_id: teacher.userId })
  .where("id", "=", courseA.id)
  .execute();
clearAllCaches();
const instructor = flow.visitor();
await instructor.signIn(teacher.learner.email);

const {
  client: learner,
  learner: learnerNames,
  userId: learnerId,
} = await signedUpLearner(flow, "toollearner");
assert.equal((await enrollForFree(learner, courseA)).status, 200);

async function call<T = Record<string, unknown>>(
  client: FlowClient,
  name: string,
  input: Record<string, unknown> = {},
) {
  return await client.post<T>(`/v1/veo-ai/tools/${name}`, input);
}

const auditOf = (userId: string) =>
  flow.database
    .selectFrom("veo_ai_tool_calls")
    .selectAll()
    .where("user_id", "=", userId)
    .orderBy("created_at")
    .execute();

const question = (prompt: string) => ({
  questionType: "single_choice",
  prompt,
  points: 1,
  explanation: "The lecture shows it.",
  options: [
    { text: "Runs code after a delay", isCorrect: true },
    { text: "Stops the program", isCorrect: false },
    { text: "Starts a new thread", isCorrect: false },
  ],
});

const LIVE_PROMPT = "What does `setTimeout` do?";
const quizLesson = courseA.lessons[1]!.id;
const emptyLesson = courseA.lessons[2]!.id;

/** A published quiz on a lecture, as the quiz editor makes one. */
async function publishedQuiz(lessonId: string, courseId = courseA.id) {
  const created = await admin.post<{ id: string }>("/v1/quizzes/complete", {
    title: "Timers",
    questions: [question(LIVE_PROMPT)],
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const quizId = created.body.data!.id;
  const published = await admin.post<{
    versions: { id: string; publishedAt: string | null }[];
  }>(`/v1/quizzes/${quizId}/publish`);
  assert.equal(published.status, 200, JSON.stringify(published.body));
  const versionId = published.body.data!.versions.find(
    (version) => version.publishedAt,
  )!.id;
  const attached = await admin.post(
    `/v1/courses/${courseId}/lessons/${lessonId}/quiz-assignment`,
    { quizVersionId: versionId },
  );
  assert.equal(attached.status, 201, JSON.stringify(attached.body));
  const assignmentId = (attached.body.data as { id: string }).id;
  return { quizId, versionId, assignmentId };
}

/** A new instructor with a course of their own, and nothing counted yet. */
async function ownCourse(label: string, lessons = 1) {
  const person = await signedUpLearner(flow, label);
  await grantPlatformRole(flow.database, {
    userId: person.userId,
    roleId: SYSTEM_ROLES.instructor.id,
  });
  const course = await createCourse(flow, {
    title: `${label} course`,
    lessons: Array.from({ length: lessons }, () => ({})),
  });
  await flow.database
    .updateTable("courses")
    .set({ creator_id: person.userId })
    .where("id", "=", course.id)
    .execute();
  clearAllCaches();
  const client = flow.visitor();
  await client.signIn(person.learner.email);
  return { ...person, client, course };
}

const save = (
  client: FlowClient,
  courseId: string,
  lessonId: string,
  questions: unknown[],
) =>
  call<{ saved: boolean; quizId: string | null }>(client, "save_quiz_draft", {
    courseId,
    lessonId,
    withoutTranscript: true,
    questions,
  });

/** Every question, of every version, of the quiz on a lecture. */
const draftPromptsOf = async (lessonId: string) =>
  (
    await flow.database
      .selectFrom("quiz_assignments as assignment")
      .innerJoin(
        "quiz_versions as version",
        "version.quiz_id",
        "assignment.quiz_id",
      )
      .innerJoin(
        "quiz_questions as question",
        "question.quiz_version_id",
        "version.id",
      )
      .select("question.prompt")
      .where("assignment.lesson_id", "=", lessonId)
      .where("assignment.deleted_at", "is", null)
      .where("version.published_at", "is", null)
      .where("question.deleted_at", "is", null)
      .orderBy("question.position")
      .execute()
  ).map((row) => row.prompt);

await test("an admin lists courses and reads an outline", async () => {
  const listed = await call<{ courses: { id: string }[] }>(
    admin,
    "list_my_courses",
  );
  assert.equal(listed.status, 200, JSON.stringify(listed.body));
  const ids = listed.body.data!.courses.map((course) => course.id);
  assert.ok(ids.includes(courseA.id));
  assert.ok(ids.includes(courseB.id));

  const outline = await call<{
    title: string;
    sections: { lessons: { id: string; hasQuiz: boolean }[] }[];
  }>(admin, "get_course_outline", { courseId: courseA.id });
  assert.equal(outline.status, 200, JSON.stringify(outline.body));
  assert.equal(outline.body.data!.title, "Tools course A");
  assert.deepEqual(
    outline.body.data!.sections.flatMap((section) =>
      section.lessons.map((lesson) => lesson.id),
    ),
    courseA.lessons.map((lesson) => lesson.id),
  );

  const material = await call<{ lessonTitle: string; text: string }>(
    admin,
    "get_lecture_material",
    { courseId: courseA.id, lessonId: quizLesson },
  );
  assert.equal(material.status, 200, JSON.stringify(material.body));
  assert.match(material.body.data!.text, /Tools course A/u);

  const standard = await call<{ writingStyle: string; floor: string[] }>(
    admin,
    "get_house_standard",
    { kind: "quiz" },
  );
  assert.equal(standard.status, 200, JSON.stringify(standard.body));
  assert.match(standard.body.data!.writingStyle, /Answer first/u);

  const rows = await flow.database
    .selectFrom("veo_ai_tool_calls")
    .selectAll()
    .where("tool", "=", "get_course_outline")
    .where("course_id", "=", courseA.id)
    .execute();
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.outcome, "ok");
  assert.equal(rows[0]!.kind, "read");
  assert.equal(rows[0]!.via, "app");
});

await test("an instructor reaches their own course only; another's is refused and audited", async () => {
  const listed = await call<{ courses: { id: string }[] }>(
    instructor,
    "list_my_courses",
  );
  assert.equal(listed.status, 200, JSON.stringify(listed.body));
  const ids = listed.body.data!.courses.map((course) => course.id);
  assert.ok(ids.includes(courseA.id));
  assert.ok(!ids.includes(courseB.id));

  const own = await call(instructor, "get_course_outline", {
    courseId: courseA.id,
  });
  assert.equal(own.status, 200, JSON.stringify(own.body));

  const other = await call(instructor, "get_course_outline", {
    courseId: courseB.id,
  });
  assert.equal(other.status, 403, JSON.stringify(other.body));
  assert.equal(other.body.data, undefined, "no data comes back");
  assert.doesNotMatch(JSON.stringify(other.body), /Tools course B/u);

  const refused = (await auditOf(teacher.userId)).filter(
    (row) => row.course_id === courseB.id,
  );
  assert.equal(refused.length, 1);
  assert.equal(refused[0]!.outcome, "refused");
  assert.equal(refused[0]!.tool, "get_course_outline");
});

await test("a learner and a signed-out visitor are stopped before any tool runs", async () => {
  const asLearner = await call(learner, "get_course_outline", {
    courseId: courseA.id,
  });
  assert.equal(asLearner.status, 403, JSON.stringify(asLearner.body));
  const signedOut = await call(flow.visitor(), "list_my_courses");
  assert.equal(signedOut.status, 401, JSON.stringify(signedOut.body));
  assert.equal((await auditOf(learnerId)).length, 0);
});

await test("the confusion summary holds no learner's name or words", async () => {
  const lessonId = courseA.lessons[0]!.id;
  for (const content of [
    `I am ${learnerNames.displayName}, why are timers late?`,
    `${learnerNames.username} here: SECRET-COMMENT poll or check?`,
    "Is setImmediate a timer?",
  ]) {
    const made = await learner.post(
      `/v1/courses/${courseA.id}/lessons/${lessonId}/threads`,
      {
        courseId: courseA.id,
        lessonId,
        kind: "comment",
        content,
        visibility: "public",
      },
    );
    assert.equal(made.status, 201, JSON.stringify(made.body));
  }
  // The summary as an earlier draft stored it (names already taken out).
  await flow.database
    .insertInto("lesson_confusion_summaries")
    .values({
      lesson_id: lessonId,
      course_id: courseA.id,
      summary: JSON.stringify({
        concepts: [
          {
            concept: "Timer order",
            confuses: "They think timers run first.",
            comments: 3,
            wrongShare: null,
          },
        ],
      }),
      comment_count: 3,
      answer_count: 0,
      input_hash: "flow",
      model: null,
      built_by: null,
    })
    .execute();

  const summary = await call<{ concepts: { concept: string }[] }>(
    admin,
    "get_confusion_summary",
    { courseId: courseA.id, lessonId },
  );
  assert.equal(summary.status, 200, JSON.stringify(summary.body));
  assert.equal(summary.body.data!.concepts[0]!.concept, "Timer order");
  const text = JSON.stringify(summary.body);
  for (const secret of [
    learnerNames.displayName,
    learnerNames.username,
    "SECRET-COMMENT",
  ])
    assert.ok(!text.includes(secret), `${secret} must not come back`);
});

// What learners see on this lecture, for the tests below.
const live = await publishedQuiz(quizLesson);

await test("a draft that repeats a live question is refused with the gate's error; nothing is saved", async () => {
  const versionsBefore = await flow.database
    .selectFrom("quiz_versions")
    .select("id")
    .where("quiz_id", "=", live.quizId)
    .execute();
  const quizzesBefore = await flow.database
    .selectFrom("quizzes")
    .select("id")
    .execute();

  const checked = await call<{ ok: boolean; errors: { index: number }[] }>(
    instructor,
    "check_quiz",
    {
      courseId: courseA.id,
      lessonId: quizLesson,
      withoutTranscript: true,
      questions: [question("What does setTimeout do")],
    },
  );
  assert.equal(checked.status, 200, JSON.stringify(checked.body));
  assert.equal(checked.body.data!.ok, false);

  const saved = await call<{
    saved: boolean;
    quizId: string | null;
    check: { errors: { message: string }[] };
  }>(instructor, "save_quiz_draft", {
    courseId: courseA.id,
    lessonId: quizLesson,
    withoutTranscript: true,
    questions: [question("Why is a timer late?"), question(LIVE_PROMPT)],
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(saved.body.data!.saved, false);
  assert.equal(saved.body.data!.quizId, null);
  assert.match(saved.body.data!.check.errors[0]!.message, /repeats/u);

  const versionsAfter = await flow.database
    .selectFrom("quiz_versions")
    .select("id")
    .where("quiz_id", "=", live.quizId)
    .execute();
  assert.equal(versionsAfter.length, versionsBefore.length);
  assert.equal(
    (await flow.database.selectFrom("quizzes").select("id").execute()).length,
    quizzesBefore.length,
  );
});

await test("a good draft is saved as a draft; the published quiz stays as learners see it", async () => {
  const assignment = await flow.database
    .selectFrom("quiz_assignments")
    .select(["quiz_id", "quiz_version_id"])
    .where("lesson_id", "=", quizLesson)
    .where("deleted_at", "is", null)
    .executeTakeFirstOrThrow();

  // A lecture that has a quiz: the questions go to its editable version.
  const added = await call<{ saved: boolean; quizId: string }>(
    admin,
    "save_quiz_draft",
    {
      courseId: courseA.id,
      lessonId: quizLesson,
      withoutTranscript: true,
      questions: [question("Why is a timer late?")],
    },
  );
  assert.equal(added.status, 200, JSON.stringify(added.body));
  assert.equal(added.body.data!.saved, true);
  assert.equal(added.body.data!.quizId, assignment.quiz_id);

  const after = await flow.database
    .selectFrom("quiz_assignments")
    .select("quiz_version_id")
    .where("lesson_id", "=", quizLesson)
    .where("deleted_at", "is", null)
    .executeTakeFirstOrThrow();
  assert.equal(after.quiz_version_id, assignment.quiz_version_id);
  const livePrompts = await flow.database
    .selectFrom("quiz_questions")
    .select("prompt")
    .where("quiz_version_id", "=", assignment.quiz_version_id)
    .execute();
  assert.deepEqual(
    livePrompts.map((row) => row.prompt),
    [LIVE_PROMPT],
  );
  const draft = await flow.database
    .selectFrom("quiz_versions")
    .select("id")
    .where("quiz_id", "=", assignment.quiz_id)
    .where("published_at", "is", null)
    .executeTakeFirstOrThrow();
  const draftPrompts = await flow.database
    .selectFrom("quiz_questions")
    .select("prompt")
    .where("quiz_version_id", "=", draft.id)
    .where("deleted_at", "is", null)
    .orderBy("position")
    .execute();
  assert.deepEqual(
    draftPrompts.map((row) => row.prompt),
    [LIVE_PROMPT, "Why is a timer late?"],
  );
  const quiz = await flow.database
    .selectFrom("quizzes")
    .select("status")
    .where("id", "=", assignment.quiz_id)
    .executeTakeFirstOrThrow();
  assert.equal(quiz.status, "published");

  // A lecture with no quiz: a new draft quiz, attached and hidden.
  const made = await call<{ saved: boolean; quizId: string }>(
    instructor,
    "save_quiz_draft",
    {
      courseId: courseA.id,
      lessonId: emptyLesson,
      title: "Event loop check",
      withoutTranscript: true,
      questions: [question("Which phase runs timers?")],
    },
  );
  assert.equal(made.status, 200, JSON.stringify(made.body));
  assert.equal(made.body.data!.saved, true);
  const newQuiz = await flow.database
    .selectFrom("quizzes")
    .select(["status", "title", "creator_id"])
    .where("id", "=", made.body.data!.quizId)
    .executeTakeFirstOrThrow();
  assert.equal(newQuiz.status, "draft");
  assert.equal(newQuiz.title, "Event loop check");
  assert.equal(newQuiz.creator_id, teacher.userId);
  const attached = await flow.database
    .selectFrom("quiz_assignments")
    .select("quiz_id")
    .where("lesson_id", "=", emptyLesson)
    .where("deleted_at", "is", null)
    .executeTakeFirstOrThrow();
  assert.equal(attached.quiz_id, made.body.data!.quizId);

  const saves = (await auditOf(teacher.userId)).filter(
    (row) => row.tool === "save_quiz_draft",
  );
  assert.ok(saves.every((row) => row.kind === "change"));
});

await test("saving the same questions again is refused: the lecture's draft counts as already asked", async () => {
  // A hidden draft quiz, and a published quiz's editable version: neither is
  // what learners see, both already hold these.
  const { client, course } = await ownCourse("asksagain", 2);
  const [withQuiz, without] = course.lessons.map((lesson) => lesson.id);
  await publishedQuiz(withQuiz!, course.id);
  for (const [lessonId, prompt] of [
    [without!, "Which phase runs timers?"],
    [withQuiz!, "Why is a timer late?"],
  ] as const) {
    const questions = [question(prompt)];
    // The admin, whose quiz the published one is.
    const first = await save(admin, course.id, lessonId, questions);
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.equal(first.body.data!.saved, true);
    const checked = await call<{ ok: boolean }>(client, "check_quiz", {
      courseId: course.id,
      lessonId,
      withoutTranscript: true,
      questions,
    });
    assert.equal(checked.status, 200, JSON.stringify(checked.body));
    assert.equal(checked.body.data!.ok, false, `check: ${prompt}`);
    const again = await save(client, course.id, lessonId, questions);
    assert.equal(again.status, 200, JSON.stringify(again.body));
    assert.equal(again.body.data!.saved, false, `save: ${prompt}`);
  }
});

await test("prints each job's answer size on the seeded course (no limit)", async () => {
  const lecture = { courseId: courseA.id, lessonId: quizLesson };
  const draft = {
    ...lecture,
    withoutTranscript: true,
    questions: [question(LIVE_PROMPT)],
  };
  const calls: [string, Record<string, unknown>][] = [
    ["list_my_courses", {}],
    ["get_course_outline", { courseId: courseA.id }],
    ["get_lecture_material", lecture],
    ["get_confusion_summary", lecture],
    ["get_house_standard", { kind: "quiz" }],
    ["check_quiz", draft],
    // Repeats a live question, so the gate refuses it and nothing is saved.
    ["save_quiz_draft", draft],
  ];
  const lines: string[] = [];
  for (const [name, input] of calls) {
    const answer = await call(admin, name, input);
    assert.equal(answer.status, 200, `${name}: ${JSON.stringify(answer.body)}`);
    lines.push(`${name}: ${JSON.stringify(answer.body.data).length} chars`);
  }
  console.log(`VeoAI answer sizes:\n${lines.join("\n")}`);
});

await test("calls sent all at once cannot pass the per-minute limit", async () => {
  const busy = await signedUpLearner(flow, "toolbusy");
  await grantPlatformRole(flow.database, {
    userId: busy.userId,
    roleId: SYSTEM_ROLES.instructor.id,
  });
  clearAllCaches();
  const client = flow.visitor();
  await client.signIn(busy.learner.email);

  const statuses = (
    await Promise.all(
      Array.from({ length: 40 }, () => call(client, "list_my_courses")),
    )
  ).map((response) => response.status);
  assert.equal(statuses.filter((status) => status === 200).length, 30);
  assert.equal(statuses.filter((status) => status === 429).length, 10);
  assert.equal((await auditOf(busy.userId)).length, 40);
});

await test("owning a course is not enough to save a quiz: the quiz permissions are needed too", async () => {
  // A thumbnail editor may read courses but not make quizzes, even on a
  // course they created.
  const person = await signedUpLearner(flow, "toolthumb");
  await grantPlatformRole(flow.database, {
    userId: person.userId,
    roleId: SYSTEM_ROLES.thumbnail_editor.id,
  });
  const own = await createCourse(flow, { title: "Thumbs course" });
  await flow.database
    .updateTable("courses")
    .set({ creator_id: person.userId })
    .where("id", "=", own.id)
    .execute();
  clearAllCaches();
  const editor = flow.visitor();
  await editor.signIn(person.learner.email);
  const before = await flow.database
    .selectFrom("quizzes")
    .select("id")
    .execute();
  const saved = await call(editor, "save_quiz_draft", {
    courseId: own.id,
    lessonId: own.lessons[0]!.id,
    withoutTranscript: true,
    questions: [question("What is a thumbnail?")],
  });
  assert.equal(saved.status, 403, JSON.stringify(saved.body));
  const after = await flow.database
    .selectFrom("quizzes")
    .select("id")
    .execute();
  assert.equal(after.length, before.length, "no quiz was made");
});

await test("two saves on one lecture at the same moment leave one quiz", async () => {
  const fresh = await createCourse(flow, { title: "Race course" });
  const lessonId = fresh.lessons[0]!.id;
  const answers = await Promise.all(
    ["Why is a timer late?", "What runs first?"].map((prompt) =>
      call<{ saved: boolean; quizId: string | null }>(
        admin,
        "save_quiz_draft",
        {
          courseId: fresh.id,
          lessonId,
          withoutTranscript: true,
          questions: [question(prompt)],
        },
      ),
    ),
  );
  for (const answer of answers)
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
  const attached = await flow.database
    .selectFrom("quiz_assignments")
    .select("quiz_id")
    .where("lesson_id", "=", lessonId)
    .where("deleted_at", "is", null)
    .execute();
  assert.equal(attached.length, 1, "one quiz on the lecture");
  assert.deepEqual(
    new Set(answers.map((answer) => answer.body.data!.quizId)),
    new Set([attached[0]!.quiz_id]),
    "both questions went to that quiz",
  );
});

await test("subtitles made for an earlier video do not count", async () => {
  const lesson = courseA.lessons[0]!;
  assert.ok(lesson.mediaId, "the lecture has a video");
  const other = await flow.database
    .selectFrom("media_assets")
    .select("id")
    .where("id", "!=", lesson.mediaId)
    .executeTakeFirstOrThrow();
  await flow.database
    .insertInto("lesson_subtitles")
    .values({
      id: crypto.randomUUID(),
      lesson_id: lesson.id,
      media_asset_id: other.id,
      language: "en",
      label: "English",
      kind: "subtitles",
      storage_key: "flow/old.vtt",
      source: "flow",
      created_at: new Date(),
      updated_at: new Date(),
    })
    .execute();
  const outline = await call<{
    sections: { lessons: { id: string; hasSubtitles: boolean }[] }[];
  }>(admin, "get_course_outline", { courseId: courseA.id });
  assert.equal(outline.status, 200, JSON.stringify(outline.body));
  const row = outline.body
    .data!.sections.flatMap((section) => section.lessons)
    .find((item) => item.id === lesson.id)!;
  assert.equal(row.hasSubtitles, false);
});

await test("the same save sent twice at the same moment adds the questions once", async () => {
  const { client, course } = await ownCourse("tooltwice");
  const lessonId = course.lessons[0]!.id;
  const answers = await Promise.all(
    [1, 2].map(() =>
      save(client, course.id, lessonId, [question("Why is a timer late?")]),
    ),
  );
  for (const answer of answers)
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
  assert.deepEqual(answers.map((answer) => answer.body.data!.saved).sort(), [
    false,
    true,
  ]);
  // Every version: a second copy would be a new draft version.
  const all = await flow.database
    .selectFrom("quiz_questions as question")
    .innerJoin(
      "quiz_versions as version",
      "version.id",
      "question.quiz_version_id",
    )
    .innerJoin(
      "quiz_assignments as assignment",
      "assignment.quiz_id",
      "version.quiz_id",
    )
    .select("question.id")
    .where("assignment.lesson_id", "=", lessonId)
    .execute();
  assert.equal(all.length, 1, "one question, once");
});

await test("ten saves at the same moment all finish: they do not starve the database pool", async () => {
  const { client, course } = await ownCourse("toolmany", 10);
  const answers = await Promise.all(
    course.lessons.map((lesson, index) =>
      save(client, course.id, lesson.id, [question(`Question ${index}?`)]),
    ),
  );
  for (const answer of answers) {
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    assert.equal(answer.body.data!.saved, true);
  }
});

await test("a quiz taken off a lecture no longer counts as already asked", async () => {
  const { client, course } = await ownCourse("toolremoved");
  const lessonId = course.lessons[0]!.id;
  const live = await publishedQuiz(lessonId, course.id);
  const removed = await admin.delete(
    `/v1/quiz-assignments/${live.assignmentId}`,
  );
  assert.equal(removed.status, 200, JSON.stringify(removed.body));
  const saved = await save(client, course.id, lessonId, [
    question(LIVE_PROMPT),
  ]);
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(saved.body.data!.saved, true, JSON.stringify(saved.body));
  assert.notEqual(saved.body.data!.quizId, live.quizId);
});

await test("option ids in a draft are ignored: two questions using one id are both saved", async () => {
  const { client, course } = await ownCourse("toolids");
  const lessonId = course.lessons[0]!.id;
  const id = crypto.randomUUID();
  const withId = (prompt: string) => {
    const made = question(prompt);
    return {
      ...made,
      options: made.options.map((option, index) =>
        index === 0 ? { ...option, id } : option,
      ),
    };
  };
  // A new quiz first, then more questions into it.
  for (const prompts of [
    ["First one?", "Second one?"],
    ["Third one?", "Fourth one?"],
  ]) {
    const saved = await save(client, course.id, lessonId, prompts.map(withId));
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(saved.body.data!.saved, true);
  }
  assert.deepEqual(await draftPromptsOf(lessonId), [
    "First one?",
    "Second one?",
    "Third one?",
    "Fourth one?",
  ]);
});

await test("adding questions to a quiz needs the question permission, as the editor does", async () => {
  // A role that makes quizzes but may not manage their questions.
  const person = await signedUpLearner(flow, "toolmaker");
  const roleId = crypto.randomUUID();
  await flow.database
    .insertInto("roles")
    .values({ id: roleId, name: `toolmaker_${Date.now()}` })
    .execute();
  const permissions = await flow.database
    .selectFrom("permissions")
    .select("id")
    .where("permission_key", "in", ["course.read", "quiz.create"])
    .execute();
  assert.equal(permissions.length, 2);
  await flow.database
    .insertInto("role_permissions")
    .values(
      permissions.map((permission) => ({
        role_id: roleId,
        permission_id: permission.id,
        effect: "allow" as const,
      })),
    )
    .execute();
  await flow.database
    .insertInto("user_roles")
    .values({ user_id: person.userId, role_id: roleId })
    .execute();
  const course = await createCourse(flow, { title: "Maker course" });
  await flow.database
    .updateTable("courses")
    .set({ creator_id: person.userId })
    .where("id", "=", course.id)
    .execute();
  clearAllCaches();
  const maker = flow.visitor();
  await maker.signIn(person.learner.email);
  const lessonId = course.lessons[0]!.id;
  // Their own quiz, attached to their lecture by an admin.
  const quiz = await publishedQuiz(lessonId, course.id);
  await flow.database
    .updateTable("quizzes")
    .set({ creator_id: person.userId })
    .where("id", "=", quiz.quizId)
    .execute();

  const saved = await save(maker, course.id, lessonId, [
    question("May I add this?"),
  ]);
  assert.equal(saved.status, 403, JSON.stringify(saved.body));
  assert.deepEqual(await draftPromptsOf(lessonId), []);
});

await flow.close();
