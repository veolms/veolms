// Run: node --test apps/web/src/marketing/whatsapp/messages/messageFields.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";

import { whatsAppTemplateDraftSchema } from "@veolms/contracts";

import {
  campaignVariablesOf,
  messageProblems,
  messageValuesFrom,
  previewValues,
  withCourseName,
  withDefaults,
} from "./messageFields.ts";

const draft = whatsAppTemplateDraftSchema.parse({
  name: "open",
  language: "en",
  category: "marketing",
  parameterFormat: "named",
  body: "Hi {{first_name}}, {{course_name}} by {{academy_name}} is open.",
  samples: {
    "body.first_name": "Asha",
    "body.course_name": "The Complete JavaScript Course",
  },
});

await test("the preview shows a name where a name was chosen", () => {
  const shown = previewValues(
    draft,
    messageValuesFrom({
      values: {
        "body.first_name": { source: "first_name", fallback: "there" },
        "body.course_name": { source: "first_name", fallback: "there" },
      },
    }),
    "Our Academy",
  );
  assert.deepEqual(shown, {
    "body.first_name": "Asha",
    "body.course_name": "Rahul",
  });
});

await test("an empty box of own words stays a variable", () => {
  const typed = messageValuesFrom({ values: {} });
  typed.values["body.course_name"] = { source: "text", value: "" };
  typed.values["body.academy_name"] = { source: "academy_name" };
  assert.deepEqual(previewValues(draft, typed, "Our Academy"), {
    "body.academy_name": "Our Academy",
  });
});

await test("named variables start off; a chosen value stays", () => {
  const started = withDefaults(draft, messageValuesFrom({ values: {} })).values;
  assert.deepEqual(started, {
    "body.first_name": { source: "first_name", fallback: "there" },
    "body.course_name": { source: "text", value: "" },
    "body.academy_name": { source: "academy_name" },
  });
  const chosen = {
    "body.first_name": { source: "text", value: "friend" },
  } as const;
  assert.deepEqual(
    withDefaults(draft, messageValuesFrom({ values: chosen })).values[
      "body.first_name"
    ],
    chosen["body.first_name"],
  );
});

await test("a saved name in a course's place becomes an empty box", () => {
  const typed = withDefaults(
    draft,
    messageValuesFrom({
      values: {
        "body.course_name": { source: "first_name", fallback: "there" },
      },
    }),
  );
  assert.deepEqual(typed.values["body.course_name"], {
    source: "text",
    value: "",
  });
  // Unfinished, so the step is too, and it is left out when saved.
  assert.deepEqual(messageProblems(draft, typed), ["Fill in Course name."]);
  assert.ok(!("body.course_name" in campaignVariablesOf(typed).values));
});

await test("a picked course names only the boxes still empty", () => {
  const { values } = withDefaults(draft, messageValuesFrom({ values: {} }));
  const filled = withCourseName(draft, values, "Git in a week");
  assert.deepEqual(filled["body.course_name"], {
    source: "text",
    value: "Git in a week",
  });
  assert.deepEqual(withCourseName(draft, filled, "React"), filled);
});

await test("picking another course renames only what the first one named", () => {
  const { values } = withDefaults(draft, messageValuesFrom({ values: {} }));
  const first = withCourseName(draft, values, "Git in a week");
  const second = withCourseName(draft, first, "React", "Git in a week");
  assert.deepEqual(second["body.course_name"], {
    source: "text",
    value: "React",
  });
  assert.deepEqual(
    withCourseName(draft, second, "Node.js", "Git in a week"),
    second,
  );
});
