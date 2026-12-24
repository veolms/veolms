import assert from "node:assert/strict";
import { test } from "node:test";
import { AppError } from "../../../lib/errors.ts";
import {
  ACTOR,
  COURSE,
  LESSON,
  OTHER,
  PRIVATE,
  read,
  TEXT_LESSON,
  WHEN,
} from "./course-read.testing.ts";

const course = {
  ...PRIVATE,
  id: COURSE,
  slug: "node",
  title: "Node",
  shortDescription: "Short",
  description: "Long",
  difficulty: "beginner",
  status: "draft",
  creatorId: OTHER,
  categoryId: null,
  instructorAlias: "The team",
  version: 4,
  updatedAt: WHEN,
  publishedAt: null,
  thumbnailUrl: "https://signed.test/picture",
};
const sections = [
  {
    ...PRIVATE,
    id: OTHER,
    title: "Basics",
    position: 1,
    lessons: [
      {
        ...PRIVATE,
        id: LESSON,
        title: "Timers",
        description: "d",
        contentType: "video",
        contentMediaId: OTHER,
        isPublished: true,
        isPreview: false,
        durationSeconds: 60,
        hasNotes: true,
        resources: [{ id: OTHER, title: "Slides", mediaAssetId: OTHER }],
      },
    ],
  },
];
const editorData = {
  ...PRIVATE,
  course,
  sections,
  accessRules: {
    id: OTHER,
    accessType: "everyone",
    durationType: "lifetime",
    durationDays: null,
  },
  pricing: {
    id: OTHER,
    pricingType: "paid",
    price: 999,
    salePrice: 499,
    currency: "INR",
    linkedOnly: false,
  },
  settings: {
    id: OTHER,
    allowQa: true,
    allowComments: true,
    allowDownloads: false,
    allowNotes: true,
    certificateEnabled: true,
    showInstructorName: true,
    language: "en",
    estimatedDuration: null,
  },
  includes: [{ ...PRIVATE, id: OTHER, text: "Lifetime access", icon: "x" }],
};
const opened = {
  course: {
    id: COURSE,
    title: "Node",
    shortDescription: "Short",
    description: "Long",
    difficulty: "beginner",
    status: "draft",
    categoryId: null,
    instructorAlias: "The team",
    version: 4,
    updatedAt: WHEN,
    publishedAt: null,
  },
  sections: [
    {
      id: OTHER,
      title: "Basics",
      lessons: [
        {
          id: LESSON,
          title: "Timers",
          kind: "video",
          isPublished: true,
          isPreview: false,
          durationSeconds: 60,
          hasNotes: true,
          resources: ["Slides"],
        },
      ],
    },
  ],
  accessRules: {
    accessType: "everyone",
    durationType: "lifetime",
    durationDays: null,
  },
  pricing: {
    pricingType: "paid",
    price: 999,
    salePrice: 499,
    currency: "INR",
    linkedOnly: false,
  },
  settings: {
    allowQa: true,
    allowComments: true,
    allowDownloads: false,
    allowNotes: true,
    certificateEnabled: true,
    showInstructorName: true,
    language: "en",
    estimatedDuration: null,
  },
  includes: [{ id: OTHER, text: "Lifetime access" }],
};

const word = (text: string) => [{ type: "text" as const, text, marks: [] }];
const doc = {
  schemaVersion: 1 as const,
  blocks: [
    {
      type: "heading" as const,
      level: 2 as const,
      id: "timers",
      toggle: false,
      content: word("Timers"),
    },
    {
      type: "idea" as const,
      id: "why",
      question: word("Why wait?"),
      children: [
        {
          type: "bulletList" as const,
          items: [{ type: "listItem" as const, content: word("To rest") }],
        },
        {
          type: "code" as const,
          language: "js",
          caption: word("Try it"),
          wrap: false,
          code: "setTimeout(run)",
        },
      ],
      deeper: [{ type: "paragraph" as const, content: word("The loop") }],
    },
    { type: "quiz" as const, quizId: OTHER },
    { type: "lab" as const, assignmentId: LESSON },
  ],
};

const NOTES = "Timers\nWhy wait?\nTo rest\nsetTimeout(run)\nTry it\nThe loop";

await test("open gives the course as the editor has it, and no picture address", async () => {
  const { output, checks } = await read(
    "open",
    { courseId: COURSE },
    { courses: { getCourseEditorData: async () => editorData } },
  );
  assert.deepEqual(output, opened);
  assert.deepEqual(checks, [["course.read", COURSE]]);
});

await test("preview is the same view, for whoever may preview", async () => {
  const { output, checks } = await read(
    "preview",
    { courseId: COURSE },
    { lifecycle: { previewCourseDraft: async () => editorData } },
  );
  assert.deepEqual(output, opened);
  assert.deepEqual(checks, [["course.preview", COURSE]]);
});

await test("catalogue gives 50 published courses a page", async () => {
  let asked: unknown;
  const { output, checks } = await read(
    "catalogue",
    { cursor: "abc" },
    {
      courses: {
        listPublishedCourses: async (query: unknown) => {
          asked = query;
          return {
            courses: [
              {
                ...course,
                pricing: { price: 999, salePrice: 499, currency: "INR" },
              },
            ],
            nextCursor: "next",
          };
        },
      },
    },
  );
  assert.deepEqual(asked, { limit: 50, cursor: "abc" });
  assert.deepEqual(output, {
    courses: [
      {
        id: COURSE,
        slug: "node",
        title: "Node",
        shortDescription: "Short",
        price: 999,
        salePrice: 499,
        currency: "INR",
      },
    ],
    nextCursor: "next",
  });
  assert.deepEqual(checks, [["course.read", "platform"]]);
});

await test("public_page is what a visitor sees: asked for without the person", async () => {
  let asked: unknown[] = [];
  const { output } = await read(
    "public_page",
    { courseId: COURSE },
    {
      courses: {
        getCourseOverviewData: async (...args: unknown[]) => {
          asked = args;
          return {
            course,
            creator: { id: OTHER, displayName: "Riya" },
            sections,
            pricing: editorData.pricing,
            includes: editorData.includes,
          };
        },
      },
    },
  );
  assert.deepEqual(asked, [COURSE]);
  assert.deepEqual(output, {
    title: "Node",
    shortDescription: "Short",
    description: "Long",
    instructorAlias: "The team",
    pricing: { price: 999, salePrice: 499, currency: "INR" },
    includes: ["Lifetime access"],
    sections: [
      { title: "Basics", lessons: [{ title: "Timers", isPreview: false }] },
    ],
  });
});

await test("home_preview has the texts and course titles, and nobody's comment", async () => {
  const listed = {
    visible: true,
    title: "Popular",
    subtitle: "",
    courses: [course],
  };
  const { output } = await read(
    "home_preview",
    {},
    {
      home: {
        getGuestPage: async () => ({
          hero: {
            eyebrow: "e",
            headline: "h",
            highlightedHeadline: "hh",
            description: "d",
            primaryActionLabel: "Browse",
          },
          popularCourses: listed,
          freeCourses: { ...listed, visible: false, courses: [] },
          discussions: {
            visible: true,
            title: "Talk",
            items: [{ body: "Riya wrote this" }],
          },
        }),
        getFestive: async () => ({
          enabled: false,
          greeting: "Happy Diwali",
          message: "m",
          couponCode: "D",
          theme: "diwali",
        }),
      },
    },
  );
  const courses = [{ id: COURSE, title: "Node" }];
  assert.deepEqual(output, {
    hero: {
      eyebrow: "e",
      headline: "h",
      highlightedHeadline: "hh",
      description: "d",
    },
    festive: {
      enabled: false,
      greeting: "Happy Diwali",
      message: "m",
      couponCode: "D",
    },
    popularCourses: { visible: true, title: "Popular", courses },
    freeCourses: { visible: false, title: "Popular", courses: [] },
  });
});

await test("check_before_publish says whether it is ready and what is wrong", async () => {
  const { output } = await read(
    "check_before_publish",
    { courseId: COURSE },
    {
      lifecycle: {
        validateCourse: async () => ({
          canPublish: false,
          sections: {},
          errors: [{ message: "Add a lesson.", sectionId: OTHER }],
        }),
      },
    },
  );
  assert.deepEqual(output, {
    ready: false,
    problems: [{ message: "Add a lesson." }],
  });
});

await test("uses gives the nine counts", async () => {
  const counts = {
    notes: 1,
    lessons: 2,
    lessonsInside: 0,
    quizzes: 0,
    labs: 0,
    resources: 0,
    learnersAnswered: 3,
    learnersWithWork: 0,
    learnersStarted: 0,
  };
  let asked: unknown[] = [];
  const { output, checks } = await read(
    "uses",
    { courseId: COURSE, kind: "quiz", id: OTHER },
    {
      uses: {
        getThingUses: async (...args: unknown[]) => {
          asked = args;
          return { ...counts, ...PRIVATE };
        },
      },
    },
  );
  assert.deepEqual(asked, [COURSE, "quiz", OTHER, ACTOR.id, ACTOR.roles]);
  assert.deepEqual(output, counts);
  assert.deepEqual(checks, [["course.curriculum.update", COURSE]]);
});

const lessonReads = {
  curriculum: { listLessonContents: async () => [] },
  notes: { findPublishedNote: async () => ({ doc, publishedAt: WHEN }) },
  noteQuizzes: {
    load: async () => ({
      ...PRIVATE,
      quizId: OTHER,
      title: "Check",
      questions: [
        {
          id: OTHER,
          type: "single_choice",
          prompt: "When?",
          options: [
            { id: OTHER, text: "Later" },
            { id: LESSON, text: "Now" },
          ],
        },
      ],
    }),
  },
};

await test("lesson_content gives the description, the published notes as text and their quiz", async () => {
  const { output, checks } = await read(
    "lesson_content",
    { courseId: COURSE, lessonId: LESSON },
    lessonReads,
  );
  assert.deepEqual(checks, [["course.preview", COURSE]]);
  assert.deepEqual(output, {
    title: "Timers",
    kind: "document",
    description: "About timers.",
    notes: NOTES,
    noteQuizzes: [
      {
        quizId: OTHER,
        title: "Check",
        questions: [{ prompt: "When?", options: ["Later", "Now"] }],
      },
    ],
    hasFile: true,
  });
});

await test("a note's quiz that is gone or graded now is left out, the lesson still reads", async () => {
  for (const code of ["NOTE_QUIZ_NOT_FOUND", "NOTE_QUIZ_GRADED"]) {
    const { output } = await read(
      "lesson_content",
      { courseId: COURSE, lessonId: LESSON },
      {
        ...lessonReads,
        noteQuizzes: {
          load: async () => {
            throw new AppError(409, code, "x");
          },
        },
      },
    );
    assert.deepEqual((output as { noteQuizzes: unknown }).noteQuizzes, []);
  }
});

await test("a lesson with no published notes has none; a reading's own text is its description", async () => {
  const { output } = await read(
    "lesson_content",
    { courseId: COURSE, lessonId: TEXT_LESSON },
    {
      ...lessonReads,
      curriculum: {
        listLessonContents: async () => [
          { content_type: "document", body: "The reading." },
        ],
      },
      notes: { findPublishedNote: async () => null },
    },
  );
  assert.deepEqual(output, {
    title: "Reading",
    kind: "document",
    description: "The reading.",
    notes: null,
    noteQuizzes: [],
    hasFile: false,
  });
});

await test("notes_draft gives the draft's text, or null when there is none", async () => {
  const input = { courseId: COURSE, lessonId: LESSON };
  const { output, checks } = await read("notes_draft", input, {
    notes: {
      getDraft: async () => ({
        ...PRIVATE,
        status: "draft",
        doc,
        publishedAt: null,
        updatedAt: WHEN,
      }),
    },
  });
  assert.deepEqual(output, {
    draft: { content: NOTES, status: "draft", updatedAt: WHEN },
  });
  assert.deepEqual(checks, [["lesson.content.update", COURSE]]);
  const none = await read("notes_draft", input, {
    notes: {
      getDraft: async () => {
        throw new AppError(404, "NOTES_NOT_FOUND", "x");
      },
    },
  });
  assert.deepEqual(none.output, { draft: null });
});

await test("notes_link_options lists what may be linked and what the draft links", async () => {
  let asked: unknown;
  const { output } = await read(
    "notes_link_options",
    { courseId: COURSE, lessonId: LESSON },
    {
      notes: {
        getDraft: async () => ({ doc }),
        linkOptions: async () => ({
          quizzes: [{ quizId: OTHER, title: "Check", questionCount: 1 }],
          labs: [{ assignmentId: LESSON, title: "Lab", kind: "function" }],
        }),
        links: async (_course: string, _lesson: string, ids: unknown) => {
          asked = ids;
          return {
            quizzes: [{ quizId: OTHER, title: null, problem: "missing" }],
            labs: [{ assignmentId: LESSON, title: "Lab", problem: null }],
          };
        },
      },
    },
  );
  assert.deepEqual(asked, { quizIds: [OTHER], assignmentIds: [LESSON] });
  assert.deepEqual(output, {
    options: [
      { kind: "quiz", id: OTHER, title: "Check" },
      { kind: "lab", id: LESSON, title: "Lab" },
    ],
    links: [
      { kind: "quiz", id: OTHER, title: null },
      { kind: "lab", id: LESSON, title: "Lab" },
    ],
  });
});

await test("content_link asks for the file's link and never for playback", async () => {
  // A method the fake does not have would throw.
  const { output, checks } = await read(
    "content_link",
    { courseId: COURSE, lessonId: LESSON, contentType: "document" },
    {
      curriculum: {
        getLessonContentLink: async () => ({
          ...PRIVATE,
          url: "https://signed.test/file",
          mimeType: "application/pdf",
          expiresAt: WHEN,
        }),
      },
    },
  );
  assert.deepEqual(output, {
    url: "https://signed.test/file",
    mimeType: "application/pdf",
    expiresAt: WHEN,
  });
  assert.deepEqual(checks, [["lesson.content.update", COURSE]]);
});

await test("a lesson of another course is not found, before anything is read", async () => {
  for (const [action, more] of [
    ["lesson_content", {}],
    ["notes_draft", {}],
    ["notes_link_options", {}],
    ["content_link", { contentType: "document" }],
  ] as const)
    await assert.rejects(
      read(action, { courseId: COURSE, lessonId: OTHER, ...more }, {}),
      { statusCode: 404 },
      action,
    );
});
