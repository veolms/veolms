/**
 * An admin's AI app reads and changes the platform's settings. Keys never
 * leave, what learners see waits for the click, money and privacy need a
 * fresh code, and an admin can end anybody's AI app.
 */
import "./setup/mcp-env.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

import { signedUpLearner, startFlowApp } from "./setup/flow-app.ts";
import { createCourse, enrollForFree } from "./setup/flow-courses.ts";
import { startMcp } from "./setup/flow-mcp.ts";
import { takeABreak } from "./setup/flow-tool-calls.ts";

// After the setup: it fills the environment first.
const { config } = await import("../../src/config.ts");

const flow = await startFlowApp();
const { admin, connected, close } = await startMcp(flow);
let boss = await connected("platformboss", "admin");
const teacher = await connected("platformteacher", "instructor");
type Input = Record<string, unknown>;

function ok<T>(response: {
  status: number;
  body: { data?: T; error?: unknown };
}): T {
  assert.ok(
    response.status < 300,
    `answered ${response.status}: ${JSON.stringify(response.body.error)}`,
  );
  return response.body.data as T;
}

const KEY = "sk-ant-secretkey-0123456789-WXYZ";
ok(
  await admin.put("/v1/platform/ai-providers/anthropic", {
    apiKey: KEY,
    workspaceId: "wrkspc_hidden99",
  }),
);
const secrets = [KEY, "WXYZ", "wrkspc", "den99"];
const noSecret = (text: string, where: string) => {
  for (const secret of secrets)
    assert.ok(!text.includes(secret), `${where} gives "${secret}": ${text}`);
};
const read = async (action: string, input: Input = {}) => {
  const answer = await boss.act("platform_read", action, input);
  noSecret(JSON.stringify(answer), action);
  return answer.data as Input;
};
const change = async (action: string, input: Input = {}) => {
  const answer = await boss.act("platform_change", action, input);
  noSecret(JSON.stringify(answer), action);
  return answer;
};
const cannot = async (
  action: string,
  input: Input,
  door = "platform_change",
  who = boss,
) => {
  await takeABreak(flow, who.userId);
  const answer = await who.call(door, { action, input });
  assert.equal(answer.isError, true, `${action}: ${answer.text}`);
  noSecret(answer.text, action);
  return answer.text;
};
interface Page {
  proofNeeded: boolean;
  changes: { field: string; before: unknown; after: unknown }[];
}
const asks = async (action: string, input: Input) => {
  const answer = await change(action, input);
  assert.equal(answer.status, "waiting_for_confirm", JSON.stringify(answer));
  const id = answer.confirmId as string;
  const page = ok<Page>(await boss.browser.get(`/v1/ai-actions/${id}`));
  return { id, page };
};
const click = async (id: string, proof = false) =>
  (
    await boss.browser.post<{ state: string }>(
      `/v1/ai-actions/${id}/confirm`,
      proof ? { proof: { kind: "code", code: boss.backupCodes.shift()! } } : {},
    )
  ).body.data?.state;
const clickWithProof = async (asked: { id: string; page: Page }) => {
  assert.equal(asked.page.proofNeeded, true);
  assert.notEqual(await click(asked.id), "done");
  assert.equal(await click(asked.id, true), "done");
};

const course = await createCourse(flow, { title: "Open", pricing: "free" });

const READS: [string, Input][] = [
  ["settings", {}],
  ["brand", {}],
  ["home_page", {}],
  ["home_options", {}],
  ["home_videos", { courseId: course.id }],
  ["home_discussions", {}],
  ["legal_pages", {}],
  ["site_rebuild_status", {}],
  ["ai_settings", {}],
  ["chat_settings", {}],
  ["notices_sender", {}],
  ["veo_agent_profile", {}],
];

await test("an admin's app reads every setting without a key; a teacher's app reads none", async () => {
  for (const [action, input] of READS) {
    await read(action, input);
    assert.match(
      await cannot(action, input, "platform_read", teacher),
      /^(?:FORBIDDEN|NOT_FOUND)|There is no tool/u,
    );
  }
  const { providers } = await read("ai_settings");
  assert.ok(
    (providers as { provider: string; connected: boolean }[]).some(
      (one) => one.provider === "anthropic" && one.connected,
    ),
  );
});

await test("the home page's comments come without a name or a word of the learner", async () => {
  const meera = await signedUpLearner(flow, "meerahome");
  await enrollForFree(meera.client, course);
  const lessonId = course.lessons[0]!.id;
  await flow.database
    .updateTable("users")
    .set({ display_name: "Meera Xylophone" })
    .where("id", "=", meera.userId)
    .execute();
  const words =
    "Pineapple volcano is what I would call this lesson, it explains the whole idea so well that I watched it twice.";
  const thread = ok<{ id: string }>(
    await meera.client.post(
      `/v1/courses/${course.id}/lessons/${lessonId}/threads`,
      {
        courseId: course.id,
        lessonId,
        kind: "comment",
        content: words,
      },
    ),
  );
  const asked = await asks("home_discussion", {
    threadId: thread.id,
    do: "add",
  });
  assert.equal(await click(asked.id), "done");
  const text = JSON.stringify([
    await read("home_discussions"),
    await read("home_options"),
    await read("home_page"),
  ]);
  assert.match(text, new RegExp(thread.id, "u"));
  assert.doesNotMatch(text, /Pineapple|Xylophone|meerahome/iu);
});

await test("the default look changes at once; the streak waits, and security, invoices and chat rules need a code", async () => {
  await change("look_and_streak", { defaultDisplayMode: "dark" });
  const streak = await asks("look_and_streak", { streakThresholdPercent: 60 });
  assert.equal(await click(streak.id), "done");
  assert.equal(
    (await read("settings")).streakThresholdPercent,
    60,
    JSON.stringify(await read("settings")),
  );
  await clickWithProof(
    await asks("learner_security", { maxDevicesPerStudent: 2 }),
  );
  await clickWithProof(
    await asks("invoice_details", { companyName: "Example Ltd" }),
  );
  const settings = await read("settings");
  assert.equal(settings.maxDevicesPerStudent, 2);
  assert.equal(settings.invoiceCompany, "Example Ltd");
  await clickWithProof(await asks("chat_rules", { courseRetentionMonths: 24 }));
  await change("edit_chat_settings", { maxHelpersPerRoom: 5 });
  // Nought would end learners' private chats at once.
  assert.match(
    await cannot("edit_chat_settings", { maxDirectRequestsPerDay: 0 }),
    /VALIDATION_ERROR/u,
  );
  // The switch over all AI apps is the person's own.
  assert.match(
    await cannot("learner_security", { allowAiApps: false }),
    /VALIDATION_ERROR/u,
  );
});

await test("AI settings: lower at once, more money or a price only with a code, a key never", async () => {
  await clickWithProof(await asks("ai_budget_raise", { monthlyBudgetUsd: 40 }));
  await change("edit_ai_settings", { monthlyBudgetUsd: 20 });
  for (const monthlyBudgetUsd of [30, null])
    assert.match(
      await cannot("edit_ai_settings", { monthlyBudgetUsd }),
      /ai_budget_raise|VALIDATION_ERROR/u,
    );
  assert.match(
    await cannot("edit_ai_settings", { apiKey: KEY.replace("0", "1") }),
    /VALIDATION_ERROR/u,
  );
  for (const input of [{ enabled: true }, { effort: "high" }])
    assert.match(await cannot("edit_ai_settings", input), /VALIDATION_ERROR/u);
  const on = await asks("ai_setup", { enabled: true, effort: "low" });
  assert.match(JSON.stringify(on.page), /learners' comments/u);
  await clickWithProof(on);
  const model = {
    id: "claude-test-model",
    provider: "anthropic",
    label: "Test model",
    inputUsdPerMillion: 1,
    outputUsdPerMillion: 5,
  };
  await clickWithProof(await asks("ai_model_add", model));
  // What is not named stays: a cache price of nought would hide spending.
  await clickWithProof(
    await asks("ai_model_add", {
      ...model,
      cacheReadUsdPerMillion: 0.5,
      effort: false,
    }),
  );
  await clickWithProof(
    await asks("ai_model_add", { ...model, outputUsdPerMillion: 6 }),
  );
  const { models } = (await read("ai_settings")) as { models: Input[] };
  const kept = models.find((one) => one.id === model.id)!;
  assert.deepEqual(
    [kept.outputUsdPerMillion, kept.cacheReadUsdPerMillion, kept.effort],
    [6, 0.5, false],
  );
  const gone = await asks("ai_model_remove", { modelId: model.id });
  assert.equal(await click(gone.id), "done");
});

// A person has ten codes, and twenty clicks a minute.
boss = await connected("platformsecond", "admin");
await test("comment summaries reach an AI app only while an admin shares them", async () => {
  await flow.database
    .insertInto("lesson_confusion_summaries")
    .values({
      lesson_id: course.lessons[0]!.id,
      course_id: course.id,
      summary: JSON.stringify({
        concepts: [
          {
            concept: "Closures",
            confuses: "They think the value is copied",
            comments: 3,
            wrongShare: null,
          },
        ],
      }),
      comment_count: 3,
      answer_count: 0,
      input_hash: "test",
      model: null,
      built_by: null,
    })
    .execute();
  const concepts = async () => {
    await takeABreak(flow, boss.userId);
    const answer = await boss.call("get_confusion_summary", {
      courseId: course.id,
      lessonId: course.lessons[0]!.id,
    });
    assert.equal(answer.isError, false, answer.text);
    return answer.text;
  };
  assert.doesNotMatch(await concepts(), /Closures/u);
  await clickWithProof(await asks("ai_share_summaries_on", {}));
  assert.match(await concepts(), /Closures/u);
  await change("edit_ai_settings", { learnerComments: false });
  assert.doesNotMatch(await concepts(), /Closures/u);
  const again = await asks("ai_learner_comments_on", {});
  assert.match(JSON.stringify(again.page), /connected AI apps/u);
  await clickWithProof(again);
  assert.match(await concepts(), /Closures/u);
  await change("edit_ai_settings", { shareSummaries: false });
  assert.doesNotMatch(await concepts(), /Closures/u);
});

await test("the home page keeps what someone else saved meanwhile", async () => {
  const hero = { headline: "Learn it for real." };
  const saved = ok<{ settings: { hero: Input } }>(
    await admin.get("/v1/home/page-settings"),
  ).settings;
  ok(
    await admin.put("/v1/home/page-settings", {
      ...saved,
      hero: { ...saved.hero, eyebrow: "Learn with us" },
    }),
  );
  const first = await asks("edit_home_page", { hero });
  const page = ok<{ settings: { freeCourses: { title: string } } }>(
    await admin.get("/v1/home/page-settings"),
  ).settings;
  ok(
    await admin.put("/v1/home/page-settings", {
      ...page,
      freeCourses: { ...page.freeCourses, title: "Free for you" },
    }),
  );
  assert.notEqual(await click(first.id), "done");
  const again = await asks("edit_home_page", { hero });
  assert.equal(await click(again.id), "done");
  const now = await read("home_page");
  assert.equal((now.hero as Input).headline, "Learn it for real.");
  assert.equal((now.hero as Input).eyebrow, "Learn with us");
  assert.equal((now.freeCourses as Input).title, "Free for you");
});

await test("a legal page is changed word by word, and set back only with a code", async () => {
  const page = {
    slug: "contact",
    title: "Contact",
    description: "How to reach us",
    heading: "Contact us",
    effective: "",
    markdown: "Write to hello@example.com.\n\nWe answer in two days.",
  };
  const made = await asks("legal_page_save", page);
  assert.equal(await click(made.id), "done");
  const edited = await asks("legal_page_save", {
    slug: "contact",
    edits: [{ old: "two days", new: "one day" }],
  });
  assert.equal(await click(edited.id), "done");
  assert.equal(
    (await read("legal_page", { slug: "contact" })).markdown,
    "Write to hello@example.com.\n\nWe answer in one day.",
  );
  assert.match(
    await cannot("legal_page_save", {
      slug: "contact",
      edits: [{ old: "not in it", new: "x" }],
    }),
    /TEXT_NOT_FOUND/u,
  );
  await clickWithProof(await asks("legal_page_reset", { slug: "contact" }));
});

await test("names of the academy and its senders", async () => {
  const brand = await asks("edit_brand", { academyName: "Example Academy" });
  assert.equal(await click(brand.id), "done");
  assert.equal((await read("brand")).academyName, "Example Academy");
  const notices = await asks("notices_sender_name", {
    senderName: "Example notices",
  });
  assert.equal(await click(notices.id), "done");
  assert.equal((await read("notices_sender")).senderName, "Example notices");
  // Off: the click could never work, so the app hears it at once.
  config.VEO_AGENT_ENABLED = false;
  assert.match(
    await cannot("veo_agent_name", { agentName: "Vee" }),
    /AGENT_OFF/u,
  );
  config.VEO_AGENT_ENABLED = true;
  const veo = await asks("veo_agent_name", { agentName: "Vee" });
  assert.equal(await click(veo.id), "done");
  assert.equal((await read("veo_agent_profile")).agentName, "Vee");
});

await test("the public pages are built again at most twice a day, and the app hears how it went", async () => {
  for (let time = 0; time < 2; time += 1)
    assert.equal(typeof (await change("site_rebuild")).status, "string");
  assert.match(await cannot("site_rebuild", {}), /LIMIT|day/iu);
});

await test("an admin sees every connected AI app and can end one", async () => {
  type Listed = {
    connections: { id: string; staff: { id: string; name: string } }[];
  };
  const path = "/v1/platform/ai-connections";
  const { connections } = ok<Listed>(await boss.browser.get(path));
  const theirs = connections.find((one) => one.staff.id === teacher.userId)!;
  assert.equal(theirs.id, teacher.connectionId);
  assert.equal((await teacher.browser.get(path)).status, 403);
  // Nor an AI app itself, with its own key.
  const withKey = await flow.app.inject({
    url: path,
    headers: { authorization: `Bearer ${boss.key}` },
  });
  assert.equal(withKey.statusCode, 401);
  assert.equal(
    (await teacher.browser.delete(`${path}/${boss.connectionId}`)).status,
    403,
  );
  ok(await boss.browser.delete(`${path}/${theirs.id}`));
  await assert.rejects(
    teacher.client.listTools(),
    (error: { code?: number }) => error.code === 401,
  );
  assert.equal((await boss.browser.delete(`${path}/${theirs.id}`)).status, 404);
});

await close();
await flow.close();
