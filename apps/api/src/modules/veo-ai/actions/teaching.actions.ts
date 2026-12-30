/** Quizzes, labs, AI runs and certificates, for the AI app of a staff person. */
import {
  assignQuizRequestSchema,
  createCodingExerciseRequestSchema,
  createQuizQuestionRequestSchema,
  createQuizRequestSchema,
  setQuizCoursePricingRequestSchema,
  startQuestionGenerationRequestSchema,
  updateCertificateAcademySettingsRequestSchema,
  updateCodingExerciseRequestSchema,
  updateCourseCertificateSettingsRequestSchema,
  updateQuizQuestionRequestSchema,
  updateQuizRequestSchema,
  type CertificateAcademySettings,
  type CertificateDesignsResponse,
  type CodingExercise,
  type CourseCertificatesResponse,
  type QuestionGenerationJob,
  type quizCoursePricingSchema,
  type quizSchema,
} from "@veolms/contracts";
import { z } from "zod";
import { AppError } from "../../../lib/errors.ts";
import { hasTests } from "../../coding-practice/shared/coding.suite.ts";
import { defineAction, type LookContext } from "./action.ts";
import {
  EXAMPLE,
  id,
  idList,
  inCourse,
  lessonsIn,
  named,
  ofCourse,
  readCourse,
  sameFields,
} from "./course-looks.ts";

type Quiz = z.infer<typeof quizSchema>;
type Question = NonNullable<Quiz["editableVersion"]>["questions"][number];

const door = "teaching_change";
const refuse = (code: string, message: string, status = 409) =>
  new AppError(status, code, message);
/** An update that changes something besides the ids it names. */
const changesSomething = (input: object, ids: number) =>
  Object.values(input).filter((value) => value !== undefined).length > ids;
const NOTHING = "Say what to change.";

/* ------------------------------------------------------------- quizzes */

const readQuiz = async ({ api }: LookContext, quizId: string) =>
  (await api.get(`/quizzes/${quizId}`)) as Quiz;
const isShown = (quiz: Quiz) => quiz.status === "published";

/** What a learner is asked and told, for the page and for the stamp. */
const contentOf = (questions: readonly Question[] = []) =>
  questions.map(({ options, ...question }) => ({
    prompt: question.prompt,
    questionType: question.questionType,
    points: question.points,
    explanation: question.explanation,
    ...(question.answerLimits ? { answerLimits: question.answerLimits } : {}),
    options: options.map(({ text, isCorrect, feedback }) => ({
      text,
      isCorrect,
      feedback,
    })),
  }));
const questionsOf = (quiz: Quiz) => contentOf(quiz.editableVersion?.questions);

/** The newest version, which is the one we can read, must be what learners
 * get: a quiz edited after it was published still gives its old questions. */
function noNewerDraft(quiz: Quiz) {
  if (
    !quiz.editableVersion?.publishedAt &&
    quiz.versions.some((one) => one.publishedAt)
  )
    throw refuse(
      "UNPUBLISHED_CHANGES",
      `The quiz "${quiz.title}" has changes that are not published: publish_quiz first, then swap_quiz_version on its lessons.`,
    );
}
/** All that learners get when the quiz is shown on its lessons. */
function learnersGet(quiz: Quiz) {
  noNewerDraft(quiz);
  const version = quiz.editableVersion;
  if (quiz.assignments.some((one) => one.quizVersionId !== version?.id))
    throw refuse(
      "OLDER_VERSION_ON_LESSON",
      `A lesson still has an older version of the quiz "${quiz.title}": swap_quiz_version first.`,
    );
  return {
    description: quiz.description,
    instructions: version?.instructions ?? null,
    questions: questionsOf(quiz),
    lessons: quiz.assignments.map((place) => ({
      lessonId: place.lessonId,
      required: place.required,
      passPercentage: place.passPercentage,
      maxAttempts: place.maxAttempts,
      timeLimitSeconds: place.timeLimitSeconds,
      shuffleQuestions: place.shuffleQuestions,
      shuffleOptions: place.shuffleOptions,
      feedbackMode: place.feedbackMode,
      availableFrom: place.availableFrom,
      availableUntil: place.availableUntil,
    })),
  };
}
const LESSON_LEFT_EMPTY =
  "Open tries are closed without a score. A lesson that held only this quiz is hidden from learners.";

const ofQuiz = { quizId: id };
const exampleQuiz = { quizId: EXAMPLE };
const onQuiz = { door, permission: "quiz.questions.manage" } as const;

const createQuiz = defineAction({
  door,
  action: "create_quiz",
  does: "Make a new empty quiz, as a draft. To write a lesson's quiz from its lecture, use save_draft instead.",
  example: { title: "Timers" },
  input: createQuizRequestSchema,
  permission: "quiz.create",
  mode: "change",
  look: async (_context, { title }) => ({ says: `Make the quiz "${title}".` }),
  calls: (body) => [{ method: "POST", path: "/quizzes", body }],
});

const editQuiz = defineAction({
  door,
  action: "edit_quiz",
  does: "Change a quiz's title, description or instructions.",
  example: { ...exampleQuiz, title: "Timers" },
  input: updateQuizRequestSchema
    .extend(ofQuiz)
    .refine((input) => changesSomething(input, 1), NOTHING),
  permission: "quiz.settings.update",
  mode: "live",
  look: async (context, { quizId, ...change }) => {
    const quiz = await readQuiz(context, quizId);
    return {
      says: `Change the quiz "${quiz.title}".`,
      live: isShown(quiz),
      before: sameFields(
        { ...quiz, instructions: quiz.editableVersion?.instructions },
        change,
      ),
    };
  },
  calls: ({ quizId, ...body }) => [
    { method: "PATCH", path: `/quizzes/${quizId}`, body },
  ],
});

const addQuestion = defineAction({
  ...onQuiz,
  action: "add_question",
  does: "Add one question to a quiz's draft. Learners get it after publish_quiz.",
  example: {
    ...exampleQuiz,
    questionType: "true_false" as const,
    prompt: "A timer can run late.",
    points: 1,
    options: [
      { text: "True", isCorrect: true },
      { text: "False", isCorrect: false },
    ],
  },
  input: createQuizQuestionRequestSchema.extend(ofQuiz),
  mode: "change",
  look: async () => ({ says: "Add a question." }),
  calls: ({ quizId, ...body }) => [
    { method: "POST", path: `/quizzes/${quizId}/questions`, body },
  ],
});

const ofQuestion = { ...ofQuiz, questionId: id };
const exampleQuestion = { ...exampleQuiz, questionId: EXAMPLE };
const questionPath = (input: { quizId: string; questionId: string }) =>
  `/quizzes/${input.quizId}/questions/${input.questionId}`;

const editQuestion = defineAction({
  ...onQuiz,
  action: "edit_question",
  does: "Change a question in a quiz's draft. Send all its options, or none. Learners get it after publish_quiz.",
  example: { ...exampleQuestion, prompt: "Can a timer run late?" },
  input: updateQuizQuestionRequestSchema
    .extend(ofQuestion)
    .refine((input) => changesSomething(input, 2), NOTHING),
  mode: "change",
  look: async () => ({ says: "Change a question." }),
  calls: ({ quizId, questionId, ...body }) => [
    { method: "PATCH", path: questionPath({ quizId, questionId }), body },
  ],
});

const deleteQuestion = defineAction({
  ...onQuiz,
  action: "delete_question",
  does: "Delete a question from a quiz's draft.",
  example: exampleQuestion,
  input: z.strictObject(ofQuestion),
  mode: "confirm",
  removes: true,
  look: async (context, { quizId, questionId }) => {
    const quiz = await readQuiz(context, quizId);
    const question = quiz.editableVersion?.questions.find(
      (one) => one.id === questionId,
    );
    if (!question)
      throw refuse("QUESTION_NOT_FOUND", "The quiz has no such question.", 404);
    return {
      says: `Delete the question "${question.prompt}" from the quiz "${quiz.title}". Learners who have the quiz keep it until the quiz is published again.`,
      live: isShown(quiz),
      before: { question: contentOf([question]) },
    };
  },
  calls: (input) => [{ method: "DELETE", path: questionPath(input) }],
  undo: (input) => [{ method: "POST", path: `${questionPath(input)}/restore` }],
});

const restoreQuestion = defineAction({
  ...onQuiz,
  action: "restore_question",
  does: "Bring back a question deleted from a quiz's draft.",
  example: exampleQuestion,
  input: z.strictObject(ofQuestion),
  mode: "change",
  look: async () => ({ says: "Bring back a deleted question." }),
  calls: (input) => [
    { method: "POST", path: `${questionPath(input)}/restore` },
  ],
});

const publishQuiz = defineAction({
  door,
  action: "publish_quiz",
  does: "Freeze a quiz's draft questions as its next version. With show, learners see the quiz; without, it stays hidden. A lesson that has the quiz keeps its version until swap_quiz_version.",
  example: { ...exampleQuiz, show: true },
  input: z.strictObject({ ...ofQuiz, show: z.boolean() }),
  permission: "quiz.publish",
  mode: "confirm",
  look: async (context, { quizId, show }) => {
    const quiz = await readQuiz(context, quizId);
    const draft = quiz.editableVersion;
    if (!draft || draft.publishedAt)
      throw refuse(
        "NOTHING_TO_PUBLISH",
        "Nothing changed since the last version.",
      );
    if (draft.questions.length === 0)
      throw refuse("QUIZ_NEEDS_QUESTION", "Add a question first.");
    const hides = !show && isShown(quiz);
    if (show && !isShown(quiz) && quiz.assignments.length > 0)
      throw refuse(
        "OLDER_VERSION_ON_LESSON",
        "Its lessons keep the version they have: publish with show false, then swap_quiz_version, then show_hide_quiz.",
      );
    return {
      says: `Publish version ${quiz.versions.at(-1)?.versionNumber} of the quiz "${quiz.title}" with ${draft.questions.length} question(s), ${show ? "and show the quiz to learners" : "and keep the quiz hidden"}.`,
      live: isShown(quiz),
      before: {
        status: quiz.status,
        draft: questionsOf(quiz),
        instructions: draft.instructions,
        lessons: quiz.assignments.map((one) => one.lessonId),
      },
      after: {
        status: show ? "published" : "draft",
        questions: questionsOf(quiz),
        instructions: draft.instructions,
      },
      ...(hides
        ? { warning: "Learners see this quiz now; this hides it." }
        : quiz.assignments.length
          ? {
              warning:
                "Lessons that have this quiz keep the version they have now.",
            }
          : {}),
    };
  },
  calls: ({ quizId, show }) => [
    {
      method: "POST",
      path: `/quizzes/${quizId}/publish`,
      body: { visibility: show ? "published" : "draft" },
    },
  ],
});

const showHideQuiz = defineAction({
  door,
  action: "show_hide_quiz",
  does: "Show a quiz to learners on the lessons that have it, or hide it.",
  example: { ...exampleQuiz, show: true },
  input: z.strictObject({ ...ofQuiz, show: z.boolean() }),
  permission: "quiz.publish",
  mode: "confirm",
  look: async (context, { quizId, show }) => {
    const quiz = await readQuiz(context, quizId);
    if (isShown(quiz) === show)
      throw refuse("ALREADY_SO", `The quiz is already ${quiz.status}.`);
    const shown = show ? learnersGet(quiz) : undefined;
    return {
      says: `${show ? "Show" : "Hide"} the quiz "${quiz.title}" ${show ? "to" : "from"} learners (on ${quiz.assignments.length} lesson(s)).`,
      live: isShown(quiz),
      before: {
        status: quiz.status,
        versions: quiz.versions.map((one) => one.id),
        ...(shown ? { hidden: shown } : {}),
      },
      after: { status: show ? "published" : "draft", ...shown },
    };
  },
  calls: ({ quizId, show }) => [
    {
      method: "PATCH",
      path: `/quizzes/${quizId}/status`,
      body: { status: show ? "published" : "draft" },
    },
  ],
});

const deleteQuiz = defineAction({
  door,
  action: "delete_quiz",
  does: "Delete a quiz and take it off its lessons.",
  example: exampleQuiz,
  input: z.strictObject(ofQuiz),
  permission: "quiz.delete",
  mode: "confirm",
  removes: true,
  look: async (context, { quizId }) => {
    const quiz = await readQuiz(context, quizId);
    return {
      says: `Delete the quiz "${quiz.title}" and take it off ${quiz.assignments.length} lesson(s).`,
      live: isShown(quiz),
      before: {
        title: quiz.title,
        lessons: quiz.assignments.map((one) => one.lessonId),
      },
      warning: `${quiz.learnerAttemptCount} learner(s) took this quiz. ${LESSON_LEFT_EMPTY} Notes that use the quiz lose it.`,
    };
  },
  calls: ({ quizId }) => [{ method: "DELETE", path: `/quizzes/${quizId}` }],
  undo: ({ quizId }) => [
    {
      method: "POST",
      path: `/quizzes/${quizId}/restore`,
      body: { assignments: [] },
    },
  ],
});

const { quizVersionId: _newest, ...rules } = assignQuizRequestSchema.shape;
const placeInput = z.strictObject({
  ...ofQuiz,
  ...ofCourse,
  lessonId: id,
  ...rules,
});
const examplePlace = { ...exampleQuiz, courseId: EXAMPLE, lessonId: EXAMPLE };
const newestVersion = (quiz: Quiz) => {
  const version = quiz.versions.filter((one) => one.publishedAt).at(-1);
  if (!version)
    throw refuse("QUIZ_NOT_PUBLISHED", "Publish the quiz first: publish_quiz.");
  return version;
};
/** What the route fills in for a rule that is left out. */
const RULES_LEFT_OUT = {
  required: true,
  passPercentage: 70,
  maxAttempts: 1,
  timeLimitSeconds: null,
  shuffleQuestions: false,
  shuffleOptions: true,
  feedbackMode: "after_submit",
  availableFrom: null,
  availableUntil: null,
};
/** The calls read the version from the look, so it is the one shown. */
const placing = (shown: boolean) =>
  ({
    door,
    input: placeInput,
    permission: "quiz.settings.update",
    look: async (
      context: LookContext,
      { quizId, courseId, lessonId, ...given }: z.infer<typeof placeInput>,
    ) => {
      const [quiz, now, placed] = await Promise.all([
        readQuiz(context, quizId),
        readCourse(context, courseId),
        context.api.get(`/courses/${courseId}/quiz-assignments`) as Promise<
          { lessonId: string }[]
        >,
      ]);
      const lessons = lessonsIn(now, [lessonId]);
      if (isShown(quiz) !== shown)
        throw refuse(
          "OTHER_ACTION",
          shown
            ? "Learners cannot see this quiz yet: use place_hidden_quiz."
            : "Learners can see this quiz: use place_quiz.",
        );
      if (placed.some((one) => one.lessonId === lessonId))
        throw refuse("LESSON_HAS_QUIZ", "This lesson already has a quiz.");
      const version = newestVersion(quiz);
      if (shown) noNewerDraft(quiz);
      return {
        says: `Put version ${version.versionNumber} of the quiz "${quiz.title}" on the ${named("lesson", lessons)} ${inCourse(now)}.${shown ? " Learners of the course are told." : ""}`,
        before: { quizVersionId: version.id },
        after: {
          ...RULES_LEFT_OUT,
          ...(JSON.parse(JSON.stringify(given)) as Record<string, string>),
          questions: questionsOf(quiz),
        },
        warning: "Notes that use this quiz stop showing it.",
      };
    },
    calls: (
      {
        quizId: _quiz,
        courseId,
        lessonId,
        ...body
      }: z.infer<typeof placeInput>,
      { before }: { before?: Record<string, unknown> },
    ) => [
      {
        method: "POST" as const,
        path: `/courses/${courseId}/lessons/${lessonId}/quiz-assignment`,
        body: { ...body, quizVersionId: before!.quizVersionId },
      },
    ],
  }) as const;

const placeHiddenQuiz = defineAction({
  ...placing(false),
  action: "place_hidden_quiz",
  does: "Put a quiz learners cannot see on a lesson, with its rules (pass mark, tries, time).",
  example: { ...examplePlace, passPercentage: 70, maxAttempts: 3 },
  mode: "change",
});
const placeQuiz = defineAction({
  ...placing(true),
  action: "place_quiz",
  does: "Put a quiz learners can see on a lesson, with its rules (pass mark, tries, time). They are told.",
  example: { ...examplePlace, passPercentage: 70, maxAttempts: 3 },
  mode: "confirm",
});

const ofPlace = { ...ofQuiz, assignmentId: id };
const examplePlaced = { ...exampleQuiz, assignmentId: EXAMPLE };
async function placeNow(
  context: LookContext,
  input: { quizId: string; assignmentId: string },
) {
  const quiz = await readQuiz(context, input.quizId);
  const place = quiz.assignments.find((one) => one.id === input.assignmentId);
  if (!place)
    throw refuse("NOT_PLACED", "This quiz has no such place on a lesson.", 404);
  return { quiz, place };
}
const onPlace = { door, permission: "quiz.settings.update" } as const;

const quizSettings = defineAction({
  ...onPlace,
  action: "quiz_settings",
  does: "Change a quiz's rules on a lesson: pass mark, tries, time limit, order, when answers are shown, dates. Its assignmentId is in open_quiz.",
  example: { ...examplePlaced, passPercentage: 70 },
  input: z
    .strictObject({ ...ofPlace, ...rules })
    .refine((input) => changesSomething(input, 2), NOTHING),
  mode: "live",
  look: async (context, { quizId, assignmentId, ...change }) => {
    const { quiz, place } = await placeNow(context, { quizId, assignmentId });
    return {
      says: `Change the rules of the quiz "${quiz.title}" on its lesson.`,
      live: isShown(quiz),
      before: sameFields(place, change),
      after: JSON.parse(JSON.stringify(change)) as Record<string, string>,
    };
  },
  calls: ({ quizId: _quiz, assignmentId, ...body }) => [
    { method: "PATCH", path: `/quiz-assignments/${assignmentId}`, body },
  ],
});

const swapQuizVersion = defineAction({
  ...onPlace,
  action: "swap_quiz_version",
  does: "Give a lesson the newest published version of the quiz it has. An older one is chosen in ProCodrr.",
  example: { ...examplePlaced, versionNumber: 1 },
  input: z.strictObject({ ...ofPlace, versionNumber: z.number().int().min(1) }),
  mode: "confirm",
  look: async (context, input) => {
    const { quiz, place } = await placeNow(context, input);
    const wanted = quiz.versions.find(
      (one) => one.versionNumber === input.versionNumber && one.publishedAt,
    );
    if (!wanted)
      throw refuse("QUIZ_VERSION_NOT_FOUND", "No such published version.", 404);
    if (wanted.id === place.quizVersionId)
      throw refuse("ALREADY_SO", "The lesson already has this version.");
    noNewerDraft(quiz);
    if (wanted.id !== quiz.editableVersion?.id)
      throw refuse(
        "OLDER_VERSION",
        "Only the newest version can be shown on the page to confirm. Choose an older one in ProCodrr.",
      );
    const held = quiz.versions.find((one) => one.id === place.quizVersionId);
    return {
      says: `Give the lesson version ${wanted.versionNumber} of the quiz "${quiz.title}" (${wanted.questionCount ?? 0} question(s)) in place of version ${held?.versionNumber}.`,
      live: isShown(quiz),
      before: { quizVersionId: place.quizVersionId },
      after: { quizVersionId: wanted.id, questions: questionsOf(quiz) },
    };
  },
  calls: ({ assignmentId }, { after }) => [
    {
      method: "PATCH",
      path: `/quiz-assignments/${assignmentId}`,
      body: { quizVersionId: after!.quizVersionId },
    },
  ],
});

const removeQuiz = defineAction({
  ...onPlace,
  action: "remove_quiz_from_lesson",
  does: "Take a quiz off a lesson. The quiz itself stays.",
  example: examplePlaced,
  input: z.strictObject(ofPlace),
  mode: "confirm",
  proof: true,
  removes: true,
  look: async (context, input) => {
    const { quiz, place } = await placeNow(context, input);
    return {
      says: `Take the quiz "${quiz.title}" off its lesson. This cannot be undone here.`,
      live: isShown(quiz),
      before: { lessonId: place.lessonId, required: place.required },
      warning: LESSON_LEFT_EMPTY,
    };
  },
  calls: ({ assignmentId }) => [
    { method: "DELETE", path: `/quiz-assignments/${assignmentId}` },
  ],
});

const quizPassPrice = defineAction({
  ...onPlace,
  action: "set_quiz_pass_price",
  does: "Set what a course's quizzes cost a learner who does not have the course: free, or one price for all of them. Whole rupees.",
  example: { courseId: EXAMPLE, pricingType: "paid" as const, price: 200 },
  input: setQuizCoursePricingRequestSchema.safeExtend(ofCourse),
  mode: "confirm",
  proof: true,
  look: async (context, { courseId, pricingType, price, salePrice }) => {
    const [now, before] = await Promise.all([
      readCourse(context, courseId),
      context.api.get(`/courses/${courseId}/quiz-pricing`) as Promise<
        z.infer<typeof quizCoursePricingSchema>
      >,
    ]);
    const paid = pricingType === "paid";
    return {
      says: `Make the quizzes ${inCourse(now)} ${paid ? `cost ${salePrice ?? price}` : "free"}.`,
      live: true,
      before,
      after: {
        pricingType,
        price: paid ? (price ?? 0) : 0,
        salePrice: paid ? (salePrice ?? null) : null,
      },
    };
  },
  calls: ({ courseId, ...body }) => [
    { method: "PUT", path: `/courses/${courseId}/quiz-pricing`, body },
  ],
});

/* ---------------------------------------------------------------- labs */

const onLab = { door, permission: "coding.manage" } as const;
const ofLab = { labId: id };
const exampleLab = { labId: EXAMPLE };
const readLab = async ({ api }: LookContext, labId: string) =>
  (await api.get(`/coding-exercises/${labId}`)) as CodingExercise;
const labPath = (labId: string) => `/coding-exercises/${labId}`;

const createLab = defineAction({
  ...onLab,
  action: "create_lab",
  does: "Make an empty lab on a lesson, as a draft. To write a lab from its lecture, use save_draft instead.",
  example: {
    courseId: EXAMPLE,
    lessonId: EXAMPLE,
    title: "Add the numbers",
    kind: "function" as const,
  },
  input: createCodingExerciseRequestSchema.extend(ofCourse),
  mode: "change",
  look: async (_context, { title }) => ({ says: `Make the lab "${title}".` }),
  calls: ({ courseId, ...body }) => [
    { method: "POST", path: `/courses/${courseId}/coding-exercises`, body },
  ],
});

/** Saved on the lab itself, so learners of a published lab see them at once;
 * the rest goes into its next version. */
const SEEN_AT_ONCE = [
  "title",
  "difficulty",
  "estimatedMinutes",
  "topics",
  "solutionPolicy",
  "solutionAfterFailedSubmits",
];
const editLab = defineAction({
  ...onLab,
  action: "edit_lab",
  does: "Change a lab. Its statement, files, tests, hints and settings go into its next version, which learners get after publish_lab; its title, level, time, topics and when the answer opens change at once.",
  example: { ...exampleLab, title: "Sum of a list" },
  input: updateCodingExerciseRequestSchema
    .extend(ofLab)
    .refine((input) => changesSomething(input, 1), NOTHING),
  mode: "live",
  look: async (context, { labId, ...change }) => {
    const lab = await readLab(context, labId);
    return {
      says: `Change the lab "${lab.title}".`,
      live:
        lab.status === "published" &&
        SEEN_AT_ONCE.some((field) => field in change),
      before: sameFields(
        { ...lab.assignments[0], ...lab.editable, ...lab },
        change,
      ),
    };
  },
  calls: ({ labId, ...body }) => [
    { method: "PATCH", path: labPath(labId), body },
  ],
});

const labPlacement = defineAction({
  ...onLab,
  action: "lab_placement",
  does: "Show a lab in its lesson's lab list, or only inside the lesson's notes. Its assignmentId is in open_lab.",
  example: { ...exampleLab, assignmentId: EXAMPLE, noteOnly: true },
  input: z.strictObject({ ...ofLab, assignmentId: id, noteOnly: z.boolean() }),
  mode: "live",
  look: async (context, { labId, assignmentId, noteOnly }) => {
    const lab = await readLab(context, labId);
    const place = lab.assignments.find((one) => one.id === assignmentId);
    if (!place)
      throw refuse(
        "NOT_PLACED",
        "This lab has no such place on a lesson.",
        404,
      );
    return {
      says: `Show the lab "${lab.title}" ${noteOnly ? "only inside the lesson's notes" : "in the lesson's lab list"}.`,
      live: lab.status === "published",
      before: { noteOnly: place.noteOnly },
    };
  },
  calls: ({ assignmentId, noteOnly }) => [
    {
      method: "PATCH",
      path: `/coding-assignments/${assignmentId}/placement`,
      body: { noteOnly },
    },
  ],
});

const publishLab = defineAction({
  ...onLab,
  action: "publish_lab",
  does: "Give learners the newest version of a lab. Its tests run in the person's browser when they confirm.",
  example: exampleLab,
  input: z.strictObject(ofLab),
  mode: "confirm",
  look: async (context, { labId }) => {
    const lab = await readLab(context, labId);
    const { editable } = lab;
    if (editable.publishedAt)
      throw refuse(
        "NOTHING_TO_PUBLISH",
        "Nothing changed since the last version.",
      );
    if (!hasTests(editable.tests))
      throw refuse(
        "LAB_HAS_NO_TESTS",
        "A lab without tests is published in ProCodrr.",
      );
    // Tests and settings may hold any JSON value: shown as text.
    const { statement, starterFiles, solutionFiles, tests, hints, editorial } =
      editable;
    return {
      says: `Give learners version ${editable.versionNumber} of the lab "${lab.title}".`,
      live: lab.status === "published",
      before: {
        status: lab.status,
        draft: JSON.stringify(editable),
        placed: JSON.stringify(lab.assignments),
        // Changed and changed back is still changed: another answer may
        // have been run in between.
        updatedAt: lab.updatedAt,
      },
      after: {
        status: "published",
        statement,
        starterFiles,
        solutionFiles,
        tests: JSON.stringify(tests),
        settings: JSON.stringify(editable.settings),
        hints,
        editorial,
        difficulty: lab.difficulty,
        estimatedMinutes: lab.estimatedMinutes,
        topics: lab.topics,
        lessons: lab.assignments.map((place) => ({
          lesson: place.lessonTitle,
          onlyInNotes: place.noteOnly,
          solutionPolicy: place.solutionPolicy,
          solutionAfterFailedSubmits: place.solutionAfterFailedSubmits,
        })),
      },
      runs: { labId, suiteHash: editable.suiteHash },
    };
  },
  calls: ({ labId }, _look, labRun) => [
    { method: "POST", path: `${labPath(labId)}/publish`, body: labRun },
  ],
});

const deleteLab = defineAction({
  ...onLab,
  action: "delete_lab",
  does: "Delete a lab. One that learners have worked on cannot be deleted.",
  example: exampleLab,
  input: z.strictObject(ofLab),
  mode: "confirm",
  removes: true,
  look: async (context, { labId }) => {
    const lab = await readLab(context, labId);
    return {
      says: `Delete the lab "${lab.title}".`,
      live: lab.status === "published",
      before: { title: lab.title, status: lab.status },
    };
  },
  calls: ({ labId }) => [{ method: "DELETE", path: labPath(labId) }],
  undo: ({ labId }) => [
    { method: "POST", path: `${labPath(labId)}/restore`, body: {} },
  ],
});

/* ------------------------------------------------- the whole-course run */

const latestRun = async ({ api }: LookContext, courseId: string) => {
  const { job } = (await api.get(
    `/courses/${courseId}/question-jobs/latest`,
  )) as { job: QuestionGenerationJob | null };
  if (!job) throw refuse("NO_RUN", "This course has no AI run.", 404);
  return job;
};

const aiRunStart = defineAction({
  door,
  action: "ai_run_start",
  does: "Let the academy's own AI write draft quizzes and labs for a whole course, paid from its AI budget. See ai_run_estimate first.",
  example: {
    ...startQuestionGenerationRequestSchema.parse({ coding: false }),
    courseId: EXAMPLE,
  },
  input: startQuestionGenerationRequestSchema.extend(ofCourse),
  permission: "quiz.create",
  mode: "confirm",
  proof: true,
  look: async (context, { courseId, ...settings }) => {
    const [now, estimate] = await Promise.all([
      readCourse(context, courseId),
      context.services.runEstimate(context.actor, courseId, settings),
    ]);
    if (estimate.lectures === 0)
      throw refuse("NO_LECTURES", "There are no lectures to write for.");
    if (estimate.blocked) throw refuse("AI_RUN_BLOCKED", estimate.blocked);
    return {
      says: `Let ${estimate.model} write up to ${estimate.quizzes} quizzes and ${estimate.codingAtMost} labs for ${estimate.lectures} lessons ${inCourse(now)}: about ₹${estimate.lowInr} to ₹${estimate.highInr}. They are saved as drafts.${settings.maxCostUsd ? "" : " There is no spending limit."}${
        estimate.leftOut.length > 0
          ? ` Left out, nothing to test: ${estimate.leftOut.map((lesson) => `"${lesson.title}"`).join(", ")}.`
          : ""
      }`,
      after: JSON.parse(JSON.stringify(settings)) as Record<string, string>,
    };
  },
  calls: ({ courseId, ...body }) => [
    { method: "POST", path: `/courses/${courseId}/question-jobs`, body },
  ],
});

const aiRunCancel = defineAction({
  door,
  action: "ai_run_cancel",
  does: "Stop a course's running AI run. What it made stays, as drafts.",
  example: { courseId: EXAMPLE },
  input: z.strictObject(ofCourse),
  permission: "quiz.create",
  mode: "change",
  look: async (context, { courseId }) => ({
    says: "Stop the AI run.",
    before: { jobId: (await latestRun(context, courseId)).id },
  }),
  calls: (_input, { before }) => [
    {
      method: "POST",
      path: `/question-jobs/${before!.jobId as string}/cancel`,
    },
  ],
});

const aiRunShowQuizzes = defineAction({
  door,
  action: "ai_run_show_quizzes",
  does: "Show learners draft quizzes of a course's last AI run (up to 20 at once).",
  example: { courseId: EXAMPLE, quizIds: [EXAMPLE] },
  input: z.strictObject({ ...ofCourse, quizIds: idList }),
  permission: "quiz.publish",
  mode: "confirm",
  look: async (context, { courseId, quizIds }) => {
    const job = await latestRun(context, courseId);
    const drafts = job.items.flatMap(({ quiz }) =>
      quiz?.status === "draft" ? quiz.id : [],
    );
    if (quizIds.some((quizId) => !drafts.includes(quizId)))
      throw refuse(
        "NOT_IN_RUN",
        "The last run has no hidden quiz with one of these ids.",
        404,
      );
    const quizzes = await Promise.all(
      quizIds.map((quizId) => readQuiz(context, quizId)),
    );
    return {
      says: `Show learners the ${named("quiz", quizzes).replace("quizs", "quizzes")}.`,
      before: {
        jobId: job.id,
        quizzes: quizzes.map((quiz) => ({
          title: quiz.title,
          versions: quiz.versions.map((one) => one.id),
          ...learnersGet(quiz),
        })),
      },
      after: {
        shown: quizzes.map((quiz) => ({
          title: quiz.title,
          ...learnersGet(quiz),
        })),
      },
    };
  },
  calls: ({ quizIds }, { before }) => [
    {
      method: "POST",
      path: `/question-jobs/${before!.jobId as string}/publish-quizzes`,
      body: { quizIds },
    },
  ],
});

/* -------------------------------------------------------- certificates */

const MAY_ISSUE =
  "Learners who already have the new share may get their certificate, and an email, at once.";

const certificateThreshold = defineAction({
  door,
  action: "certificate_threshold",
  does: "Set the share of a course's lessons a learner must finish for the certificate (null: the academy's share), or the line under the course's title on it.",
  example: { courseId: EXAMPLE, thresholdPercent: 90, courseNote: null },
  input: updateCourseCertificateSettingsRequestSchema
    .extend(ofCourse)
    .strict()
    .refine((input) => changesSomething(input, 1), NOTHING),
  permission: "course.details.update",
  mode: "confirm",
  look: async (context, { courseId, ...change }) => {
    const [now, held] = await Promise.all([
      readCourse(context, courseId),
      context.api.get(
        `/certificates/admin/courses/${courseId}?limit=1`,
      ) as Promise<CourseCertificatesResponse>,
    ]);
    return {
      says: `Change what the certificate ${inCourse(now)} asks for or says.`,
      live: true,
      before: sameFields(
        {
          courseNote: held.courseNote,
          thresholdPercent:
            held.thresholdSource === "course" ? held.thresholdPercent : null,
        },
        change,
      ),
      ...(change.thresholdPercent === undefined ? {} : { warning: MAY_ISSUE }),
    };
  },
  calls: ({ courseId, ...body }) => [
    {
      method: "PUT",
      path: `/certificates/admin/courses/${courseId}/settings`,
      body,
    },
  ],
});

const onDesigns = {
  door,
  permission: "platform.settings.update",
  platformWide: true,
} as const;

const certificateSettings = defineAction({
  ...onDesigns,
  action: "set_certificate_settings",
  does: "Set the academy's share of lessons for a certificate, and whether certificates are issued by themselves.",
  example: { autoIssue: true },
  input: updateCertificateAcademySettingsRequestSchema.refine(
    (input) => changesSomething(input, 0),
    NOTHING,
  ),
  mode: "confirm",
  look: async ({ api }, change) => ({
    says: "Change when the academy's courses give a certificate.",
    live: true,
    before: sameFields(
      {
        ...((await api.get(
          "/certificates/settings",
        )) as CertificateAcademySettings),
      },
      change,
    ),
    warning: MAY_ISSUE,
  }),
  calls: (body) => [{ method: "PUT", path: "/certificates/settings", body }],
});

/** The design that ships with ProCodrr is called `builtin`. */
const designId = z.union([id, z.literal("builtin")]);
const ofDesign = { designId };
const exampleDesign = { designId: EXAMPLE };
async function designNow({ api }: LookContext, wanted: string) {
  const { items } = (await api.get(
    "/certificates/designs",
  )) as CertificateDesignsResponse;
  const design = items.find((one) => one.id === wanted);
  if (!design)
    throw refuse("DESIGN_NOT_FOUND", "There is no design with that id.", 404);
  return { design, active: items.find((one) => one.isActive) };
}
const designPath = (input: { designId: string }) =>
  `/certificates/designs/${input.designId}`;

const renameDesign = defineAction({
  ...onDesigns,
  action: "rename_design",
  does: "Rename a certificate design. Only staff see its name.",
  example: { ...exampleDesign, name: "Blue" },
  input: z.strictObject({
    designId: id,
    name: z.string().trim().min(1).max(80),
  }),
  mode: "change",
  look: async (_context, { name }) => ({ says: `Rename it to "${name}".` }),
  calls: ({ name, ...input }) => [
    { method: "PATCH", path: designPath(input), body: { name } },
  ],
});

const finaliseDesign = defineAction({
  ...onDesigns,
  action: "finalise_design",
  does: "Print every certificate on this design from now on.",
  example: exampleDesign,
  input: z.strictObject(ofDesign),
  mode: "confirm",
  look: async (context, input) => {
    const { design, active } = await designNow(context, input.designId);
    if (design.isActive)
      throw refuse("ALREADY_SO", "This design is already the one in use.");
    return {
      says: `Print every certificate on the design "${design.name}"${active ? `, in place of "${active.name}"` : ""}.`,
      live: true,
      before: { design: active?.name ?? null, layout: { ...design.layout } },
      after: { design: design.name },
    };
  },
  calls: (input) => [{ method: "POST", path: `${designPath(input)}/activate` }],
});

const deleteDesign = defineAction({
  ...onDesigns,
  action: "delete_design",
  does: "Delete an uploaded certificate design that is not in use.",
  example: exampleDesign,
  input: z.strictObject({ designId: id }),
  mode: "confirm",
  proof: true,
  removes: true,
  look: async (context, input) => {
    const { design } = await designNow(context, input.designId);
    if (design.isActive)
      throw refuse(
        "DESIGN_IN_USE",
        "This design is in use. Finalise another first.",
      );
    return {
      says: `Delete the certificate design "${design.name}" and its file. This cannot be undone.`,
      before: { name: design.name },
    };
  },
  calls: (input) => [{ method: "DELETE", path: designPath(input) }],
});

export const TEACHING_ACTIONS = [
  createQuiz,
  editQuiz,
  addQuestion,
  editQuestion,
  deleteQuestion,
  restoreQuestion,
  publishQuiz,
  showHideQuiz,
  deleteQuiz,
  placeHiddenQuiz,
  placeQuiz,
  quizSettings,
  swapQuizVersion,
  removeQuiz,
  quizPassPrice,
  createLab,
  editLab,
  labPlacement,
  publishLab,
  deleteLab,
  aiRunStart,
  aiRunCancel,
  aiRunShowQuizzes,
  certificateThreshold,
  certificateSettings,
  renameDesign,
  finaliseDesign,
  deleteDesign,
];
