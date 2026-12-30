/** Coding labs an AI app writes: checked, then saved as a draft. */
import {
  checkLabInputSchema,
  saveLabDraftInputSchema,
  saveLabDraftOutputSchema,
  veoAiGateResultSchema,
  type CheckLabInput,
  type CodingExercise,
  type CourseCodingExercisesResponse,
} from "@veolms/contracts";
import { AppError } from "../../../lib/errors.ts";
import { DEFAULT_CODING_SETTINGS } from "../../coding-practice/shared/coding.suite.ts";
import { checkLabDraft } from "../gates/lab-gate.ts";
import { keptSources } from "../gates/sources.ts";
import { requireLesson } from "./lecture.tools.ts";
import { defineTool } from "./registry.ts";
import type { ToolServices } from "./tool-services.ts";

const EXAMPLE = "3f0c8a52-6a0e-4c53-9d0b-2b1d7a4f9e11";
const example: CheckLabInput = {
  courseId: EXAMPLE,
  lessonId: EXAMPLE,
  title: "Add the numbers",
  kind: "function",
  difficulty: "easy",
  estimatedMinutes: 10,
  topics: ["Arrays"],
  statement: "Write sum(list): it returns all numbers of the list added up.",
  starterFiles: [
    { path: "index.js", content: "function sum(list) {\n  // TODO\n}" },
  ],
  solutionFiles: [
    {
      path: "index.js",
      content:
        "function sum(list) {\n  return list.reduce((a, b) => a + b, 0);\n}",
    },
  ],
  entry: { file: "index.js", name: "sum" },
  tests: {
    format: "cases",
    cases: [
      {
        id: "two",
        name: "two numbers",
        args: [[1, 2]],
        expected: 3,
        compare: "deepEqual",
        hidden: false,
      },
    ],
  },
  hints: [{ id: "h1", body: "Look at reduce.", unlockAfterFailedSubmits: 0 }],
  editorial: "reduce carries the sum along.",
  steps: [
    { name: "Adding with reduce", source: { from: "12:40", to: "14:05" } },
  ],
};
const common = {
  action: "lab",
  untrusted: false,
  ownership: { by: "registry" },
  permission: "coding.manage",
  courseOf: (input: CheckLabInput) => input.courseId,
} as const;

async function check(services: ToolServices, input: CheckLabInput) {
  await requireLesson(services, input.courseId, input.lessonId);
  return checkLabDraft(
    input,
    await services.transcript(input.courseId, input.lessonId),
    input.withoutTranscript,
  );
}

export const checkLab = defineTool({
  ...common,
  name: "check_lab",
  kind: "read",
  door: "check_draft",
  help: {
    does: "Check a drafted coding lab against the rules. Saves nothing and runs no code.",
    example,
  },
  input: checkLabInputSchema,
  output: veoAiGateResultSchema,
  run: async (services: ToolServices, _actor, input) =>
    await check(services, input),
});

export const saveLabDraft = defineTool({
  ...common,
  name: "save_lab_draft",
  kind: "change",
  door: "save_draft",
  help: {
    does: "Check a lab and save it as a draft on its lesson; with labId, as the next version of that lab. Its tests are run in the person's browser before it is published.",
    example,
  },
  input: saveLabDraftInputSchema,
  output: saveLabDraftOutputSchema,
  touches: (_input, output) => (output.labId ? [output.labId] : []),
  run: async (services: ToolServices, actor, input) =>
    await services.oneSaveAtATime(input.lessonId, async () => {
      const checked = await check(services, input);
      if (!checked.ok) return { saved: false, labId: null, check: checked };
      const {
        courseId,
        lessonId,
        title,
        difficulty,
        estimatedMinutes,
        topics,
      } = input;
      const about = { title, difficulty, estimatedMinutes, topics };
      const { statement, starterFiles, solutionFiles, entry, tests } = input;
      const content = {
        statement,
        starterFiles,
        solutionFiles,
        entry,
        tests,
        hints: input.hints,
        editorial: input.editorial,
      };
      let { labId } = input;
      const keep = (itemId: string, previous?: unknown) =>
        services.keepDraft(actor, {
          kind: "lab",
          courseId,
          lessonId,
          itemId,
          previous,
          withoutTranscript: input.withoutTranscript ?? false,
          sources: keptSources(
            input.steps.map(({ name, source }) => ({ item: name, source })),
          ),
        });
      const api = services.actAs(actor);
      if (labId) {
        const lab = (await api.get(
          `/coding-exercises/${labId}`,
        )) as CodingExercise;
        if (
          lab.kind !== input.kind ||
          !lab.assignments.some(
            (one) => one.courseId === courseId && one.lessonId === lessonId,
          )
        )
          throw new AppError(
            404,
            "LAB_NOT_FOUND",
            "This lesson has no lab of this kind with that id.",
          );
        // First, so that what the save replaces is never lost.
        const row = await keep(labId, lab.editable);
        try {
          await api.send({
            method: "PATCH",
            path: `/coding-exercises/${labId}`,
            // Learners see a published lab's title, time and topics at once.
            body: { ...content, ...(lab.status === "draft" ? about : {}) },
          });
        } catch (error) {
          await services.dropDraft(row);
          throw error;
        }
      } else {
        const { exercises } = (await api.get(
          `/courses/${courseId}/coding-exercises`,
        )) as CourseCodingExercisesResponse;
        const same = exercises.find(
          (one) =>
            one.status === "draft" &&
            one.title === title &&
            one.lectures.some((lecture) => lecture.lessonId === lessonId),
        );
        if (same)
          throw new AppError(
            409,
            "LAB_ALREADY_THERE",
            `This lesson already has a draft lab with this title. To change it, send its labId: ${same.id}.`,
          );
        const made = await services.codingAuthoring.createExercise(
          actor,
          courseId,
          {
            ...about,
            lessonId,
            kind: input.kind,
            createdWithAi: true,
            content: { ...content, settings: DEFAULT_CODING_SETTINGS },
          },
        );
        labId = made.id;
        await keep(labId);
      }
      return {
        saved: true,
        labId,
        check: checked,
        next: "Its tests were not run yet. The person opens the lab in ProCodrr, runs them and publishes it there.",
      };
    }),
});
