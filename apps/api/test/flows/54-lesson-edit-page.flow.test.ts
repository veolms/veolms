/**
 * The Edit lesson page through the real API: a lesson's details carry a
 * version, and a save made from an older copy is refused instead of
 * overwriting what was saved since.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type {
  CourseEditorDataResponse,
  LessonContentsResponse,
} from "@veolms/contracts";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import {
  createCourse,
  enrollForFree,
  type FlowCourse,
} from "./setup/flow-courses.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);

function failsWith(
  response: { status: number; body: { error?: { code?: string } } },
  status: number,
  code: string,
) {
  assert.equal(
    response.status,
    status,
    `answered ${response.status}: ${JSON.stringify(response.body.error)}`,
  );
  assert.equal(response.body.error?.code, code);
}

async function editorLesson(courseId: string, lessonId: string) {
  const response = await admin.get<CourseEditorDataResponse>(
    `/v1/courses/${courseId}/editor`,
  );
  assert.equal(response.status, 200);
  const data = response.body.data!;
  const lesson = data.sections
    .flatMap((section) => section.lessons ?? [])
    .find((candidate) => candidate.id === lessonId)!;
  return {
    lesson,
    courseVersion: data.course.version,
    sectionId: data.sections[0]!.id,
  };
}

await describe("lesson details version", async () => {
  await test("a save from an older copy is refused, and a media-only write or a reorder keeps the version", async () => {
    const course = await createCourse(flow, {
      lessons: [{ video: "ready" }, { video: "ready" }],
    });
    const first = course.lessons[0]!;
    const url = `/v1/courses/${course.id}/lessons/${first.id}`;
    const patch = (payload: Record<string, unknown>) =>
      admin.patch<{ success: boolean; detailsVersion: number }>(url, payload);

    assert.equal(
      (await editorLesson(course.id, first.id)).lesson.detailsVersion,
      0,
    );

    const saved = await patch({
      title: "First save",
      expectedDetailsVersion: 0,
    });
    assert.equal(saved.status, 200);
    assert.equal(saved.body.data?.detailsVersion, 1);

    // A second save from the same older copy is refused and changes nothing.
    failsWith(
      await patch({ title: "Stale save", expectedDetailsVersion: 0 }),
      409,
      "LESSON_CHANGED",
    );
    assert.equal(
      (await editorLesson(course.id, first.id)).lesson.title,
      "First save",
    );

    // Text bumps the version.
    const written = await admin.put<LessonContentsResponse>(
      `${url}/contents/document`,
      { body: "x", expectedDetailsVersion: 1 },
    );
    assert.equal(written.status, 200);
    assert.equal(written.body.data?.detailsVersion, 2);

    // A text save from an older copy is refused and the text is kept.
    failsWith(
      await admin.put(`${url}/contents/document`, {
        body: "stale",
        expectedDetailsVersion: 0,
      }),
      409,
      "LESSON_CHANGED",
    );
    const kept = (await editorLesson(course.id, first.id)).lesson;
    assert.equal(
      kept.contents?.find((c) => c.contentType === "document")?.body,
      "x",
    );
    assert.equal(kept.detailsVersion, 2);

    // A file alone does not.
    const media = await admin.put<LessonContentsResponse>(
      `${url}/contents/video`,
      { mediaId: first.mediaId },
    );
    // 202: a video attached is processed, which is not a save of details.
    assert.equal(media.status, 202);
    assert.equal(media.body.data?.detailsVersion, 2);

    // Neither does moving lessons around.
    const { courseVersion, sectionId } = await editorLesson(
      course.id,
      first.id,
    );
    const reordered = await admin.post(
      `/v1/courses/${course.id}/sections/${sectionId}/lessons/reorder`,
      {
        orderedLessonIds: [course.lessons[1]!.id, first.id],
        version: courseVersion,
      },
    );
    assert.equal(reordered.status, 200);
    assert.equal(
      (await editorLesson(course.id, first.id)).lesson.detailsVersion,
      2,
    );

    const next = await patch({ title: "Third", expectedDetailsVersion: 2 });
    assert.equal(next.status, 200);
    assert.equal(next.body.data?.detailsVersion, 3);
  });

  await test("a save that names no version still works", async () => {
    const course = await createCourse(flow, { lessons: [{}] });
    const lessonId = course.lessons[0]!.id;
    const response = await admin.patch<{ detailsVersion: number }>(
      `/v1/courses/${course.id}/lessons/${lessonId}`,
      { title: "Old caller" },
    );
    assert.equal(response.status, 200);
    assert.equal(response.body.data?.detailsVersion, 1);
  });
});

interface LabAssignment {
  id: string;
  noteOnly: boolean;
  required: boolean;
}
interface LabExercise {
  id: string;
  assignments: LabAssignment[];
  editable: { suiteHash: string };
}
interface LabPractice {
  assignment: { id: string };
  exercise: {
    versionId: string;
    suiteHash: string;
    tests: { cases: { id: string }[] };
  };
}
interface PracticeItems {
  items: { assignmentId: string; title: string }[];
}
interface PracticeStats {
  solved: { easy: number };
  available: { easy: number };
  submissions: number;
  recent: { assignmentId: string }[];
  streak: { current: number };
  calendar: { date: string; submissions: number }[];
}

const SUM_LAB_CONTENT = {
  statement: "Write `sum(a, b)`.",
  starterFiles: [{ path: "index.js", content: "function sum(a, b) {\n}\n" }],
  solutionFiles: [
    {
      path: "index.js",
      content: "function sum(a, b) {\n  return a + b;\n}\n",
    },
  ],
  entry: { file: "index.js", name: "sum" },
  tests: {
    format: "cases",
    cases: [
      {
        id: "t1",
        name: "Adds",
        args: [2, 3],
        expected: 5,
        compare: "deepEqual",
        hidden: false,
      },
    ],
  },
};

/** A lab on the course's lesson `index`, published; `noteOnly` makes it live in the notes only. */
async function publishedLab(
  course: FlowCourse,
  index: number,
  options: { noteOnly?: boolean; title?: string } = {},
) {
  const created = await admin.post<LabExercise>(
    `/v1/courses/${course.id}/coding-exercises`,
    {
      lessonId: course.lessons[index]!.id,
      title: options.title ?? "Add two numbers",
      kind: "function",
      ...(options.noteOnly ? { noteOnly: true } : {}),
    },
  );
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const exercise = created.body.data!;
  const written = await admin.patch<LabExercise>(
    `/v1/coding-exercises/${exercise.id}`,
    SUM_LAB_CONTENT,
  );
  assert.equal(written.status, 200, JSON.stringify(written.body));
  const published = await admin.post<LabExercise>(
    `/v1/coding-exercises/${exercise.id}/publish`,
    {
      suiteHash: written.body.data!.editable.suiteHash,
      solutionPassed: true,
      starterFailed: true,
    },
  );
  assert.equal(published.status, 200, JSON.stringify(published.body));
  return {
    exerciseId: exercise.id,
    assignment: published.body.data!.assignments[0]!,
  };
}

await describe("note-only labs", async () => {
  await test("a note-only lab is hidden from learners' lists and counts, still opens and takes a solve, and can be switched", async () => {
    const course = await createCourse(flow, {
      pricing: "free",
      lessons: [{ preview: true }, {}],
    });
    const lessonId = course.lessons[1]!.id;
    const lab = await publishedLab(course, 1, { noteOnly: true });
    const assignmentId = lab.assignment.id;
    assert.equal(lab.assignment.noteOnly, true);
    assert.equal(lab.assignment.required, false);

    const { client: learner } = await signedUpLearner(flow);
    assert.equal((await enrollForFree(learner, course)).status, 200);
    const listedFor = async () => ({
      lesson: (
        await learner.get<PracticeItems>(
          `/v1/courses/${course.id}/lessons/${lessonId}/practice`,
        )
      ).body.data!.items,
      course: (
        await learner.get<PracticeItems>(`/v1/courses/${course.id}/practice`)
      ).body.data!.items,
    });
    const statsFor = async () =>
      (
        await learner.get<PracticeStats>(
          `/v1/practice/me?courseId=${course.id}`,
        )
      ).body.data!;

    assert.deepEqual(await listedFor(), { lesson: [], course: [] });
    const hidden = await statsFor();
    assert.equal(hidden.available.easy, 0);
    const courses = await learner.get<{ courses: { courseId: string }[] }>(
      "/v1/practice/courses",
    );
    assert.equal(courses.status, 200);
    assert.ok(
      !courses.body.data!.courses.some((row) => row.courseId === course.id),
      "a course with only a note-only lab has no practice",
    );

    // The lab page still opens by id, and a passing solve is accepted.
    const opened = await learner.get<LabPractice>(
      `/v1/coding-assignments/${assignmentId}`,
    );
    assert.equal(opened.status, 200, JSON.stringify(opened.body));
    const { versionId, suiteHash, tests } = opened.body.data!.exercise;
    const submitted = await learner.post<{ passed: boolean }>(
      `/v1/coding-assignments/${assignmentId}/submissions`,
      {
        versionId,
        suiteHash,
        files: [{ path: "index.js", content: "function sum(a,b){return a+b}" }],
        results: tests.cases.map((item) => ({ id: item.id, passed: true })),
      },
    );
    assert.equal(submitted.status, 200, JSON.stringify(submitted.body));
    assert.equal(submitted.body.data?.passed, true);

    // Counts still leave it out; the day and streak include the solve.
    const after = await statsFor();
    assert.equal(after.available.easy, 0);
    assert.equal(after.solved.easy, 0);
    assert.equal(after.submissions, 1);
    assert.equal(after.streak.current, 1);
    assert.equal(after.calendar.length, 1);
    assert.deepEqual(after.recent, [], "Progress recent leaves it out");
    assert.deepEqual(await listedFor(), { lesson: [], course: [] });

    // Staff turn it into a normal lab: learners now list it, not required.
    const shown = await admin.patch<LabAssignment>(
      `/v1/coding-assignments/${assignmentId}/placement`,
      { noteOnly: false },
    );
    assert.equal(shown.status, 200, JSON.stringify(shown.body));
    assert.equal(shown.body.data?.noteOnly, false);
    assert.equal(shown.body.data?.required, false);
    const listed = await listedFor();
    assert.deepEqual(
      [listed.lesson, listed.course].map((items) =>
        items.map((item) => item.assignmentId),
      ),
      [[assignmentId], [assignmentId]],
    );
    const counted = await statsFor();
    assert.equal(counted.available.easy, 1);
    assert.equal(counted.solved.easy, 1);
    assert.deepEqual(
      counted.recent.map((row) => row.assignmentId),
      [assignmentId],
    );

    // Back to note-only is refused: someone has submitted it.
    failsWith(
      await admin.patch(`/v1/coding-assignments/${assignmentId}/placement`, {
        noteOnly: true,
      }),
      409,
      "NOTE_ONLY_HAS_SUBMISSIONS",
    );
    assert.equal(
      (await learner.get(`/v1/coding-assignments/${assignmentId}`)).status,
      200,
    );
  });

  await test("a normal lab nobody submitted can turn note-only; a learner cannot move it", async () => {
    const course = await createCourse(flow, {
      pricing: "free",
      lessons: [{ preview: true }, {}],
    });
    const lab = await publishedLab(course, 1);
    assert.equal(lab.assignment.noteOnly, false);
    const { client: learner } = await signedUpLearner(flow);
    assert.equal((await enrollForFree(learner, course)).status, 200);
    const url = `/v1/coding-assignments/${lab.assignment.id}/placement`;
    assert.equal((await learner.patch(url, { noteOnly: true })).status, 403);
    const turned = await admin.patch<LabAssignment>(url, { noteOnly: true });
    assert.equal(turned.status, 200, JSON.stringify(turned.body));
    assert.deepEqual(
      [turned.body.data?.noteOnly, turned.body.data?.required],
      [true, false],
    );
  });

  await test("staff lists carry noteOnly and linkedFromNote; link-options and links carry noteOnly", async () => {
    const course = await createCourse(flow, {
      pricing: "free",
      lessons: [{ preview: true }, {}],
    });
    const inToggle = await publishedLab(course, 0, {
      noteOnly: true,
      title: "In a toggle",
    });
    const inIdea = await publishedLab(course, 0, {
      noteOnly: true,
      title: "In an idea",
    });
    const loose = await publishedLab(course, 0, {
      noteOnly: true,
      title: "In no note",
    });
    const normal = await publishedLab(course, 0, { title: "Normal" });
    const notes = `/v1/courses/${course.id}/lessons/${course.lessons[0]!.id}/notes`;

    const exerciseLectures = async () => {
      const listed = await admin.get<{
        exercises: {
          id: string;
          lectures: {
            assignmentId: string;
            noteOnly: boolean;
            linkedFromNote: boolean;
          }[];
        }[];
      }>(`/v1/courses/${course.id}/coding-exercises`);
      assert.equal(listed.status, 200, JSON.stringify(listed.body));
      return new Map(
        listed.body.data!.exercises.map((exercise) => [
          exercise.id,
          exercise.lectures[0]!,
        ]),
      );
    };
    const before = await exerciseLectures();
    assert.equal(before.get(inToggle.exerciseId)?.noteOnly, true);
    assert.equal(before.get(normal.exerciseId)?.noteOnly, false);
    assert.equal(before.get(inToggle.exerciseId)?.linkedFromNote, false);

    const saved = await admin.put(`${notes}/draft`, {
      doc: {
        schemaVersion: 1,
        blocks: [
          {
            type: "toggle",
            summary: [],
            open: true,
            children: [{ type: "lab", assignmentId: inToggle.assignment.id }],
          },
          {
            type: "idea",
            id: "an-idea",
            question: [{ type: "text", text: "An idea?" }],
            children: [{ type: "lab", assignmentId: inIdea.assignment.id }],
          },
        ],
      },
    });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    const after = await exerciseLectures();
    assert.equal(after.get(inToggle.exerciseId)?.linkedFromNote, true);
    assert.equal(after.get(inIdea.exerciseId)?.linkedFromNote, true);
    assert.equal(after.get(loose.exerciseId)?.linkedFromNote, false);
    assert.equal(after.get(normal.exerciseId)?.linkedFromNote, false);

    const options = await admin.get<{
      labs: { assignmentId: string; noteOnly: boolean }[];
    }>(`${notes}/link-options`);
    assert.equal(options.status, 200, JSON.stringify(options.body));
    const flags = new Map(
      options.body.data!.labs.map((lab) => [lab.assignmentId, lab.noteOnly]),
    );
    assert.equal(flags.get(loose.assignment.id), true);
    assert.equal(flags.get(normal.assignment.id), false);

    const links = await admin.get<{
      labs: { assignmentId: string; noteOnly: boolean | null }[];
    }>(
      `${notes}/links?assignmentIds=${loose.assignment.id},${normal.assignment.id}`,
    );
    assert.equal(links.status, 200, JSON.stringify(links.body));
    assert.deepEqual(
      links.body.data!.labs.map((lab) => lab.noteOnly),
      [true, false],
    );
  });
});

interface FlowQuiz {
  id: string;
  versions: { versionNumber: number; publishedAt: string | null }[];
}

/** A published one-question quiz no lesson uses: a note may link it. */
async function publishedNoteQuiz(title: string) {
  const created = await admin.post<FlowQuiz>("/v1/quizzes/complete", {
    title,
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
  const quizId = created.body.data!.id;
  const published = await admin.post(`/v1/quizzes/${quizId}/publish`, {});
  assert.equal(published.status, 200, JSON.stringify(published.body));
  return quizId;
}

await describe("quiz list in-note marker", async () => {
  await test("a quiz a published note links is in a note; one only in the draft or in no note is not", async () => {
    const course = await createCourse(flow, { lessons: [{}] });
    const notes = `/v1/courses/${course.id}/lessons/${course.lessons[0]!.id}/notes`;
    const published = await publishedNoteQuiz("In the published note");
    const draftOnly = await publishedNoteQuiz("Only in the draft");
    const loose = await publishedNoteQuiz("In no note");

    const inToggle = (quizIds: string[]) => ({
      doc: {
        schemaVersion: 1,
        blocks: [
          {
            type: "toggle",
            summary: [],
            open: true,
            children: quizIds.map((quizId) => ({ type: "quiz", quizId })),
          },
        ],
      },
    });
    const first = await admin.put(`${notes}/draft`, inToggle([published]));
    assert.equal(first.status, 200, JSON.stringify(first.body));
    const live = await admin.post(`${notes}/publish`, {});
    assert.equal(live.status, 200, JSON.stringify(live.body));
    // The draft gains another quiz after publishing: learners don't see it.
    const later = await admin.put(
      `${notes}/draft`,
      inToggle([published, draftOnly]),
    );
    assert.equal(later.status, 200, JSON.stringify(later.body));

    const listed =
      await admin.get<{ id: string; inNote: boolean }[]>("/v1/quizzes/mine");
    assert.equal(listed.status, 200, JSON.stringify(listed.body));
    const marks = new Map(
      listed.body.data!.map((quiz) => [quiz.id, quiz.inNote]),
    );
    assert.deepEqual(
      [marks.get(published), marks.get(draftOnly), marks.get(loose)],
      [true, false, false],
    );
  });

  await test("a quiz linked only from a deleted lesson's published note is not in a note", async () => {
    const course = await createCourse(flow, { lessons: [{}] });
    const lessonId = course.lessons[0]!.id;
    const notes = `/v1/courses/${course.id}/lessons/${lessonId}/notes`;
    const quizId = await publishedNoteQuiz("Only in a deleted lesson");

    const draft = await admin.put(`${notes}/draft`, {
      doc: { schemaVersion: 1, blocks: [{ type: "quiz", quizId }] },
    });
    assert.equal(draft.status, 200, JSON.stringify(draft.body));
    const live = await admin.post(`${notes}/publish`, {});
    assert.equal(live.status, 200, JSON.stringify(live.body));
    const removed = await admin.delete(
      `/v1/courses/${course.id}/lessons/${lessonId}`,
    );
    assert.ok(
      removed.status >= 200 && removed.status < 300,
      JSON.stringify(removed.body),
    );

    const listed =
      await admin.get<{ id: string; inNote: boolean }[]>("/v1/quizzes/mine");
    assert.equal(listed.status, 200, JSON.stringify(listed.body));
    const mark = listed.body.data!.find((quiz) => quiz.id === quizId);
    assert.equal(mark?.inNote, false);
  });
});

await flow.close();
