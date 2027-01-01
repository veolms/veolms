import assert from "node:assert/strict";
import test from "node:test";

import type { AiDecisionAnswer } from "../ai/providers/provider.ts";
import {
  PROMPT_VERSION,
  buildQuestions,
  understand,
} from "./veo-agent.decisions.ts";

const choice = (
  picked: string,
  probabilities: Record<string, number>,
): AiDecisionAnswer => ({
  type: "choice",
  choice: picked,
  confidence: probabilities[picked] ?? 0,
  probabilities,
});

/** A support message, with how sure the model is that it is feedback. */
const read = (feedback: number) =>
  understand(
    {
      intent: choice("support", { support: 0.9, chat: 0.1 }),
      support_kind: choice(feedback > 0.5 ? "feedback" : "problem", {
        feedback,
        problem: 1 - feedback,
      }),
      problem_category: choice("bug", { bug: 0.8 }),
      feedback_category: choice("idea", { idea: 0.8 }),
    },
    { canMakeTasks: false },
  );

void test("sure it is feedback: filed as feedback, with a feedback type", () => {
  for (const sure of [0.6, 0.95]) {
    assert.equal(read(sure).ticketKind, "feedback");
    assert.equal(read(sure).ticketCategory, "idea");
  }
});

void test("not sure enough it is feedback: a report, with a problem type", () => {
  for (const unsure of [0.59, 0.55, 0.2]) {
    assert.equal(read(unsure).ticketKind, "problem");
    assert.equal(read(unsure).ticketCategory, "bug");
  }
});

void test("no answer about the kind is a report", () => {
  assert.equal(understand({}, { canMakeTasks: false }).ticketKind, "problem");
});

void test("a request to change something that exists is asked for as a problem", () => {
  const question = buildQuestions({ canMakeTasks: false })["support_kind"];
  assert.ok(question?.type === "choice");
  assert.match(question.options["problem"]!, /changed or fixed/);
  assert.match(question.options["feedback"]!, /entirely new/);
  assert.equal(PROMPT_VERSION, "veo-agent-decisions-2026-12-31.2");
});
