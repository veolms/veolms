import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";
import type { PendingActionDraft } from "@veolms/contracts";
import { runTool, type AnyTool, type ToolCallRow } from "../tools/registry.ts";
import type { ReadToolServices, ToolServices } from "../tools/tool-services.ts";
import type { Call } from "./act-as.ts";
import { changesOf, defineAction, stampOf, type Look } from "./action.ts";

const COURSE = "22222222-2222-4222-8222-222222222222";
const MADE = "33333333-3333-4333-8333-333333333333";

function setup(course: { live: boolean; title?: string; toolDay?: number }) {
  const sent: Call[] = [];
  const asked: PendingActionDraft[] = [];
  const rows: ToolCallRow[] = [];
  const outcomes: string[] = [];
  const common = {
    door: "courses_change",
    input: z.strictObject({ courseId: z.uuid(), title: z.string() }),
    permission: "course.details.update",
    look: async (): Promise<Look> => ({
      says: `Rename '${course.title ?? "Node"}'`,
      live: course.live,
      before: { title: course.title ?? "Node" },
    }),
    calls: (input: { courseId: string; title: string }) => [
      {
        method: "PATCH" as const,
        path: `/courses/${input.courseId}/basics`,
        body: { title: input.title, version: 3 },
      },
    ],
  } as const;
  const help = { does: "Renames.", example: { courseId: COURSE, title: "x" } };
  const tools = [
    defineAction({ ...common, ...help, action: "rename", mode: "live" }),
    defineAction({
      ...common,
      ...help,
      action: "always",
      mode: "confirm",
      proof: true,
    }),
    defineAction({
      ...common,
      ...help,
      action: "atonce",
      mode: "change",
      perDay: { limit: 2, by: "person" },
    }),
  ] as unknown as AnyTool<ToolServices, ReadToolServices>[];
  const api = {
    get: async () => assert.fail("no look reads here"),
    send: async (call: Call) => {
      sent.push(call);
      return { id: MADE, email: "riya@x.com" };
    },
  };
  const services = {
    actAs: () => api,
    readAs: () => ({ get: api.get }),
    justSent: async () => [],
    storedFiles: async () => ({}),
    refundedSoFar: async () => 0,
  } as unknown as ToolServices;
  const run = (action: string, scopes?: string[], input: object = {}) =>
    runTool<ToolServices, ReadToolServices>(
      {
        tools,
        services,
        readServices: services as unknown as ReadToolServices,
        claimCall: async (row) => {
          rows.push(row);
          return {
            id: "c",
            minute: 0,
            day: 0,
            changes: 0,
            connectionMinute: 0,
            connectionDay: 0,
            connectionChanges: 0,
            toolDay: course.toolDay ?? 0,
            toolCourseDay: 0,
          };
        },
        finishCall: async (_id, outcome) => void outcomes.push(outcome),
        createPending: async (_actor, request) => {
          asked.push(request);
          return {
            status: "waiting_for_confirm",
            confirmId: MADE,
            summary: request.summary,
            link: "https://x.test/confirm/1",
            expiresAt: "2026-12-26T00:00:00.000Z",
            next: "Tell them.",
          };
        },
        codesFor: async () => new Map(),
        codesOfUsernames: async () => new Map(),
        assertAllowed: async () => {},
        assertCanManage: async () => {},
      },
      { id: COURSE, roles: [], ...(scopes ? { scopes } : {}) },
      `courses_${action}`,
      { courseId: COURSE, title: "Deno", ...input },
      "mcp",
    );
  return { run, sent, asked, rows, outcomes };
}

const WRITE = ["procodrr.read", "procodrr.write"];
const CONFIRM = ["procodrr.read", "procodrr.confirm"];

await test("an ordinary change on a draft runs at once and gives back only the id", async () => {
  const { run, sent, asked } = setup({ live: false });
  assert.deepEqual(await run("rename", WRITE), { done: true, id: MADE });
  assert.equal(sent.length, 1);
  assert.equal(asked.length, 0);
});

await test("the same change where learners see it waits for a Confirm", async () => {
  const { run, sent, asked } = setup({ live: true });
  const answer = (await run("rename")) as { status: string };
  assert.equal(answer.status, "waiting_for_confirm");
  assert.equal(sent.length, 0);
  assert.equal(asked[0]!.summary, "Rename 'Node'");
  assert.deepEqual(asked[0]!.input, { courseId: COURSE, title: "Deno" });
  assert.equal(asked[0]!.proof, false);
});

await test("an action that always asks never runs, and says when it needs proof", async () => {
  const { run, sent, asked } = setup({ live: false });
  await run("always", CONFIRM);
  assert.equal(sent.length, 0);
  assert.equal(asked[0]!.proof, true);
});

await test("a connection needs the right for what happens: change on a draft, confirm on a live thing", async () => {
  const live = setup({ live: true });
  await assert.rejects(live.run("rename", WRITE), { code: "VEO_AI_SCOPE" });
  assert.equal(live.asked.length + live.sent.length, 0);
  assert.deepEqual(live.outcomes, ["refused"]);
  const draft = setup({ live: false });
  await assert.rejects(draft.run("rename", CONFIRM), { code: "VEO_AI_SCOPE" });
  assert.equal(draft.asked.length + draft.sent.length, 0);
  await assert.rejects(draft.run("rename", ["procodrr.read"]), {
    code: "VEO_AI_SCOPE",
  });
});

await test("an action with a limit a day is refused at the limit", async () => {
  const under = setup({ live: false, toolDay: 1 });
  await under.run("atonce");
  const over = setup({ live: false, toolDay: 2 });
  await assert.rejects(over.run("atonce"), { code: "VEO_AI_TOOL_LIMIT" });
  assert.equal(over.sent.length, 0);
  assert.deepEqual(over.outcomes, ["limited"]);
});

await test("the fingerprint is of what is there now, in any key order, and not of the warning", () => {
  const look = { says: "A", live: true, before: { a: 1, b: { c: 2, d: 3 } } };
  const same = { before: { b: { d: 3, c: 2 }, a: 1 }, live: true, says: "A" };
  assert.equal(stampOf(look), stampOf({ ...same, warning: "214 learners" }));
  assert.notEqual(stampOf(look), stampOf({ ...look, says: "B" }));
  assert.notEqual(
    stampOf(look),
    stampOf({ ...look, before: { a: 1, b: { c: 2, d: 4 } } }),
  );
});

await test("the page is shown before and after of what changes, without version numbers", () => {
  const look = {
    says: "A",
    before: { title: "Node", level: "easy", tag: "old" },
  };
  const calls = [
    {
      method: "PATCH" as const,
      path: "/x",
      body: { title: "Deno", tag: null, version: 3, expectedDetailsVersion: 1 },
    },
  ];
  assert.deepEqual(changesOf(look, calls), [
    { field: "title", before: "Node", after: "Deno" },
    { field: "tag", before: "old", after: null },
  ]);
  assert.deepEqual(changesOf({ ...look, after: { title: "Bun" } }, calls), [
    { field: "title", before: "Node", after: "Bun" },
  ]);
  assert.deepEqual(
    changesOf({ says: "A", before: { title: "Node" } }, [
      { method: "DELETE", path: "/x" },
    ]),
    [{ field: "title", before: "Node", after: null }],
    "what a delete takes away",
  );
  assert.deepEqual(
    changesOf({ says: "A", before: { title: "Node" } }, [
      { method: "PATCH", path: "/x", body: { title: "Node" } },
    ]),
    [],
    "what stays the same",
  );
  const price = { priceMinor: 100, currency: "INR" };
  assert.deepEqual(
    changesOf(
      { says: "A", before: price, after: { ...price, priceMinor: 200 } },
      [],
    ),
    [
      { field: "priceMinor", before: 100, after: 200 },
      { field: "currency", before: "INR", after: "INR" },
    ],
    "a price says its currency",
  );
  assert.deepEqual(
    changesOf({ says: "A", before: price, after: price }, []),
    [],
  );
});

await test("a long title full of emoji is cut between two of them", async () => {
  for (const start of ["", "x"]) {
    const { summary, pageSummary } = (await defineAction({
      door: "courses_change",
      action: "long",
      does: "Renames.",
      example: {},
      input: z.strictObject({}),
      permission: "course.details.update",
      mode: "confirm",
      look: async () => ({ says: start + "😀".repeat(3000) }),
      calls: () => [],
    }).run(
      {
        readAs: () => ({}),
        justSent: async () => [],
        storedFiles: async () => ({}),
        refundedSoFar: async () => 0,
      } as never,
      { id: COURSE, roles: [] },
      {},
      {
        via: "mcp",
      } as never,
    )) as PendingActionDraft;
    assert.ok(summary.isWellFormed() && pageSummary.isWellFormed());
  }
});
