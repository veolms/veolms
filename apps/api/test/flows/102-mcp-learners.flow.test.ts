/**
 * An AI app reads results and learners as codes, never with a name, an
 * email or a phone number, and finds a learner only by a whole one.
 */
import "./setup/mcp-env.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

import { clearAllCaches } from "@veolms/api-core";
import { sql } from "kysely";

import { SYSTEM_ROLES } from "../../../../packages/database/src/seed/rbac.ts";

import { signedUpLearner, startFlowApp } from "./setup/flow-app.ts";
import {
  createCourse,
  enrollForFree,
  myCourseIds,
} from "./setup/flow-courses.ts";
import { createLab } from "./setup/flow-labs.ts";
import { startMcp } from "./setup/flow-mcp.ts";
import { takeABreak } from "./setup/flow-tool-calls.ts";

const flow = await startFlowApp();
const { admin, connected, close } = await startMcp(flow);
const boss = await connected("learnboss", "admin");
const second = await connected("learnsecond", "admin");
const teacher = await connected("learnteacher", "instructor");
type Who = typeof boss;
type Input = Record<string, unknown>;

const course = await createCourse(flow, {
  title: "Open course",
  pricing: "free",
});
const own = await createCourse(flow, {
  title: "Teacher's course",
  pricing: "free",
});
await flow.database
  .updateTable("courses")
  .set({ creator_id: teacher.userId })
  .where("id", "=", own.id)
  .execute();
clearAllCaches();

/** A learner whose details stand out in any text. */
async function person(label: string, name: string, phone: string) {
  const made = await signedUpLearner(flow, label);
  await flow.database
    .updateTable("users")
    .set({ display_name: name, phone_no: phone })
    .where("id", "=", made.userId)
    .execute();
  const { username, email } = await flow.database
    .selectFrom("users")
    .select(["username", "email"])
    .where("id", "=", made.userId)
    .executeTakeFirstOrThrow();
  return { ...made, name, phone, username, email: email! };
}
const riya = await person("riyastandsout", "Riya Zanzibar", "+919812345670");
const kabir = await person("kabirstandsout", "Kabir Quetzal", "+919812345671");
await enrollForFree(riya.client, course);
await enrollForFree(kabir.client, own);

const secrets = [riya, kabir].flatMap((one) => [
  one.name,
  one.name.split(" ")[1]!,
  one.email,
  one.phone,
  one.username,
  one.userId,
]);
/** Nothing that says who a learner is. */
function noPerson(text: string, where: string) {
  for (const secret of secrets)
    assert.ok(
      !text.toLowerCase().includes(secret.toLowerCase()),
      `${where} gives "${secret}" away: ${text}`,
    );
}
const read = async (
  who: Who,
  action: string,
  input: Input = {},
  door = "learners_read",
) => {
  const answer = await who.act(door, action, input);
  noPerson(JSON.stringify(answer), action);
  return (answer.data ?? answer) as Input;
};
const refused = async (
  who: Who,
  action: string,
  input: Input,
  door = "learners_read",
) => {
  await takeABreak(flow, who.userId);
  const answer = await who.call(door, { action, input });
  assert.equal(answer.isError, true, `${action}: ${answer.text}`);
  noPerson(answer.text, action);
  return answer.text;
};
const codeFor = async (who: Who, term: string) =>
  (await read(who, "find", { who: term })).learnerCode as string;

let riyaCode: string;

await test("a learner is found by a whole email, phone or username, as a code", async () => {
  riyaCode = await codeFor(boss, riya.email);
  assert.match(riyaCode, /^L-[A-Z2-9]{6}$/u);
  for (const term of [
    riya.email.toUpperCase(),
    "+91 98123 45670",
    "9812345670",
    riya.username,
    `@${riya.username}`,
  ])
    assert.equal(await codeFor(boss, term), riyaCode, term);
});

await test("a part of it, a name, or someone the person may not see is not found, in the same words", async () => {
  const nobody = await refused(boss, "find", { who: "nobody@example.com" });
  for (const term of [
    riya.email.slice(0, 8),
    riya.name,
    riya.phone.slice(-8),
    riya.username.slice(0, -1),
    riya.userId,
    "%%%",
  ])
    assert.equal(await refused(boss, "find", { who: term }), nobody, term);
  // Riya is not in the teacher's course, and phones are not for teachers.
  assert.equal(await refused(teacher, "find", { who: riya.email }), nobody);
  assert.equal(await refused(teacher, "find", { who: kabir.phone }), nobody);
  assert.match(await codeFor(teacher, kabir.email), /^L-/u);
});

await test("a code works only for the person it was given to", async () => {
  const opened = await read(boss, "open", { learner: riyaCode });
  assert.equal(opened.learnerCode, riyaCode);
  assert.match(JSON.stringify(opened.courses), /Open course/u);
  const unknown = await refused(boss, "open", { learner: "L-AAAAAA" });
  assert.match(unknown, /LEARNER_NOT_FOUND/u);
  assert.equal(await refused(second, "open", { learner: riyaCode }), unknown);
});

await test("a teacher's list holds only the learners of their own courses", async () => {
  const mine = await read(teacher, "list");
  assert.equal((mine.learners as unknown[]).length, 1);
  const all = await read(boss, "list", { sortBy: "progress" });
  assert.ok((all.learners as unknown[]).length >= 2);
  // The order of names would say who is who.
  await refused(boss, "list", { sortBy: "name" });
});

await test("a code of a learner who left the teacher's course opens nothing, and names nobody", async () => {
  const learner = await codeFor(teacher, kabir.email);
  const inOwn = flow.database
    .updateTable("enrollments")
    .where("user_id", "=", kabir.userId);
  await inOwn.set({ course_id: course.id }).execute();
  assert.match(
    await refused(teacher, "open", { learner }),
    /LEARNER_NOT_FOUND/u,
  );
  await inOwn.set({ course_id: own.id }).execute();
});

await test("the way to the next page of learners holds nobody's id", async () => {
  await sql`
    with made as (
      insert into users (id, username, display_name, email)
      select gen_random_uuid(), 'filler_' || n, 'Filler ' || n, 'filler' || n || '@example.com'
      from generate_series(1, 60) n returning id
    )
    insert into user_roles (user_id, role_id)
    select id, ${SYSTEM_ROLES.student.id}::uuid from made
  `.execute(flow.database);
  const first = await read(boss, "list");
  const cursor = first.nextCursor as string;
  assert.ok(cursor);
  const { rows } = await sql<{ id: string }>`select id from users`.execute(
    flow.database,
  );
  const plain = cursor + Buffer.from(cursor, "base64url").toString("latin1");
  assert.ok(!rows.some(({ id }) => plain.includes(id)));
  const next = await read(boss, "list", { cursor });
  const codes = (page: Input) =>
    (page.learners as { learnerCode: string }[]).map((one) => one.learnerCode);
  assert.ok(codes(next).length > 0);
  assert.ok(!codes(next).some((one) => codes(first).includes(one)));
  await refused(boss, "list", { cursor: "made-up" });
});

await test("no read about learners or results says who anyone is", async () => {
  // What learners and staff typed can name them too.
  const asked = await riya.client.post("/v1/storage/me/requests", {
    note: `${riya.name} here, call ${riya.phone}`,
  });
  assert.ok(asked.status < 300, JSON.stringify(asked.body));
  const helper = await admin.post("/v1/team/ta-accounts", {
    mainUserId: riya.userId,
    email: `helper.${riya.email}`,
  });
  assert.ok(helper.status < 300, JSON.stringify(helper.body));
  const learner = { learner: riyaCode };
  for (const [action, input] of [
    ["access", learner],
    ["enrollments", {}],
    ["storage", {}],
    ["storage", { filter: "requested" }],
    ["open_storage", learner],
    ["storage_settings", {}],
    ["helpers", {}],
    ["certificate_candidates", { courseId: course.id }],
  ] as [string, Input][])
    await read(boss, action, input);
  const newest = await read(boss, "enrollments");
  assert.ok(
    (newest.items as Input[]).some((item) => item.learnerCode === riyaCode),
    JSON.stringify(newest),
  );
  const range = { from: "2026-01-01", to: "2026-12-31" };
  for (const [action, input] of [
    ["dashboard", { range: "30d" }],
    ["overview", {}],
    ["overview", { ...range, courseId: course.id }],
    ["revenue", range],
    ["courses", {}],
    ["course_quizzes", { courseId: course.id }],
    ["learner_quizzes", learner],
    ["ai_usage", {}],
  ] as [string, Input][])
    await read(boss, action, input, "insights_read");
});

await test("a teacher reads their own results, not the academy's bill or another's course", async () => {
  await read(teacher, "overview", { courseId: own.id }, "insights_read");
  await refused(teacher, "overview", { courseId: course.id }, "insights_read");
  await refused(teacher, "ai_usage", {}, "insights_read");
  await refused(teacher, "access", { learner: "L-AAAAAA" });
});

await test("quiz and lab results name codes, and no written answer", async () => {
  const made = await admin.post<{ id: string }>("/v1/quizzes/complete", {
    title: "Sums",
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
  const published = await admin.post<{ versions: { id: string }[] }>(
    `/v1/quizzes/${made.body.data!.id}/publish`,
    {},
  );
  const placed = await admin.post<{ id: string }>(
    `/v1/courses/${course.id}/lessons/${course.lessons[0]!.id}/quiz-assignment`,
    { quizVersionId: published.body.data!.versions[0]!.id },
  );
  const assignmentId = placed.body.data!.id;
  const attempt = await riya.client.post<{
    id: string;
    questions: { id: string; options: { id: string; text: string }[] }[];
  }>(`/v1/quiz-assignments/${assignmentId}/attempts`, {});
  const { id, questions } = attempt.body.data!;
  await riya.client.put(`/v1/quiz-attempts/${id}/answers`, {
    answers: [
      {
        questionId: questions[0]!.id,
        responseValue: {
          selectedOptionIds: [
            questions[0]!.options.find((one) => one.text === "4")!.id,
          ],
        },
      },
    ],
  });
  await riya.client.post(`/v1/quiz-attempts/${id}/submit`, {});

  const insights = (action: string, input: Input) =>
    read(boss, action, input, "insights_read");
  const results = await insights("quiz_results", { assignmentId });
  assert.deepEqual(
    (results.students as Input[]).map((one) => [one.learnerCode, one.status]),
    [[riyaCode, "passed"]],
  );
  const answers = await insights("quiz_answers", {
    assignmentId,
    learner: riyaCode,
  });
  assert.match(JSON.stringify(answers), /2 \+ 2.*"isCorrect":true/su);
  assert.doesNotMatch(JSON.stringify(answers), /textResponse/u);

  const lab = await createLab(flow, admin, course, course.lessons[0]!.id);
  const lab_results = await insights("lab_results", {
    assignmentId: lab.assignmentId,
  });
  assert.match(JSON.stringify(lab_results), /Add two numbers/u);
});

interface Page {
  summary: string;
  proofNeeded: boolean;
  changes: { field: string; before: unknown; after: unknown }[];
  warning: string | null;
}
/** Whose app asks: each person has ten backup codes. */
let acting = boss;
/** Asks, and gives the request's id and our own page of it. */
const asks = async (action: string, input: Input) => {
  const answer = await acting.act("learners_change", action, input);
  assert.equal(answer.status, "waiting_for_confirm", JSON.stringify(answer));
  noPerson(JSON.stringify(answer), action);
  const id = answer.confirmId as string;
  const page = await acting.browser.get<Page>(`/v1/ai-actions/${id}`);
  assert.equal(page.status, 200, JSON.stringify(page.body));
  return { id, page: page.body.data! };
};
const click = (id: string, body: Input = {}) =>
  acting.browser.post<{ state: string; error: string | null }>(
    `/v1/ai-actions/${id}/confirm`,
    body,
  );
const code = () => ({
  proof: { kind: "code", code: acting.backupCodes.shift()! },
});
const confirmed = async (action: string, input: Input) => {
  const { id, page } = await asks(action, input);
  const done = await click(id, page.proofNeeded ? code() : {});
  assert.equal(
    done.body.data?.state,
    "done",
    `${action}: ${JSON.stringify(done.body)}`,
  );
  return page;
};
const change = (action: string, input: Input) =>
  refused(acting, action, input, "learners_change");
const mayOpen = async () => (await myCourseIds(riya.client)).includes(own.id);

await test("access is given only by the click with a code, and the page has the name", async () => {
  const given = { learner: riyaCode, courseId: own.id };
  const { id, page } = await asks("grant_access", given);
  assert.match(page.summary, /Riya Zanzibar/u);
  assert.equal(page.proofNeeded, true);
  assert.match(page.warning!, /Courses that came with this one/u);
  assert.ok((await click(id)).status >= 400, "no click without a code");
  assert.equal(await mayOpen(), false);

  // Given in our own app meanwhile: the click would not do what was shown.
  await admin.post("/v1/access/grants", {
    userId: riya.userId,
    courseId: own.id,
    validUntil: new Date(Date.now() + 86_400_000).toISOString(),
  });
  const late = await click(id, code());
  assert.ok(late.body.data?.state !== "done", JSON.stringify(late.body));
  assert.match(await change("grant_access", given), /ALREADY_HAS_ACCESS/u);

  const longer = await confirmed("extend_access", {
    ...given,
    extension: { kind: "lifetime" },
  });
  assert.match(JSON.stringify(longer.changes), /no end/u);
  assert.match(longer.warning!, /Courses that came with this one/u);
  assert.match(
    await change("extend_access", {
      ...given,
      extension: { kind: "extend", amount: 1, unit: "months" },
    }),
    /LIFETIME/u,
  );
  const gone = await confirmed("revoke_access", given);
  assert.match(gone.warning!, /No money goes back/u);
  assert.equal(await mayOpen(), false);
  const ends = async (at: Date | null) => {
    const ofRiya = { user_id: riya.userId, course_id: own.id };
    await flow.database
      .updateTable("access_grants")
      .set({ valid_until: at })
      .where((eb) => eb.and(ofRiya))
      .execute();
    await flow.database
      .updateTable("enrollments")
      .set({ access_expires_at: at })
      .where((eb) => eb.and(ofRiya))
      .execute();
  };
  await ends(new Date(Date.now() - 86_400_000));
  assert.match(await change("restore_access", given), /ENDED/u);
  await ends(null);
  const back = await confirmed("restore_access", given);
  assert.match(JSON.stringify(back.changes), /no end/u);
  assert.equal(await mayOpen(), true);
});

await test("a request for space is answered as shown, and uploads are stopped and allowed", async () => {
  // One connection may make sixty calls a minute; the first one is near it.
  acting = second;
  const learner = { learner: await codeFor(second, riya.email) };
  const limitBytes = 5 * 1024 ** 3;
  const { id, page } = await asks("approve_storage", {
    ...learner,
    limitBytes,
  });
  assert.match(JSON.stringify(page.changes), /5 GB/u);
  // Withdrawn and asked again: another request than the one shown.
  await riya.client.post("/v1/storage/me/requests/cancel");
  await riya.client.post("/v1/storage/me/requests", { note: "Again" });
  assert.ok((await click(id)).body.data?.state !== "done");
  await confirmed("approve_storage", { ...learner, limitBytes });
  assert.match(await change("decline_storage", learner), /NO_REQUEST/u);
  await riya.client.post("/v1/storage/me/requests", {});
  await confirmed("decline_storage", { ...learner, note: "Not now" });

  // A new limit or a block answers what the learner asked: the page says so.
  await riya.client.post("/v1/storage/me/requests", {});
  const more = await asks("storage_limit", { ...learner, limitBytes });
  assert.match(JSON.stringify(more.page.changes), /openRequest/u);
  await riya.client.post("/v1/storage/me/requests/cancel");
  await riya.client.post("/v1/storage/me/requests", { note: "Another" });
  assert.ok((await click(more.id)).body.data?.state !== "done");
  const stopped = await confirmed("block_uploads", {
    ...learner,
    reason: "Too many copies",
  });
  assert.match(JSON.stringify(stopped.changes), /declined/u);
  assert.match(await change("block_uploads", learner), /BLOCKED/u);
  await confirmed("unblock_uploads", learner);
  await confirmed("storage_limit", { ...learner, limitBytes: null });
  await confirmed("storage_default", { defaultLimitBytes: limitBytes });
  const counted = await second.act(
    "learners_change",
    "storage_recount",
    learner,
  );
  assert.equal(counted.done, true);
});

await test("a certificate is given by hand, taken back and made valid again", async () => {
  const riyaCode = await codeFor(second, riya.email);
  const page = await confirmed("issue_certificate", {
    learner: riyaCode,
    courseId: course.id,
  });
  assert.match(JSON.stringify(page.changes), /Riya Zanzibar/u);
  const list = await read(
    second,
    "certificates",
    { courseId: course.id },
    "teaching_read",
  );
  const { certificateId } = (list.items as { certificateId: string }[])[0]!;
  const it = { courseId: course.id, certificateId };
  await confirmed("revoke_certificate", { ...it, reason: "By mistake" });
  await confirmed("restore_certificate", it);
  assert.match(
    await change("issue_certificate", {
      learner: riyaCode,
      courseId: course.id,
    }),
    /HAS_CERTIFICATE/u,
  );
});

await test("a learner becomes a helper, whose account is paused, moved and closed", async () => {
  acting = second;
  const kabirCode = await codeFor(second, kabir.email);
  const riyaCode = await codeFor(second, riya.email);
  assert.match(
    await change("make_helper", { learner: riyaCode }),
    /ALREADY_HELPER/u,
  );
  const of = async (learnerCode: string) => {
    const { helpers } = (await read(second, "helpers")) as {
      helpers: {
        account: { learnerCode: string };
        of: { learnerCode: string } | null;
        status: string;
      }[];
    };
    return helpers.find((one) => one.of?.learnerCode === learnerCode);
  };
  const first = (await of(riyaCode))!.account.learnerCode;
  await confirmed("edit_helper", { helper: first, status: "suspended" });
  assert.equal((await of(riyaCode))!.status, "suspended");
  await confirmed("edit_helper", { helper: first, belongsTo: kabirCode });
  assert.equal((await of(kabirCode))!.account.learnerCode, first);
  const made = await confirmed("make_helper", {
    learner: riyaCode,
    email: `second.${riya.email}`,
  });
  assert.match(JSON.stringify(made.changes), /@/u, "the page has the email");
  await confirmed("remove_helper", { helper: first });
  assert.equal(await of(kabirCode), undefined);
});

await test("a new learner is added by the person, on our own page", async () => {
  const answer = await second.act("learners_change", "add_learner", {});
  assert.match(answer.openInBrowser as string, /\/students$/u);
});

await close();
await flow.close();
