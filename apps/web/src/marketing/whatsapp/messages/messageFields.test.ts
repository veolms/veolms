// Run: node --test apps/web/src/marketing/whatsapp/messages/messageFields.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";

import { whatsAppTemplateDraftSchema } from "@veolms/contracts";

import { messageValuesFrom, previewValues } from "./messageFields.ts";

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
