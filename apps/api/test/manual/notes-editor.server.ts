/**
 * The app for checking the "one idea at a time" notes editor by hand.
 *
 *   node apps/api/test/manual/notes-editor.server.ts
 *
 * Starts the real API on a database of its own (rebuilt on every start,
 * never the real one), with email kept in memory: a sign-in code is read
 * at http://editor.localhost:4511/emails/code?to=<email>. Pictures uploaded
 * in the editor go to a local store on the CDN port (see
 * notes-editor-object-store.ts), so they show in the editor and the reader.
 * Then it adds the sample data below and prints the links. The web app is
 * started apart, from apps/web, with
 * VITE_API_BASE_URL=http://editor.localhost:4420/v1 and
 * VITE_CDN_URL=http://127.0.0.1:4510, on port 43980, and opened at
 * http://editor.localhost:43980 (see notes-editor-manual-env.ts for why not
 * 127.0.0.1).
 *
 * Sign-ins (no passwords; each asks for an emailed code):
 * - staff (admin):  admin@flow.test
 * - learner:        learner@editor-check.test   (joined the course)
 *
 * The sample, course "Node.js Basics (editor check)":
 * 1. "Write ideas here": no notes, to write ideas, Go deeper, a timeline
 *    and pictures from nothing.
 * 2. "Turn sections into ideas": a draft shaped like a page pasted from
 *    Notion (a heading per topic, one with a "Go deeper" toggle, a Recap).
 * 3. "Reading ideas": published, three ideas (a quiz in the first, a
 *    timeline in the second, a Go deeper fold in the third), then a Recap.
 * 4. "Old-style note": published, headings and no ideas.
 * And one more published quiz on no lesson, for the "Check yourself" picker.
 */
import {
  EDITOR_MANUAL_DATABASE_URL,
  EDITOR_MANUAL_HOST,
  EDITOR_MANUAL_PORTS,
  EDITOR_MANUAL_STORAGE_ENV,
} from "./notes-editor-manual-env.ts";
import "../journeys/journeys-env.ts";

import type {
  CreateQuizQuestionRequest,
  LessonNoteDoc,
  NoteBlock,
  NoteInline,
} from "@veolms/contracts";

// flow-env.ts (through journeys-env.ts) points storage at an unreachable
// address. This app has a store of its own; the API reads its settings
// when it is first imported, so everything that starts it is imported
// below, after this line.
Object.assign(process.env, EDITOR_MANUAL_STORAGE_ENV);

const { FLOW_DATABASE_URL } = await import("../flows/setup/flow-env.ts");
const { rebuildTestDatabase } = await import("../flows/setup/flow-database.ts");
const { signedInAdmin, startFlowApp } =
  await import("../flows/setup/flow-app.ts");
const { createCourse, enrollForFree } =
  await import("../flows/setup/flow-courses.ts");
const { startCdnServer } = await import("../journeys/cdn-server.ts");
const { startControlServer } = await import("../journeys/control-server.ts");
const { startObjectStore } = await import("./notes-editor-object-store.ts");

export const EDITOR_MANUAL_ACCOUNTS = {
  admin: "admin@flow.test",
  learner: "learner@editor-check.test",
};

// The rebuild drops the database: make sure it is this app's own.
if (FLOW_DATABASE_URL !== EDITOR_MANUAL_DATABASE_URL) {
  throw new Error(
    "Refusing to rebuild a different database: this app only uses its own manual test database. Unset FLOW_TEST_DATABASE_URL and use EDITOR_MANUAL_DATABASE_URL.",
  );
}

await rebuildTestDatabase(FLOW_DATABASE_URL);
const flow = await startFlowApp({ logErrors: true });
await flow.app.listen({ port: EDITOR_MANUAL_PORTS.api, host: "127.0.0.1" });
// The test video is served through the store's port; the journey CDN
// itself listens on a spare port nobody calls.
const videos = await startCdnServer(0);
const store = await startObjectStore(EDITOR_MANUAL_PORTS.cdn, flow, {
  bucket: EDITOR_MANUAL_STORAGE_ENV.STORAGE_BUCKET,
  videos,
});
const control = await startControlServer(
  EDITOR_MANUAL_PORTS.control,
  flow,
  videos.requests,
);

function ok<T>(response: { status: number; body: { data?: T } }, what: string) {
  if (response.status >= 300)
    throw new Error(
      `${what}: ${response.status} ${JSON.stringify(response.body)}`,
    );
  return response.body.data!;
}

const text = (value: string, code = false): NoteInline =>
  code
    ? { type: "text", text: value, marks: [{ type: "code" }] }
    : { type: "text", text: value };
const paragraph = (...content: NoteInline[]): NoteBlock => ({
  type: "paragraph",
  content,
});
const line = (value: string): NoteBlock => paragraph(text(value));
const heading = (level: 1 | 2 | 3, id: string, value: string): NoteBlock => ({
  type: "heading",
  level,
  id,
  toggle: false,
  content: [text(value)],
});
const code = (value: string): NoteBlock => ({
  type: "code",
  language: "javascript",
  caption: [],
  wrap: false,
  code: value,
});
const bullets = (...items: string[]): NoteBlock => ({
  type: "bulletList",
  items: items.map((item) => ({ type: "listItem", content: [text(item)] })),
});

const admin = await signedInAdmin(flow);
const course = await createCourse(flow, {
  title: "Node.js Basics (editor check)",
  pricing: "free",
  lessons: [
    { title: "Write ideas here", preview: true },
    { title: "Turn sections into ideas" },
    { title: "Reading ideas" },
    { title: "Old-style note" },
  ],
});
const [writeLesson, turnLesson, readLesson, oldLesson] = course.lessons as [
  (typeof course.lessons)[number],
  (typeof course.lessons)[number],
  (typeof course.lessons)[number],
  (typeof course.lessons)[number],
];

// --- Quizzes: published, never assigned, so a note can use them. ---------

async function noteQuiz(
  title: string,
  questions: CreateQuizQuestionRequest[],
): Promise<string> {
  const quiz = ok(
    await admin.post<{ id: string }>("/v1/quizzes/complete", {
      title,
      questions,
    }),
    `create quiz "${title}"`,
  );
  ok(await admin.post(`/v1/quizzes/${quiz.id}/publish`, {}), "publish quiz");
  return quiz.id;
}

const readingQuizId = await noteQuiz("What is Node.js: check yourself", [
  {
    questionType: "single_choice",
    prompt: "What is Node.js?",
    points: 1,
    explanation:
      "Node.js runs JavaScript outside the browser, so it can read files and answer web requests.",
    options: [
      {
        text: "A program that runs JavaScript outside the browser",
        isCorrect: true,
      },
      {
        text: "A new language that looks like JavaScript",
        isCorrect: false,
        feedback: "Node.js runs plain JavaScript. It is not a new language.",
      },
      {
        text: "A browser for servers",
        isCorrect: false,
        feedback:
          "Node.js has no pages and no window. It runs code on a computer.",
      },
    ],
  },
  {
    questionType: "true_false",
    prompt: "Node.js can read a file on your computer.",
    points: 1,
    explanation:
      "Outside the browser, JavaScript may use the computer's files through Node.js.",
    options: [
      { text: "True", isCorrect: true },
      {
        text: "False",
        isCorrect: false,
        feedback:
          "A browser keeps pages away from your files. Node.js does not run in a browser.",
      },
    ],
  },
]);

// For the staff "Check yourself" picker: on no lesson and in no note.
await noteQuiz("The event loop: check yourself", [
  {
    questionType: "single_choice",
    prompt: "What does Node.js do while it waits for a file to be read?",
    points: 1,
    explanation:
      "Node.js runs other code while it waits, and comes back when the file is ready.",
    options: [
      { text: "It runs other code", isCorrect: true },
      {
        text: "It stops until the file is read",
        isCorrect: false,
        feedback:
          "Stopping would leave every other request waiting. Node.js moves on.",
      },
    ],
  },
  {
    questionType: "true_false",
    prompt: "A callback runs as soon as it is written.",
    points: 1,
    explanation: "A callback runs later, when what it waits for is done.",
    options: [
      {
        text: "True",
        isCorrect: false,
        feedback: "Writing a callback only hands it over. It runs later.",
      },
      { text: "False", isCorrect: true },
    ],
  },
]);

// --- The notes. -----------------------------------------------------------

async function saveNote(
  lesson: { id: string },
  doc: LessonNoteDoc,
  publish: boolean,
) {
  const notesPath = `/v1/courses/${course.id}/lessons/${lesson.id}/notes`;
  ok(await admin.request("PUT", `${notesPath}/draft`, { doc }), "save note");
  if (publish) ok(await admin.post(`${notesPath}/publish`, {}), "publish note");
}

// Lesson 2: a page as it comes from Notion: a heading per topic, one topic
// with a "Go deeper" toggle at its end, then a Recap. For "Turn into idea".
await saveNote(
  turnLesson,
  {
    schemaVersion: 1,
    blocks: [
      line("Three topics, pasted from a Notion page."),
      heading(2, "what-is-node-js", "What is Node.js?"),
      line("Node.js is a program that runs JavaScript outside the browser."),
      line("With it, JavaScript can read files and answer web requests."),
      heading(
        2,
        "how-does-node-js-run-code",
        "How does Node.js run your code?",
      ),
      line("You give Node.js a file, and it runs the file from top to bottom."),
      code('// hello.js\nconsole.log("Hello from Node.js");'),
      line("Type node hello.js in a terminal to run it."),
      {
        type: "toggle",
        summary: [text("Go deeper")],
        open: false,
        children: [
          line("Node.js uses V8, the JavaScript engine inside Chrome."),
          line("V8 turns your JavaScript into machine code before it runs."),
        ],
      },
      heading(
        2,
        "why-is-node-js-good-at-waiting",
        "Why is Node.js good at waiting?",
      ),
      line("A server spends most of its time waiting for files and networks."),
      line(
        "Node.js runs other code while it waits, so one process serves many people.",
      ),
      heading(2, "recap", "Recap"),
      bullets(
        "Node.js runs JavaScript outside the browser.",
        "node file.js runs a file.",
        "Node.js does other work while it waits.",
      ),
    ],
  },
  false,
);

// A small drawing for the first timeline event's picture column.
const TERMINAL_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 90"><rect x="4" y="4" width="152" height="82" rx="10" fill="#1f2937"/><path d="M24 30l18 15-18 15" stroke="#34d399" stroke-width="6" fill="none" stroke-linecap="round" stroke-linejoin="round"/><path d="M52 62h40" stroke="#e5e7eb" stroke-width="6" stroke-linecap="round"/></svg>';

// Lesson 3: three ideas, as a learner reads them.
await saveNote(
  readLesson,
  {
    schemaVersion: 1,
    blocks: [
      {
        type: "quote",
        content: [text("Three questions, one idea at a time.")],
      },
      {
        type: "idea",
        id: "what-is-node-js",
        question: [text("What is Node.js?")],
        children: [
          line(
            "Node.js is a program that runs JavaScript outside the browser.",
          ),
          code('// hello.js\nconsole.log("Hello from Node.js");'),
          paragraph(
            text("Run it with "),
            text("node hello.js", true),
            text(" in a terminal."),
          ),
          { type: "quiz", quizId: readingQuizId },
        ],
      },
      {
        type: "idea",
        id: "where-did-node-js-come-from",
        question: [text("Where did Node.js come from?")],
        children: [
          line("Node.js grew in a few big steps."),
          {
            type: "timeline",
            events: [
              {
                when: "2009",
                icon: "start",
                picture: { svg: TERMINAL_SVG, alt: "A terminal window" },
                content: [text("Ryan Dahl shows Node.js for the first time.")],
              },
              {
                when: "2010",
                icon: "package",
                content: [text("npm arrives, so people can share code.")],
              },
              {
                when: "May 2015",
                icon: "group",
                content: [
                  text("The Node.js Foundation brings everyone together."),
                ],
              },
            ],
          },
        ],
      },
      {
        type: "idea",
        id: "why-is-node-js-good-at-waiting",
        question: [text("Why is Node.js good at waiting?")],
        children: [
          line(
            "A server spends most of its time waiting for files and networks.",
          ),
          line("Node.js runs other code while it waits."),
        ],
        deeper: [
          line(
            "The part that decides what runs next is called the event loop.",
          ),
          line("It picks up a callback once the thing it waited for is done."),
        ],
      },
      heading(2, "recap", "Recap"),
      bullets(
        "Node.js runs JavaScript outside the browser.",
        "It began in 2009, and npm came a year later.",
        "It does other work while it waits.",
      ),
    ],
  },
  true,
);

// Lesson 4: an ordinary note, written before ideas existed.
await saveNote(
  oldLesson,
  {
    schemaVersion: 1,
    blocks: [
      line("This note has headings and no ideas, as notes had before."),
      heading(2, "installing-node-js", "Installing Node.js"),
      line("Download the LTS version from nodejs.org and run the installer."),
      paragraph(
        text("Check it worked: "),
        text("node --version", true),
        text(" prints a version number."),
      ),
      heading(2, "your-first-script", "Your first script"),
      code('// hello.js\nconsole.log("Hello from Node.js");'),
      line("Save the file, then run node hello.js."),
      heading(3, "if-it-does-not-run", "If it does not run"),
      bullets(
        "Open a new terminal after installing.",
        "Make sure you are in the folder with hello.js.",
      ),
    ],
  },
  true,
);

// --- The learner: joined the course, has not opened a note yet. ----------

const learner = flow.visitor();
ok(
  await learner.signUp({
    email: EDITOR_MANUAL_ACCOUNTS.learner,
    username: "editor_check_learner",
    displayName: "Meera Learner",
  }),
  "sign up learner",
);
ok(await enrollForFree(learner, course), "enrol learner");

const web = `http://${EDITOR_MANUAL_HOST}:${EDITOR_MANUAL_PORTS.web}`;
const helpers = `http://${EDITOR_MANUAL_HOST}:${EDITOR_MANUAL_PORTS.control}`;
const lessonLink = (lesson: { id: string }) =>
  `${web}/learn/${course.slug}?lessonId=${lesson.id}`;
console.info(`
Ready for the hand check.
  App:               ${web}
  Lesson studio:     ${web}/courses/${course.id}/edit/curriculum
  Learner links:
    1 Write ideas here:          ${lessonLink(writeLesson)}
    2 Turn sections into ideas:  ${lessonLink(turnLesson)}  (draft only)
    3 Reading ideas:             ${lessonLink(readLesson)}
    4 Old-style note:            ${lessonLink(oldLesson)}
  Sign in as staff:   ${helpers}/sign-in
  Sign in as learner: ${helpers}/sign-in?as=${EDITOR_MANUAL_ACCOUNTS.learner}
  Sign-in codes:      ${helpers}/emails/code?to=<email>
  Staff:   ${EDITOR_MANUAL_ACCOUNTS.admin}
  Learner: ${EDITOR_MANUAL_ACCOUNTS.learner}
Leave this window open. Press Ctrl+C to stop.
`);

async function stop() {
  control.close();
  store.close();
  videos.server.close();
  await flow.close();
  process.exit(0);
}
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
