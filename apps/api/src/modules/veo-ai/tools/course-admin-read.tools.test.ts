import assert from "node:assert/strict";
import { test } from "node:test";
import { ROLE_CAPABILITY_MAPPINGS } from "../../../../../../packages/database/src/seed/rbac.ts";
import { AppError } from "../../../lib/errors.ts";
import { jobAllowed } from "../mcp/doors.ts";
import {
  ACTOR,
  COURSE,
  LESSON,
  OTHER,
  PRIVATE,
  read,
  WHEN,
} from "./course-read.testing.ts";
import { VEO_AI_TOOLS } from "./tools.ts";

await test("settings gives the course's switches and its video watermark", async () => {
  const { output, checks } = await read(
    "settings",
    { courseId: COURSE },
    {
      configuration: {
        findSettingsByCourseId: async () => ({
          ...PRIVATE,
          id: OTHER,
          allow_qa: true,
          allow_comments: true,
          allow_downloads: false,
          allow_notes: true,
          certificate_enabled: true,
          quiz_notifications_enabled: true,
          quizzes_published: false,
          show_instructor_name: true,
          language: "en",
          estimated_duration: 90,
        }),
      },
      watermark: {
        getForensicWatermark: async () => ({
          enabled: true,
          locked: true,
          available: true,
        }),
      },
    },
  );
  assert.deepEqual(output, {
    settings: {
      allowQa: true,
      allowComments: true,
      allowDownloads: false,
      allowNotes: true,
      certificateEnabled: true,
      quizNotificationsEnabled: true,
      quizzesPublished: false,
      showInstructorName: true,
      language: "en",
      estimatedDuration: 90,
    },
    watermark: { enabled: true, locked: true, available: true },
  });
  assert.deepEqual(checks, [["course.details.update", COURSE]]);
});

const priceReads = {
  configuration: {
    findAccessRuleByCourseId: async () => ({
      id: OTHER,
      access_type: "restricted",
      duration_type: "fixed_duration",
      duration_days: 365,
    }),
    findPricingByCourseId: async () => ({
      id: OTHER,
      pricing_type: "paid",
      price: 999,
      sale_price: 499,
      currency: "INR",
    }),
  },
  partialAccess: {
    listPartialAccess: async () => ({
      items: [
        {
          ...PRIVATE,
          courseId: OTHER,
          title: "Part 1",
          status: "published",
          salePrice: 199,
          currency: "INR",
          learnerCount: 3,
        },
      ],
    }),
  },
  linkedCourses: {
    listLinkedCourses: async () => [
      { courseId: LESSON, title: "SQL", slug: "sql", status: "published" },
    ],
  },
};

await test("access_and_price needs both rights, and gives rules, prices, parts and linked courses", async () => {
  const input = { courseId: COURSE };
  const { output, checks } = await read("access_and_price", input, priceReads);
  assert.deepEqual(output, {
    accessRules: {
      accessType: "restricted",
      durationType: "fixed_duration",
      durationDays: 365,
    },
    pricing: {
      pricingType: "paid",
      price: 999,
      salePrice: 499,
      currency: "INR",
      linkedOnly: false,
    },
    parts: [
      {
        courseId: OTHER,
        title: "Part 1",
        status: "published",
        salePrice: 199,
        currency: "INR",
      },
    ],
    linkedCourses: [{ courseId: LESSON, title: "SQL", status: "published" }],
  });
  assert.deepEqual(checks, [
    ["course.pricing.update", COURSE],
    ["course.details.update", COURSE],
  ]);
  await assert.rejects(
    read("access_and_price", input, priceReads, {
      permission: "course.details.update",
    }),
  );
});

await test("include_options and categories are lists of short labels", async () => {
  const options = await read(
    "include_options",
    {},
    {
      includeOptions: {
        listOptions: async (owner: string) => [
          { ...PRIVATE, id: owner, text: "Certificate", icon: "x" },
        ],
      },
    },
  );
  assert.deepEqual(options.output, {
    options: [{ id: ACTOR.id, label: "Certificate" }],
  });
  assert.deepEqual(options.checks, [["course.create", "platform"]]);
  const categories = await read(
    "categories",
    {},
    {
      categories: {
        listCategories: async () => [{ id: OTHER, name: "Backend", slug: "b" }],
      },
    },
  );
  assert.deepEqual(categories.output, {
    categories: [{ id: OTHER, categoryName: "Backend" }],
  });
});

await test("media_status by file: how far it is and where it came from", async () => {
  let asked: unknown[] = [];
  const media = {
    getVideoJobProgress: async (...args: unknown[]) => {
      asked = args;
      return { status: "processing", progressPercent: 40, error: null };
    },
    getMediaSource: async () => ({
      source: { url: "https://youtu.be/x", title: "T", channel: "Riya" },
    }),
  };
  const input = { mediaId: OTHER };
  const { output, checks } = await read("media_status", input, { media });
  assert.deepEqual(asked, [OTHER, ACTOR.id, ACTOR.roles]);
  assert.deepEqual(output, {
    status: "processing",
    percent: 40,
    sourceUrl: "https://youtu.be/x",
    importStatus: null,
    mediaId: OTHER,
  });
  assert.deepEqual(checks, [["course.curriculum.update", "platform"]]);

  const failing = (code: string) =>
    read("media_status", input, {
      media: {
        ...media,
        getVideoJobProgress: async () => {
          throw new AppError(404, code, "x");
        },
      },
    });
  const never = await failing("JOB_NOT_FOUND");
  assert.equal((never.output as { status: unknown }).status, null);
  await assert.rejects(failing("MEDIA_NOT_FOUND"), { statusCode: 404 });
});

await test("media_status by lesson: how its YouTube import stands", async () => {
  const { output, checks } = await read(
    "media_status",
    { courseId: COURSE, lessonId: LESSON },
    {
      youtubeImports: {
        findLessonImport: async () => ({
          import: { mediaId: OTHER, status: "downloading" },
        }),
      },
    },
  );
  assert.deepEqual(output, {
    status: null,
    percent: null,
    sourceUrl: null,
    importStatus: "downloading",
    mediaId: OTHER,
  });
  assert.deepEqual(checks, [
    ["course.curriculum.update", COURSE],
    ["lesson.video.import_youtube", COURSE],
  ]);
  for (const input of [
    {},
    { courseId: COURSE },
    { lessonId: LESSON },
    { mediaId: OTHER, courseId: COURSE, lessonId: LESSON },
  ])
    await assert.rejects(read("media_status", input, {}), {
      code: "VALIDATION_ERROR",
    });
});

await test("upload_status counts the parts; static_page_status says how the public page stands", async () => {
  const upload = await read(
    "upload_status",
    { mediaId: OTHER },
    {
      media: {
        getMultipartUploadStatus: async () => ({
          partSize: 5,
          totalParts: 3,
          uploadedParts: [{ partNumber: 1, etag: "secret" }],
        }),
      },
    },
  );
  assert.deepEqual(upload.output, {
    partSize: 5,
    totalParts: 3,
    uploadedCount: 1,
  });
  const input = { courseId: COURSE };
  const page = await read("static_page_status", input, {
    staticPages: {
      getStatus: () => ({
        courseId: COURSE,
        status: "running",
        message: null,
        updatedAt: WHEN,
        runUrl: "https://ci.test/1",
      }),
    },
  });
  assert.deepEqual(page.output, {
    status: "running",
    message: null,
    updatedAt: WHEN,
  });
  const none = await read("static_page_status", input, {});
  assert.deepEqual(none.output, {
    status: "idle",
    message: null,
    updatedAt: null,
  });
});

await test("bin and short_links are about the whole academy, so an instructor has neither", async () => {
  const bin = await read(
    "bin",
    { cursor: "c" },
    {
      bin: {
        listDeletedCourses: async (limit: number, cursor: string) => ({
          courses: [
            {
              ...PRIVATE,
              id: OTHER,
              title: `${limit}${cursor}`,
              deletedAt: WHEN,
            },
          ],
          nextCursor: null,
        }),
      },
    },
  );
  assert.deepEqual(bin.output, {
    courses: [{ id: OTHER, title: "50c", deletedAt: WHEN }],
    nextCursor: null,
  });
  assert.deepEqual(bin.checks, [["course.restore", "whole academy"]]);

  const link = {
    id: OTHER,
    path: "/node",
    destination: "https://x.test",
    mode: "redirect",
    redirectStatus: 302,
    isActive: true,
    visitCount: 7,
  };
  const shortLinks = {
    list: async () => [
      { ...link, createdBy: { id: OTHER, name: "Asha" } },
      { ...link, createdBy: null },
    ],
    check: async (path: string) => ({
      path,
      available: false,
      reason: "Taken.",
      suggestion: "/node-2",
    }),
  };
  const listed = await read("short_links", {}, { shortLinks });
  assert.deepEqual(listed.output, {
    links: [
      { ...link, createdByStaffName: "Asha" },
      { ...link, createdByStaffName: null },
    ],
    check: null,
  });
  assert.deepEqual(listed.checks, [["link.manage", "whole academy"]]);
  const checked = await read("short_links", { check: "/node" }, { shortLinks });
  assert.deepEqual(checked.output, {
    links: null,
    check: {
      path: "/node",
      available: false,
      reason: "Taken.",
      suggestion: "/node-2",
    },
  });

  // As the database gives an instructor: rights on their own courses only.
  const offered = VEO_AI_TOOLS.filter((job) =>
    jobAllowed(
      job,
      { scopes: ["procodrr.read"] },
      {
        permissions: [
          ...ROLE_CAPABILITY_MAPPINGS.instructor,
          "course.restore",
          "link.manage",
        ],
        academyPermissions: [],
      },
    ),
  ).map((job) => job.action);
  assert.ok(offered.includes("open"));
  assert.ok(!offered.includes("bin"));
  assert.ok(!offered.includes("short_links"));
});
