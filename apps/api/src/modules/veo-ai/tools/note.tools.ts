/** Lesson notes an AI app writes: checked, then saved as the draft. */
import {
  checkNoteInputSchema,
  veoAiGateResultSchema,
  saveNoteDraftOutputSchema,
  type CheckNoteInput,
} from "@veolms/contracts";
import { checkNoteDraft } from "../gates/note-gate.ts";
import { keptSources } from "../gates/sources.ts";
import { draftOf } from "./course-read.tools.ts";
import { requireLesson } from "./lecture.tools.ts";
import { defineTool } from "./registry.ts";
import type { ToolServices } from "./tool-services.ts";

const EXAMPLE = "3f0c8a52-6a0e-4c53-9d0b-2b1d7a4f9e11";
const common = {
  action: "note",
  untrusted: false,
  ownership: { by: "registry" },
  input: checkNoteInputSchema,
  permission: "lesson.content.update",
  courseOf: (input: CheckNoteInput) => input.courseId,
} as const;
const example: CheckNoteInput = {
  courseId: EXAMPLE,
  lessonId: EXAMPLE,
  doc: {
    schemaVersion: 1,
    blocks: [
      {
        type: "heading",
        level: 2,
        id: "timers-run-late",
        toggle: false,
        content: [{ type: "text", text: "Timers run late", marks: [] }],
      },
      {
        type: "paragraph",
        content: [
          {
            type: "text",
            text: "A timer waits at least that long.",
            marks: [],
          },
        ],
      },
    ],
  },
  sections: [
    { heading: "Timers run late", source: { from: "12:40", to: "14:05" } },
  ],
};

async function check(services: ToolServices, input: CheckNoteInput) {
  await requireLesson(services, input.courseId, input.lessonId);
  return checkNoteDraft(
    input.doc,
    input.sections,
    await services.transcript(input.courseId, input.lessonId),
    input.withoutTranscript,
  );
}

export const checkNote = defineTool({
  ...common,
  name: "check_note",
  kind: "read",
  door: "check_draft",
  help: {
    does: "Check drafted notes against the rules. Saves nothing.",
    example,
  },
  output: veoAiGateResultSchema,
  run: async (services: ToolServices, _actor, input) =>
    await check(services, input),
});

export const saveNoteDraft = defineTool({
  ...common,
  name: "save_note_draft",
  kind: "change",
  door: "save_draft",
  help: {
    does: "Check notes and save them as the lesson's draft, in the place of the draft that is there (a copy of it is kept). Learners read them only after publish_notes.",
    example,
  },
  output: saveNoteDraftOutputSchema,
  run: async (services: ToolServices, actor, input) =>
    await services.oneSaveAtATime(input.lessonId, async () => {
      const checked = await check(services, input);
      if (!checked.ok) return { saved: false, check: checked };
      const { courseId, lessonId } = input;
      // shortcut: a first draft the person starts between this read and the
      // save is replaced without a copy; send "must be new" if that is seen.
      const before = await draftOf(services, actor, input);
      const row = await services.keepDraft(actor, {
        kind: "note",
        courseId,
        lessonId,
        itemId: lessonId,
        withoutTranscript: input.withoutTranscript ?? false,
        sources: keptSources(
          input.sections.map(({ heading, source }) => ({
            item: heading,
            source,
          })),
        ),
        previous: before?.doc,
      });
      try {
        await services.actAs(actor).send({
          method: "PUT",
          path: `/courses/${courseId}/lessons/${lessonId}/notes/draft`,
          body: { doc: input.doc, expectedUpdatedAt: before?.updatedAt },
        });
      } catch (error) {
        await services.dropDraft(row);
        throw error;
      }
      return { saved: true, check: checked };
    }),
});
