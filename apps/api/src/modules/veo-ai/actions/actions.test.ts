import assert from "node:assert/strict";
import { test } from "node:test";
import type { ToolActor } from "../tools/registry.ts";
import type { ReadToolServices } from "../tools/tool-services.ts";
import { VEO_AI_TOOLS } from "../tools/tools.ts";
import { contextFor } from "./action.ts";

const ID = "3f0c8a52-6a0e-4c53-9d0b-2b1d7a4f9e11";
/** The file in the lesson. */
const FILE = "7d0c8a52-6a0e-4c53-9d0b-2b1d7a4f9e22";
const actor: ToolActor = { id: ID, roles: [] };
const actions = VEO_AI_TOOLS.filter((tool) => tool.spec);
/** Those the stand-ins below can answer; flows 102 to 106 run the rest. */
const onCourses = actions.filter((tool) =>
  ["courses_change", "teaching_change"].includes(tool.door),
);

/** Our API with one course in this state; it can only be read. */
const quizAs = (status: string) => ({
  id: ID,
  title: "Timers",
  status,
  versions: [
    { id: ID, versionNumber: 1, publishedAt: "2026-12-01", questionCount: 1 },
    { id: FILE, versionNumber: 2, publishedAt: "2026-12-02", questionCount: 1 },
  ],
  editableVersion: {
    id: ID,
    instructions: null,
    publishedAt: "2026-12-01" as string | null,
    questions: [{ id: ID, prompt: "How long?", options: [] }],
  },
  assignments: [
    {
      id: ID,
      quizVersionId: ID,
      courseId: ID,
      lessonId: ID,
      required: true,
    },
  ],
  learnerAttemptCount: 0,
});
const services = (
  status: string,
  over: Record<string, unknown> = {},
): ReadToolServices => {
  const text = { schemaVersion: 1, blocks: [] };
  const resource = { id: ID, mediaAssetId: FILE, title: "Slides" };
  const lesson = {
    id: ID,
    title: "Timers",
    contentType: "video",
    contentMediaId: FILE,
    isPublished: true,
    isPreview: false,
    detailsVersion: 1,
    resources: [resource],
    contents: [],
  };
  const course = { id: ID, title: "Node", status, version: 3 };
  const quiz = quizAs(status);
  const lab = {
    id: ID,
    title: "Add",
    kind: "function",
    status,
    editable: {
      suiteHash: "h",
      publishedAt: null,
      statement: "Add.",
      tests: { format: "script", source: "test()", tests: [] },
    },
    assignments: [{ id: ID, courseId: ID, lessonId: ID, noteOnly: false }],
  };
  const answers: Record<string, unknown> = {
    editor: {
      course,
      sections: [{ id: ID, title: "Basics", lessons: [lesson] }],
      includes: [{ id: ID, text: "3 lessons", detail: null }],
      pricing: null,
      settings: null,
      accessRules: null,
    },
    validation: { canPublish: true, errors: [] },
    draft: { doc: text, updatedAt: "2026-12-25T00:00:00.000Z" },
    notes: { doc: text },
    "partial-access": {
      items: [
        {
          courseId: ID,
          title: "Part",
          onSale: true,
          sectionIds: [ID],
          salePrice: 1,
          learnerCount: 0,
        },
      ],
    },
    "linked-courses": { items: [{ courseId: ID, title: "Other" }] },
    "course-include-options": { items: [{ id: ID, text: "Certificate" }] },
    "forensic-watermark": { enabled: false },
    categories: [{ id: ID, name: "Backend" }],
    mine: { courses: [course] },
    courses: {
      courses: [course],
      nextCursor: null,
      thresholdPercent: 95,
      thresholdSource: "academy",
      courseNote: null,
    },
    quizzes: quiz,
    "coding-exercises": lab,
    "quiz-assignments": [],
    "quiz-pricing": { pricingType: "free", price: 0, salePrice: null },
    latest: {
      job: {
        id: ID,
        status: "running",
        items: [{ quiz: { id: ID, title: "Timers", status: "draft" } }],
      },
    },
    settings: { thresholdPercent: 95, autoIssue: false },
    designs: { items: [{ id: ID, name: "Blue", kind: "upload" }] },
    links: { links: [{ id: ID, path: "/a", destination: "/b" }] },
    ...over,
  };
  return {
    readAs: () => ({
      get: async (path: string) =>
        // The last word of the path, or the one before an id.
        answers[path.split("?")[0]!.split("/").at(-1)!] ??
        answers[path.split("?")[0]!.split("/").at(-2)!] ??
        assert.fail(`nothing answers ${path}`),
    }),
    deletedPart: async () => ({ title: "Timers", shown: true }),
    fileName: async () => "timers.mp4",
    openImports: async () => [],
    justSent: async () => [],
    storedFiles: async () => ({}),
    refundedSoFar: async () => 0,
    runEstimate: async () => ({
      lectures: 3,
      quizzes: 3,
      codingAtMost: 1,
      lowInr: 10,
      highInr: 40,
      model: "Sonnet",
      blocked: null,
      leftOut: [],
    }),
  } as unknown as ReadToolServices;
};
/** `services`, with the quiz as the action needs it. */
const servicesFor = (action: string | undefined) => {
  const status = statusFor(action);
  const quiz = quizAs(status);
  if (action === "swap_quiz_version") quiz.assignments[0]!.quizVersionId = FILE;
  if (action === "publish_quiz") {
    quiz.versions = [];
    quiz.assignments = [];
    quiz.editableVersion.publishedAt = null;
  }
  return services(status, { quizzes: quiz });
};
const statusFor = (action: string | undefined) =>
  ["unpublish_course", "notify_learners", "place_quiz"].includes(action ?? "")
    ? "published"
    : "draft";

await test("every action has its own name, and its example is right", () => {
  assert.ok(actions.length > 45);
  assert.equal(
    new Set(VEO_AI_TOOLS.map((tool) => tool.name)).size,
    VEO_AI_TOOLS.length,
  );
  for (const { name, spec } of actions)
    assert.ok(spec!.input.safeParse(spec!.example).success, name);
});

await test("an action that always asks only describes itself, whatever the course's state", async () => {
  for (const tool of onCourses.filter((one) => one.kind === "confirm")) {
    // Its services cannot write: a call would throw here.
    const draft = (await tool.run(
      servicesFor(tool.action) as never,
      actor,
      tool.input.parse(tool.help!.example) as never,
      { via: "mcp" } as never,
    )) as { summary: string; stamp: string };
    assert.ok(draft.summary.length > 10 && draft.stamp, tool.name);
  }
});

await test("an action learners may see at once asks on a published course, and not on a draft", async () => {
  const live = onCourses.filter((tool) => tool.asks);
  assert.ok(live.length > 12);
  for (const tool of live) {
    const input = tool.input.parse(tool.help!.example) as never;
    if (tool.action === "add_short_link") continue; // about no course
    assert.ok(
      await tool.asks!(services("published"), actor, input),
      `${tool.name} on a published course`,
    );
    assert.equal(
      await tool.asks!(services("draft"), actor, input),
      null,
      `${tool.name} on a draft`,
    );
  }
});

await test("money, access and deletes that cannot be undone ask for proof of the person", () => {
  assert.deepEqual(
    actions
      .filter((tool) => tool.spec!.proof)
      .map((tool) => tool.action)
      .sort(),
    [
      "add_linked_course",
      "add_partial_offer",
      "ai_budget_raise",
      "ai_learner_comments_on",
      "ai_model_add",
      "ai_run_start",
      "ai_setup",
      "ai_share_summaries_on",
      "bundle_add",
      "bundle_delete",
      "bundle_edit",
      "cancel_processing",
      "chat_rules",
      "clear_lesson_content",
      "coupon_add",
      "coupon_delete",
      "coupon_edit",
      "delete_category",
      "delete_design",
      "delete_include_option",
      "delete_message",
      "delete_partial_offer",
      "delete_short_link",
      "edit_helper",
      "edit_partial_offer",
      "extend_access",
      "grant_access",
      "invite",
      "invite_revoke",
      "invite_roles",
      "invoice_details",
      "issue_certificate",
      "learner_security",
      "legal_page_reset",
      "make_helper",
      "member_remove",
      "member_roles",
      "refund",
      "registrant_add",
      "registrant_remove",
      "remove_helper",
      "remove_linked_course",
      "remove_quiz_from_lesson",
      "restore_access",
      "restore_certificate",
      "review_refund_request",
      "revoke_access",
      "revoke_certificate",
      "role_add",
      "role_delete",
      "role_edit",
      "set_access_rules",
      "set_price",
      "set_quiz_pass_price",
      "task_comment_delete",
      "task_delete",
      "ticket_delete_message",
      "verify_offline_payment",
      "workshop_cancel",
      "workshop_delete",
      "workshop_price",
    ],
  );
});

await test("what the page says cannot be undone asks for proof", async () => {
  for (const tool of onCourses.filter((one) => one.kind === "confirm")) {
    const { summary, proof } = (await tool.run(
      servicesFor(tool.action) as never,
      actor,
      tool.input.parse(tool.help!.example) as never,
      { via: "mcp" } as never,
    )) as { summary: string; proof: boolean };
    if (/cannot be undone/u.test(summary)) assert.ok(proof, tool.name);
  }
});

await test("a file that can still be swapped is not shown to learners, but can be taken away", async () => {
  const justSent = {
    ...services("published"),
    justSent: async (ids: readonly string[]) =>
      ids.includes(FILE) ? ["timers.mp4"] : [],
  } as unknown as ReadToolServices;
  const ask = async (name: string) => {
    const tool = actions.find((one) => one.action === name)!;
    const example = tool.help!.example as Record<string, unknown>;
    const input = tool.input.parse({
      ...example,
      ...("mediaId" in example ? { mediaId: FILE } : {}),
      ...("mediaAssetId" in example ? { mediaAssetId: FILE } : {}),
    }) as never;
    return tool.asks
      ? await tool.asks(justSent, actor, input)
      : await tool.run(justSent as never, actor, input, {
          via: "mcp",
        } as never);
  };
  for (const name of ["set_lesson_content", "add_resource", "publish_lesson"])
    await assert.rejects(ask(name), { code: "FILE_JUST_SENT" }, name);
  // An id in capitals is the same file.
  const shouting = actions.find((one) => one.action === "set_lesson_content")!;
  await assert.rejects(
    shouting.asks!(
      justSent,
      actor,
      shouting.input.parse({
        ...(shouting.help!.example as object),
        mediaId: FILE.toUpperCase(),
      }) as never,
    ),
    { code: "FILE_JUST_SENT" },
  );
  for (const name of [
    "hide_lesson",
    "delete_lesson",
    "clear_lesson_content",
    "cancel_processing",
  ])
    assert.ok(await ask(name), name);
});

const lookAt = async (
  action: string,
  input: Record<string, unknown>,
  over: Record<string, unknown>,
) =>
  await actions
    .find((tool) => tool.action === action)!
    .spec!.look(contextFor(services("published", over), actor), {
      courseId: ID,
      ...input,
    } as never);
const courseWith = (sections: unknown[]) => ({
  editor: {
    course: { id: ID, title: "Node", status: "published", version: 3 },
    sections,
  },
});

await test("a part somebody bought is not deleted", async () => {
  const part = { courseId: ID, title: "Part", learnerCount: 1, orderCount: 0 };
  await assert.rejects(
    lookAt(
      "delete_partial_offer",
      { partialCourseId: ID },
      { "partial-access": { items: [part] } },
    ),
    { code: "PARTIAL_ACCESS_IN_USE" },
  );
});

await test("a lesson that comes from another section is named", async () => {
  const [here, there] = [ID.replace("3", "4"), ID.replace("3", "5")];
  const look = await lookAt(
    "reorder_lessons",
    { sectionId: ID, orderedLessonIds: [there, here] },
    courseWith([
      { id: ID, title: "One", lessons: [{ id: here, title: "Here" }] },
      { id: here, title: "Two", lessons: [{ id: there, title: "There" }] },
    ]),
  );
  assert.match(look.says, /from another section: lesson "There"/u);
});

await test("a lesson's first file warns that learners have to finish it again", async () => {
  const give = (contentMediaId: string | null) =>
    lookAt(
      "set_lesson_content",
      { lessonId: ID, kind: "video", mediaId: ID },
      courseWith([
        {
          id: ID,
          title: "One",
          lessons: [
            { id: ID, title: "A", contentType: "video", contentMediaId },
          ],
        },
      ]),
    );
  assert.match((await give(null)).warning!, /do it again/u);
  assert.equal((await give(ID)).warning, undefined);
});
