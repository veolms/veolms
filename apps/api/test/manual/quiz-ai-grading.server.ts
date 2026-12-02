/**
 * The app for checking "written quiz answers scored by AI" by hand.
 *
 *   node apps/api/test/manual/quiz-ai-grading.server.ts
 *   node apps/api/test/manual/quiz-ai-grading.server.ts --fake-jev
 *
 * With --fake-jev, calls to Jev are answered on this computer by a
 * stand-in (see fake-jev.ts), so the screens can be seen with no real key.
 *
 * Starts the real API on a database of its own (rebuilt on every start,
 * never the real one), with email kept in memory: a sign-in code is read
 * at http://127.0.0.1:4391/emails/code?to=<email>. Then it adds the
 * sample data below and prints the links. The web app is started apart,
 * from apps/web, with VITE_API_BASE_URL=http://127.0.0.1:4300/v1 and
 * VITE_CDN_URL=http://127.0.0.1:4390, on port 43930.
 *
 * Sign-ins (no passwords; each asks for an emailed code):
 * - staff (admin):  admin@flow.test
 * - learner:        learner@manual.test   (has not taken the quiz)
 * - older learner:  earlier@manual.test   (took it before AI scoring:
 *                   random letters, scored full marks by the old rule)
 *
 * AI is off at the start. Real scoring needs a Jev key, typed by the
 * owner in Platform → AI.
 */
import { MANUAL_PORTS } from "./manual-env.ts";
import "../journeys/journeys-env.ts";

import { FLOW_DATABASE_URL } from "../flows/setup/flow-env.ts";
import { rebuildTestDatabase } from "../flows/setup/flow-database.ts";
import { signedInAdmin, startFlowApp } from "../flows/setup/flow-app.ts";
import type { FlowClient } from "../flows/setup/flow-app.ts";
import { createCourse, enrollForFree } from "../flows/setup/flow-courses.ts";
import { startCdnServer } from "../journeys/cdn-server.ts";
import { startControlServer } from "../journeys/control-server.ts";
import { installFakeJev } from "./fake-jev.ts";

const FAKE_JEV = process.argv.includes("--fake-jev");
if (FAKE_JEV) installFakeJev();

export const MANUAL_ACCOUNTS = {
  admin: "admin@flow.test",
  learner: "learner@manual.test",
  earlier: "earlier@manual.test",
};

/** Random letters, the kind of answer that used to earn full marks. */
const GIBBERISH =
  "Dnuyreeg45ui qwkejrh zxmcnv lkjasd poiuqwe mnbvcx asdfgh qwerty zxcvbn";

await rebuildTestDatabase(FLOW_DATABASE_URL);
const flow = await startFlowApp({ logErrors: true });
await flow.app.listen({ port: MANUAL_PORTS.api, host: "127.0.0.1" });
const cdn = await startCdnServer(MANUAL_PORTS.cdn);
const control = await startControlServer(
  MANUAL_PORTS.control,
  flow,
  cdn.requests,
);

function ok<T>(response: { status: number; body: { data?: T } }, what: string) {
  if (response.status >= 300)
    throw new Error(
      `${what}: ${response.status} ${JSON.stringify(response.body)}`,
    );
  return response.body.data!;
}

async function learnerAccount(email: string, displayName: string) {
  const client = flow.visitor();
  ok(
    await client.signUp({
      email,
      username: email.split("@")[0]!.replace(/\W/gu, "_"),
      displayName,
    }),
    `sign up ${email}`,
  );
  return client;
}

const admin = await signedInAdmin(flow);
const course = await createCourse(flow, {
  title: "JavaScript Objects (quiz check)",
  pricing: "free",
  lessons: [{ preview: true }, {}],
});

const quiz = ok(
  await admin.post<{ id: string }>("/v1/quizzes/complete", {
    title: "Objects quiz",
    questions: [
      {
        questionType: "single_choice",
        prompt: "Which one is an object literal?",
        points: 1,
        options: [
          { text: "{}", isCorrect: true },
          { text: "[]", isCorrect: false },
        ],
      },
      {
        questionType: "short_answer",
        prompt:
          "How do you change the value of a property on an object that already exists?",
        explanation:
          "Assign a new value to it: user.name = 'Asha' or user['name'] = 'Asha'.",
        points: 5,
        options: [],
      },
      {
        questionType: "short_answer",
        prompt:
          "What is the difference between `const user = {}` and `let user = {}` when you change a property later?",
        explanation:
          "None for changing a property: const stops the name being pointed at a new object, not the object being changed.",
        points: 4,
        options: [],
      },
    ],
  }),
  "create quiz",
);
const published = ok(
  await admin.post<{
    versions: {
      id: string;
      versionNumber: number;
      publishedAt: string | null;
    }[];
  }>(`/v1/quizzes/${quiz.id}/publish`, {}),
  "publish quiz",
);
const versionId = published.versions
  .filter((version) => version.publishedAt)
  .sort((a, b) => b.versionNumber - a.versionNumber)[0]!.id;
const lesson = course.lessons[1]!;
const assignment = ok(
  await admin.post<{ id: string }>(
    `/v1/courses/${course.id}/lessons/${lesson.id}/quiz-assignment`,
    {
      quizVersionId: versionId,
      feedbackMode: "after_submit",
      passPercentage: 60,
      maxAttempts: 10,
    },
  ),
  "attach quiz",
);

const learner = await learnerAccount(MANUAL_ACCOUNTS.learner, "Asha Learner");
ok(await enrollForFree(learner, course), "enrol learner");

// The older learner takes the quiz while AI is off: random letters in both
// written answers, full marks by the old rule. This is what re-scoring fixes.
const earlier = await learnerAccount(MANUAL_ACCOUNTS.earlier, "Ravi Earlier");
ok(await enrollForFree(earlier, course), "enrol older learner");
await takeQuiz(earlier, GIBBERISH);
// The page marks the passed quiz lesson as finished, as it did for him.
ok(
  await earlier.post(`/v1/learning-progress/${course.slug}/batch`, {
    items: [{ lessonId: lesson.id, progressPercent: 100 }],
    watchedSeconds: 30,
    timeZone: "Asia/Kolkata",
  }),
  "older learner finished the quiz lesson",
);

async function takeQuiz(client: FlowClient, written: string) {
  const attempt = ok(
    await client.post<{
      id: string;
      questions: {
        id: string;
        questionType: string;
        options: { id: string; text: string }[];
      }[];
    }>(`/v1/quiz-assignments/${assignment.id}/attempts`, {}),
    "start attempt",
  );
  ok(
    await client.put(`/v1/quiz-attempts/${attempt.id}/answers`, {
      answers: attempt.questions.map((question) =>
        question.questionType === "short_answer"
          ? {
              questionId: question.id,
              responseValue: { selectedOptionIds: [], textResponse: written },
            }
          : {
              questionId: question.id,
              responseValue: {
                selectedOptionIds: [
                  question.options.find((option) => option.text === "{}")!.id,
                ],
              },
            },
      ),
    }),
    "save answers",
  );
  ok(await client.post(`/v1/quiz-attempts/${attempt.id}/submit`, {}), "submit");
}

const web = `http://127.0.0.1:${MANUAL_PORTS.web}`;
console.info(`
Ready for the hand check.
  App:              ${web}
  Quiz (learner):   ${web}/learn/${course.slug}?lessonId=${lesson.id}&view=quiz
  Sign-in codes:    http://127.0.0.1:${MANUAL_PORTS.control}/emails/code?to=<email>
  Staff:            ${MANUAL_ACCOUNTS.admin}
  Learner:          ${MANUAL_ACCOUNTS.learner}
  Older learner:    ${MANUAL_ACCOUNTS.earlier}
  Jev:              ${FAKE_JEV ? "stand-in on this computer (--fake-jev)" : "the real one; add its key in Platform → AI"}
Leave this window open. Press Ctrl+C to stop.
`);

async function stop() {
  control.close();
  cdn.server.close();
  await flow.close();
  process.exit(0);
}
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
