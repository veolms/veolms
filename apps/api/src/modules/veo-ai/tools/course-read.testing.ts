/** For the `courses_read` tests: runs one job through the real runner, on
 * services that answer what the test gives them. */
import assert from "node:assert/strict";
import type { CourseReads } from "./course-reads.ts";
import { runTool, type AnyTool } from "./registry.ts";
import type { ReadToolServices, ToolServices } from "./tool-services.ts";
import { VEO_AI_TOOLS } from "./tools.ts";

export const ACTOR = {
  id: "11111111-1111-4111-8111-111111111111",
  roles: ["instructor"],
};
export const COURSE = "22222222-2222-4222-8222-222222222222";
export const LESSON = "33333333-3333-4333-8333-333333333333";
export const OTHER = "44444444-4444-4444-8444-444444444444";
/** A reading written in the editor: no file. */
export const TEXT_LESSON = "55555555-5555-4555-8555-555555555555";
export const WHEN = "2026-12-24T10:00:00.000Z";
/** Spread into every service answer: none of it may come out. */
export const PRIVATE = {
  createdBy: { name: "Riya" },
  learnerName: "Riya",
  email: "riya@x.com",
};

type Fakes = { [Key in keyof CourseReads]?: Record<string, unknown> };

export async function read(
  action: string,
  input: Record<string, unknown>,
  reads: Fakes,
  refuse: { platformWide?: boolean; permission?: string } = {},
) {
  const checks: unknown[] = [];
  const check = (permission: string, where: unknown) => {
    checks.push([permission, where]);
    if (refuse.permission === permission) throw new Error("refused");
  };
  const services = {
    reads,
    courseService: {
      findLessonById: async (_course: string, id: string) =>
        ({
          [LESSON]: {
            id,
            title: "Timers",
            description: "About timers.",
            content_type: "document",
            content_media_id: OTHER,
          },
          [TEXT_LESSON]: {
            id,
            title: "Reading",
            description: null,
            content_type: "document",
            content_media_id: null,
          },
        })[id],
    },
    assertCanManage: async (_actor: unknown, id: string, permission: string) =>
      check(permission, id),
  } as unknown as ToolServices;
  const output = await runTool<ToolServices, ReadToolServices>(
    {
      tools: VEO_AI_TOOLS as AnyTool<ToolServices, ReadToolServices>[],
      services,
      readServices: services,
      claimCall: async () => ({
        id: "c",
        minute: 0,
        day: 0,
        changes: 0,
        connectionMinute: 0,
        connectionDay: 0,
        connectionChanges: 0,
        toolDay: 0,
        toolCourseDay: 0,
      }),
      finishCall: async () => {},
      createPending: async () => assert.fail("a read never asks to confirm"),
      codesFor: async () => new Map(),
      codesOfUsernames: async () => new Map(),
      assertAllowed: async (_actor, permission, platformWide) =>
        check(permission, platformWide ? "whole academy" : "platform"),
      assertCanManage: async (_actor, id, permission) => check(permission, id),
    },
    ACTOR,
    `courses_${action}`,
    input,
    "app",
  );
  assert.doesNotMatch(JSON.stringify(output), /riya/iu, action);
  return { output, checks };
}
