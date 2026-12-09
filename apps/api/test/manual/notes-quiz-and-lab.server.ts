/**
 * The app for checking "a quiz and a mini lab inside a lesson's notes" by hand.
 *
 *   node apps/api/test/manual/notes-quiz-and-lab.server.ts
 *
 * Starts the real API on a database of its own (rebuilt on every start,
 * never the real one), with email kept in memory: a sign-in code is read
 * at http://notes.localhost:4491/emails/code?to=<email>. Then it adds the sample
 * data below and prints the links. The web app is started apart, from
 * apps/web, with VITE_API_BASE_URL=http://notes.localhost:4400/v1 and
 * VITE_CDN_URL=http://127.0.0.1:4490, on port 43950, and opened at
 * http://notes.localhost:43950 (see notes-manual-env.ts for why not 127.0.0.1).
 *
 * Sign-ins (no passwords; each asks for an emailed code):
 * - staff (admin):  admin@flow.test
 * - learner:        learner@notes-check.test   (joined the course)
 *
 * The sample: course "Node.js Basics (notes check)", lesson 2 "Modules:
 * sharing code between files". Its note has two short ideas, a "Check
 * yourself" quiz of three questions (one at a time, every wrong option has
 * a reason), and a closed "Practice" fold holding a mini lab whose starter
 * code fails three named tests.
 */
import { NOTES_MANUAL_HOST, NOTES_MANUAL_PORTS } from "./notes-manual-env.ts";
import "../journeys/journeys-env.ts";

import { FLOW_DATABASE_URL } from "../flows/setup/flow-env.ts";
import { rebuildTestDatabase } from "../flows/setup/flow-database.ts";
import { signedInAdmin, startFlowApp } from "../flows/setup/flow-app.ts";
import { createCourse, enrollForFree } from "../flows/setup/flow-courses.ts";
import { startCdnServer } from "../journeys/cdn-server.ts";
import { startControlServer } from "../journeys/control-server.ts";

export const NOTES_MANUAL_ACCOUNTS = {
  admin: "admin@flow.test",
  learner: "learner@notes-check.test",
};

await rebuildTestDatabase(FLOW_DATABASE_URL);
const flow = await startFlowApp({ logErrors: true });
await flow.app.listen({ port: NOTES_MANUAL_PORTS.api, host: "127.0.0.1" });
const cdn = await startCdnServer(NOTES_MANUAL_PORTS.cdn);
const control = await startControlServer(
  NOTES_MANUAL_PORTS.control,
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

const text = (value: string, code = false) =>
  code
    ? { type: "text", text: value, marks: [{ type: "code" }] }
    : { type: "text", text: value };

const admin = await signedInAdmin(flow);
const course = await createCourse(flow, {
  title: "Node.js Basics (notes check)",
  pricing: "free",
  lessons: [
    { title: "Welcome", preview: true },
    { title: "Modules: sharing code between files" },
  ],
});
const lesson = course.lessons[1]!;

// --- The quiz: published, never assigned, so a note can use it. ----------

const quiz = ok(
  await admin.post<{ id: string }>("/v1/quizzes/complete", {
    title: "Modules: check yourself",
    questions: [
      {
        questionType: "single_choice",
        prompt: "What does require('./math') give you?",
        points: 1,
        explanation:
          "require runs math.js once and hands back what it put in module.exports.",
        options: [
          { text: "What math.js put in module.exports", isCorrect: true },
          {
            text: "Every function written in math.js",
            isCorrect: false,
            feedback:
              "Only what math.js exports is shared. Everything else stays private to that file.",
          },
          {
            text: "The text of math.js",
            isCorrect: false,
            feedback:
              "require runs the file and returns its exports, not its text.",
          },
        ],
      },
      {
        questionType: "multiple_choice",
        prompt: "Which lines share a function called add with other files?",
        points: 1,
        explanation: "Both lines put add on module.exports.",
        options: [
          { text: "module.exports = { add };", isCorrect: true },
          { text: "module.exports.add = add;", isCorrect: true },
          {
            text: "const add = require('./add');",
            isCorrect: false,
            feedback:
              "This line takes add from another file. It doesn't share it.",
          },
        ],
      },
      {
        questionType: "true_false",
        prompt: "Node runs a file's code again every time you require it.",
        points: 1,
        explanation:
          "Node runs a file once and keeps its exports. Later require calls get the same object.",
        options: [
          {
            text: "True",
            isCorrect: false,
            feedback:
              "Node keeps the exports after the first require, so the file runs only once.",
          },
          { text: "False", isCorrect: true },
        ],
      },
    ],
  }),
  "create quiz",
);
ok(await admin.post(`/v1/quizzes/${quiz.id}/publish`, {}), "publish quiz");

// --- The mini lab: a function lab whose starter code fails every test. ----

const exercise = ok(
  await admin.post<{ id: string }>(
    `/v1/courses/${course.id}/coding-exercises`,
    {
      lessonId: lesson.id,
      title: "Find a file's extension",
      kind: "function",
      estimatedMinutes: 5,
    },
  ),
  "create lab",
);
const written = ok(
  await admin.patch<{ editable: { suiteHash: string } }>(
    `/v1/coding-exercises/${exercise.id}`,
    {
      statement:
        "Write `fileExtension(fileName)`. It returns the letters after the last dot in a file name, or an empty string when there is no dot.",
      starterFiles: [
        {
          path: "index.js",
          content:
            "function fileExtension(fileName) {\n  // Return the letters after the last dot.\n}\n",
        },
      ],
      solutionFiles: [
        {
          path: "index.js",
          content:
            'function fileExtension(fileName) {\n  const dot = fileName.lastIndexOf(".");\n  return dot === -1 ? "" : fileName.slice(dot + 1);\n}\n',
        },
      ],
      entry: { file: "index.js", name: "fileExtension" },
      tests: {
        format: "cases",
        cases: [
          {
            id: "simple",
            name: "A simple file name",
            args: ["notes.txt"],
            expected: "txt",
            compare: "deepEqual",
            hidden: false,
          },
          {
            id: "two-dots",
            name: "Two dots in the name",
            args: ["archive.tar.gz"],
            expected: "gz",
            compare: "deepEqual",
            hidden: false,
          },
          {
            id: "no-dot",
            name: "No dot at all",
            args: ["README"],
            expected: "",
            compare: "deepEqual",
            hidden: false,
          },
        ],
      },
    },
  ),
  "write lab",
);
ok(
  await admin.post(`/v1/coding-exercises/${exercise.id}/publish`, {
    suiteHash: written.editable.suiteHash,
    solutionPassed: true,
    starterFailed: true,
  }),
  "publish lab",
);
const practice = ok(
  await admin.get<{ items: { assignmentId: string }[] }>(
    `/v1/courses/${course.id}/lessons/${lesson.id}/practice`,
  ),
  "list labs",
);
const assignmentId = practice.items[0]!.assignmentId;

// --- The note: two short ideas, Check yourself, and a closed Practice fold.

const notesPath = `/v1/courses/${course.id}/lessons/${lesson.id}/notes`;
ok(
  await admin.request("PUT", `${notesPath}/draft`, {
    doc: {
      schemaVersion: 1,
      blocks: [
        {
          type: "paragraph",
          content: [text("One file can use code that another file shares.")],
        },
        {
          type: "heading",
          level: 2,
          id: "share",
          toggle: false,
          content: [text("How does a file share a function?")],
        },
        {
          type: "code",
          language: "javascript",
          caption: [],
          wrap: false,
          code: "// math.js\nfunction add(a, b) {\n  return a + b;\n}\nmodule.exports = { add };",
        },
        {
          type: "paragraph",
          content: [
            text("Whatever a file puts in "),
            text("module.exports", true),
            text(" is what other files can use."),
          ],
        },
        {
          type: "heading",
          level: 2,
          id: "use",
          toggle: false,
          content: [text("How does another file use it?")],
        },
        {
          type: "code",
          language: "javascript",
          caption: [],
          wrap: false,
          code: "// app.js\nconst { add } = require('./math');\nconsole.log(add(2, 3)); // 5",
        },
        {
          type: "paragraph",
          content: [
            text("require", true),
            text(" runs the file once and hands back its exports."),
          ],
        },
        {
          type: "heading",
          level: 2,
          id: "check-yourself",
          toggle: false,
          content: [text("Check yourself")],
        },
        { type: "quiz", quizId: quiz.id },
        {
          type: "heading",
          level: 2,
          id: "practice",
          toggle: true,
          open: false,
          content: [text("Practice")],
          children: [{ type: "lab", assignmentId }],
        },
      ],
    },
  }),
  "save note",
);
ok(await admin.post(`${notesPath}/publish`, {}), "publish note");

// --- The learner: joined the course, has not opened the note yet. ---------

const learner = flow.visitor();
ok(
  await learner.signUp({
    email: NOTES_MANUAL_ACCOUNTS.learner,
    username: "notes_check_learner",
    displayName: "Meera Learner",
  }),
  "sign up learner",
);
ok(await enrollForFree(learner, course), "enrol learner");

const web = `http://${NOTES_MANUAL_HOST}:${NOTES_MANUAL_PORTS.web}`;
console.info(`
Ready for the hand check.
  App:              ${web}
  Lesson (learner): ${web}/learn/${course.slug}?lessonId=${lesson.id}
  Sign-in codes:    http://${NOTES_MANUAL_HOST}:${NOTES_MANUAL_PORTS.control}/emails/code?to=<email>
  Staff:            ${NOTES_MANUAL_ACCOUNTS.admin}
  Learner:          ${NOTES_MANUAL_ACCOUNTS.learner}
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
