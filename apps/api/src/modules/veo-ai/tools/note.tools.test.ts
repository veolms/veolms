import assert from "node:assert/strict";
import { test } from "node:test";
import type { LessonNoteDoc } from "@veolms/contracts";
import { AppError } from "../../../lib/errors.ts";
import type { Call } from "../actions/act-as.ts";
import { saveNoteDraft } from "./note.tools.ts";
import type { ToolServices } from "./tool-services.ts";

const ID = "33333333-3333-4333-8333-333333333333";
const actor = { id: ID, roles: [] };
const note = (text: string): LessonNoteDoc => ({
  schemaVersion: 1,
  blocks: [{ type: "paragraph", content: [{ type: "text", text, marks: [] }] }],
});
const input = {
  courseId: ID,
  lessonId: ID,
  doc: note("New"),
  sections: [{ heading: "The note", source: { from: "0:01", to: "0:20" } }],
};
const SAVED_AT = "2026-12-25T10:00:00.000Z";

function fakes(over: { own?: LessonNoteDoc; refuse?: AppError } = {}) {
  const log: unknown[] = [];
  const services = {
    courseService: { findLessonById: async () => ({ id: ID }) },
    transcript: async () => [{ from: 0, to: 60, text: "Timers" }],
    oneSaveAtATime: async (_id: string, work: () => Promise<unknown>) =>
      await work(),
    reads: {
      notes: {
        getDraft: async () => {
          if (over.own) return { doc: over.own, updatedAt: SAVED_AT };
          throw new AppError(404, "NOTES_NOT_FOUND", "None.");
        },
      },
    },
    keepDraft: async (
      _actor: unknown,
      { previous }: { previous?: unknown },
    ) => {
      log.push({ kept: previous });
      return "row";
    },
    dropDraft: async (id: string) => log.push({ dropped: id }),
    actAs: () => ({
      send: async ({ method, path, body }: Call) => {
        log.push({ method, path, at: body?.expectedUpdatedAt });
        if (over.refuse) throw over.refuse;
        return {};
      },
    }),
  } as unknown as ToolServices;
  return { services, log };
}
const path = `/courses/${ID}/lessons/${ID}/notes/draft`;

await test("the person's own notes are kept before the AI's take their place", async () => {
  const own = note("Mine");
  const { services, log } = fakes({ own });
  const answer = await saveNoteDraft.run(services, actor, input, {
    via: "mcp",
  });
  assert.equal(answer.saved, true);
  assert.deepEqual(log, [{ kept: own }, { method: "PUT", path, at: SAVED_AT }]);
});

await test("a first draft keeps nothing, and a refused save leaves no trace", async () => {
  const first = fakes();
  await saveNoteDraft.run(first.services, actor, input, { via: "mcp" });
  assert.deepEqual(first.log, [
    { kept: undefined },
    { method: "PUT", path, at: undefined },
  ]);

  const changed = new AppError(409, "NOTES_CHANGED", "Changed.");
  const { services, log } = fakes({ own: note("Mine"), refuse: changed });
  await assert.rejects(
    saveNoteDraft.run(services, actor, input, {
      via: "mcp",
    }) as Promise<unknown>,
    changed,
  );
  assert.deepEqual(log.at(-1), { dropped: "row" });
});

await test("a note the gate refuses is not saved", async () => {
  const { services, log } = fakes();
  const answer = await saveNoteDraft.run(
    services,
    actor,
    { ...input, sections: [] },
    { via: "mcp" },
  );
  assert.equal(answer.saved, false);
  assert.deepEqual(log, []);
});

await test("a link to a quiz that is gone is refused before the save", async () => {
  const { services, log } = fakes();
  services.reads.notes.links = (async () => ({
    quizzes: [{ quizId: ID, title: null, problem: "deleted" }],
    labs: [],
  })) as never;
  const doc = note("See the quiz");
  doc.blocks.push({ type: "quiz", quizId: ID });
  const answer = await saveNoteDraft.run(
    services,
    actor,
    { ...input, doc },
    { via: "mcp" },
  );
  assert.equal(answer.saved, false);
  assert.match(answer.check.errors[0]!.message, new RegExp(ID, "u"));
  assert.deepEqual(log, []);
});
