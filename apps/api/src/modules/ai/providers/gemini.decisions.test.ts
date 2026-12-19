import assert from "node:assert/strict";
import test from "node:test";

import { fromDecisionsResponse, toDecisionsBody } from "./gemini.decisions.ts";

void test("the request carries text, files and every question type", () => {
  const body = toDecisionsBody({
    model: "gemini-decision-2",
    input: [
      { kind: "text", text: "video is not playing" },
      {
        kind: "media",
        type: "image",
        mimeType: "image/png",
        data: new Uint8Array([1, 2, 3]),
      },
    ],
    questions: {
      urgent: { type: "noul", instructions: "Is it urgent?" },
      category: {
        type: "choice",
        instructions: "Which category?",
        options: { video: "Video problems", other: "" },
      },
      priority: {
        type: "score",
        instructions: "How urgent?",
        levels: ["low", "high"],
      },
    },
  });
  assert.deepEqual(body.input[0], {
    type: "text",
    text: "video is not playing",
  });
  assert.deepEqual(body.input[1], {
    type: "image",
    mime_type: "image/png",
    data: "AQID",
  });
  assert.deepEqual(body.questions["category"], {
    type: "choice",
    instructions: "Which category?",
    criteria: { video: "Video problems", other: "" },
  });
  assert.deepEqual(body.questions["priority"]?.["criteria"], ["low", "high"]);
});

void test("answers are read by type; unknown or broken ones are dropped", () => {
  const result = fromDecisionsResponse("gemini-decision-2", {
    answers: {
      urgent: { type: "noul", noul: 0.9, confidence: 0.9 },
      category: {
        type: "choice",
        choice: "video",
        probabilities: { video: 0.8, other: 0.2 },
        confidence: 0.8,
      },
      priority: { type: "score", score: 1.2, confidence: 0.7 },
      broken: { type: "choice", confidence: 2 },
      strange: { type: "poem" },
    },
    usage: { total_input_tokens: 100 },
  });
  assert.deepEqual(Object.keys(result.answers).sort(), [
    "category",
    "priority",
    "urgent",
  ]);
  assert.equal(result.usage.inputTokens, 100);
  assert.equal(result.usage.outputTokens, 0);
});
