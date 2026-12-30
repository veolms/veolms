import assert from "node:assert/strict";
import { test } from "node:test";
import {
  permissions as ALL_PERMISSIONS,
  VEO_AI_DOOR_KIND,
} from "@veolms/contracts";
import { z } from "zod";
import { VEO_AI_TOOLS } from "../tools/tools.ts";
import { defineTool, type AnyTool } from "../tools/registry.ts";
import type { ReadToolServices, ToolServices } from "../tools/tool-services.ts";
import { ROLE_CAPABILITY_MAPPINGS } from "../../../../../../packages/database/src/seed/rbac.ts";
import {
  doorHelp,
  inputSchemaOf,
  jobAllowed,
  listTools,
  MCP_DOORS,
} from "./doors.ts";

type Job = AnyTool<ToolServices, ReadToolServices>;
const READ_ONLY = { scopes: ["procodrr.read"] };
const seenBy = (permissions: readonly string[], academy = permissions) =>
  VEO_AI_TOOLS.filter((job) =>
    jobAllowed(job, READ_ONLY, { permissions, academyPermissions: academy }),
  );

const admin = seenBy(ALL_PERMISSIONS);
const instructor = seenBy(ROLE_CAPABILITY_MAPPINGS.instructor, []);

await test("the tool list an AI app is given stays under 6,000 tokens", () => {
  for (const [who, jobs] of Object.entries({ admin, instructor })) {
    const tools = listTools(jobs);
    const tokens = Math.ceil(JSON.stringify(tools).length / 4);
    process.stdout.write(
      `${who}: ${tokens} tokens: ${tools.map((tool) => tool.name).join(", ")}\n`,
    );
    assert.ok(tokens < 6000, `${who}: ${tokens}`);
    assert.ok(tools.every((tool) => tool.annotations?.readOnlyHint === true));
    assert.ok(tools.every((tool) => tool.description));
  }
  assert.deepEqual(
    listTools(admin).map((tool) => tool.name),
    MCP_DOORS.filter(
      (door) =>
        VEO_AI_DOOR_KIND[door] === "read" &&
        VEO_AI_TOOLS.some((job) => job.door === door),
    ),
    "a connection that may only read sees no door that changes",
  );
  const full = VEO_AI_TOOLS.filter((job) =>
    jobAllowed(
      job,
      {},
      { permissions: ALL_PERMISSIONS, academyPermissions: ALL_PERMISSIONS },
    ),
  );
  const tools = listTools(full);
  const tokens = Math.ceil(JSON.stringify(tools).length / 4);
  assert.ok(tokens < 6000, `with every right: ${tokens}`);
  assert.equal(
    tools.find((tool) => tool.name === "courses_change")!.annotations
      ?.readOnlyHint,
    false,
  );
});

const fake = defineTool({
  name: "whoami",
  kind: "read",
  door: "courses_read",
  action: "fake",
  help: { does: "A made-up job.", example: { size: 3 } },
  ownership: { by: "none", why: "a test" },
  untrusted: false,
  input: z.strictObject({ size: z.number() }),
  output: z.object({}),
  permission: "course.read",
  platformWide: true,
  courseOf: () => null,
  run: async (_services: ToolServices) => ({}),
}) as Job;

await test("a door lists the actions the person may use, and is left out when there are none", () => {
  const may = (permissions: string[], academyPermissions: string[]) =>
    [fake].filter((job) =>
      jobAllowed(job, READ_ONLY, { permissions, academyPermissions }),
    );
  assert.deepEqual(listTools(may([], [])), []);
  assert.deepEqual(
    listTools(may(["course.read"], [])),
    [],
    "their own courses only, for a job about the whole academy",
  );
  const [door] = listTools(may(["course.read"], ["course.read"]));
  assert.equal(door!.name, "courses_read");
  assert.deepEqual(
    (door!.inputSchema.properties as Record<string, unknown>).action,
    { type: "string", enum: ["fake", "help"] },
  );
});

await test("a job that changes things is not allowed on a connection that may only read", () => {
  const save = VEO_AI_TOOLS.find((job) => job.name === "save_quiz_draft")!;
  const all = {
    permissions: ALL_PERMISSIONS,
    academyPermissions: ALL_PERMISSIONS,
  };
  assert.equal(jobAllowed(save, READ_ONLY, all), false);
  assert.equal(jobAllowed(save, { scopes: ["procodrr.write"] }, all), true);
  assert.ok(MCP_DOORS.includes("save_draft"));
});

await test("help names the actions, or one action's input with an example that fits it", () => {
  assert.deepEqual(doorHelp([fake]), {
    actions: [{ action: "fake", does: "A made-up job." }],
    next: 'Call help with input { "about": "<action>" } for its input.',
  });
  const one = doorHelp([fake], "fake") as Record<string, unknown>;
  assert.deepEqual(one.example, { size: 3 });
  assert.ok(JSON.stringify(one.input).includes("size"));
  assert.throws(() => doorHelp([fake], "nope"), /There is no action/u);
  for (const job of VEO_AI_TOOLS.filter((item) => item.action && item.help))
    assert.ok(job.input.safeParse(job.help!.example).success, job.name);
  for (const job of VEO_AI_TOOLS.filter((item) =>
    /^courses_(?:read|change)$/u.test(item.door),
  ))
    assert.ok(job.help, `${job.name} has no help`);
});

await test("every job's input can be described to an app, dates as text", () => {
  for (const job of VEO_AI_TOOLS) assert.ok(inputSchemaOf(job), job.name);
  const place = VEO_AI_TOOLS.find((job) => job.action === "place_quiz")!;
  assert.match(
    JSON.stringify(inputSchemaOf(place)),
    /"availableFrom":\{"anyOf":\[\{"type":"string","format":"date-time"\}/u,
  );
});
