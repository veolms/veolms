import assert from "node:assert/strict";
import { test } from "node:test";
import * as contracts from "@veolms/contracts";
import { z } from "zod";
import { sampleDefinition } from "./challenge.sample.ts";

/** What the server sends to a learner's page, which may be older than it. */
const TO_LEARNERS = [
  "challengeOverviewResponseSchema",
  "challengeMeResponseSchema",
  "challengePatternsResponseSchema",
  "challengeBasicsResponseSchema",
  "challengeQuickCheckResponseSchema",
  "assignmentChallengeResponseSchema",
  "courseChallengeResponseSchema",
  "myChallengesResponseSchema",
  "patternPickResponseSchema",
  "challengeEnrolmentSchema",
  "challengeMockStartSchema",
  "challengePrerequisiteDetailsSchema",
  "challengePhaseLockedDetailsSchema",
  "challengeItemLockedDetailsSchema",
  "challengeMockStartDetailsSchema",
  "challengePickRequiredDetailsSchema",
] as const;

/** Whether an object anywhere inside refuses a field it does not know. */
const refusesNewFields = (schema: z.ZodType) =>
  JSON.stringify(
    z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }),
  ).includes('"additionalProperties":false');

void test("every answer to a learner takes a new field, at any depth", () => {
  for (const name of TO_LEARNERS)
    assert.equal(refusesNewFields(contracts[name]), false, name);
});

void test("a file or a request with an unknown field is refused", () => {
  const file = sampleDefinition();
  const [first, ...others] = file.items;
  const { challengeDefinitionSchema: definition } = contracts;
  assert.ok(definition.safeParse(file).success);
  for (const wrong of [
    { ...file, paused: true },
    { ...file, settings: { ...file.settings, paused: true } },
    { ...file, items: [{ ...first, quiz: true }, ...others] },
  ])
    assert.equal(definition.safeParse(wrong).success, false);

  const pick = { patternKey: "tally", reason: "I can see a running count." };
  assert.ok(contracts.patternPickRequestSchema.safeParse(pick).success);
  assert.equal(
    contracts.patternPickRequestSchema.safeParse({ ...pick, right: true })
      .success,
    false,
  );
});
