import assert from "node:assert/strict";
import { test } from "node:test";

import {
  regroupWhatsAppButtons,
  WHATSAPP_STARTER_TEMPLATES,
  whatsAppTemplateDraftSchema,
  whatsAppTemplateProblems,
  whatsAppVariables,
  type WhatsAppTemplateDraft,
} from "@veolms/contracts";
import {
  fromMetaTemplate,
  toMetaTemplate,
  toSendComponents,
  WHATSAPP_OPT_OUT_PAYLOAD,
} from "@veolms/services";

const draft = (values: Record<string, unknown>): WhatsAppTemplateDraft =>
  whatsAppTemplateDraftSchema.parse({
    name: "offer",
    language: "en",
    category: "marketing",
    body: "Hello there, friend.",
    ...values,
  });

const fields = (value: WhatsAppTemplateDraft) =>
  whatsAppTemplateProblems(value)
    .filter((problem) => problem.severity === "error")
    .map((problem) => problem.field);

const media = (type: "image" | "video") => ({
  type,
  mediaId: "m1",
  url: "https://cdn.example.com/a",
  contentType: type === "image" ? "image/png" : "video/mp4",
  fileName: "a",
});

await test("every starter template passes the rules", () => {
  assert.ok(WHATSAPP_STARTER_TEMPLATES.length >= 8);
  for (const starter of WHATSAPP_STARTER_TEMPLATES) {
    assert.deepEqual(whatsAppTemplateProblems(starter.draft), [], starter.id);
  }
});

await test("names, lengths and variables are checked", () => {
  assert.deepEqual(fields(draft({ name: "" })), ["name"]);
  assert.deepEqual(fields(draft({ name: "New Offer" })), ["name"]);
  assert.deepEqual(fields(draft({ body: "" })), ["body"]);
  assert.deepEqual(fields(draft({ body: "a".repeat(1025) })), ["body"]);
  assert.deepEqual(
    fields(draft({ body: "{{1}} is here", samples: { "body.1": "x" } })),
    ["body"],
  );
  assert.deepEqual(
    fields(draft({ body: "Here is {{2}} now", samples: { "body.2": "x" } })),
    ["body"],
  );
  assert.deepEqual(fields(draft({ body: "Here is {{1}} now" })), [
    "samples.body.1",
  ]);
  assert.deepEqual(
    fields(
      draft({
        parameterFormat: "named",
        body: "Here is {{First}} now",
        samples: { "body.First": "x" },
      }),
    ),
    ["body"],
  );
  assert.deepEqual(
    fields(
      draft({
        header: { type: "text", text: "{{1}} and {{2}}" },
        samples: { "header.1": "a", "header.2": "b" },
      }),
    ),
    ["header"],
  );
  assert.deepEqual(fields(draft({ footer: "{{1}}" })), ["footer"]);
});

await test("many variables for few words is only a warning", () => {
  const problems = whatsAppTemplateProblems(
    draft({
      body: "Hi {{1}} {{2}} bye",
      samples: { "body.1": "a", "body.2": "b" },
    }),
  );
  assert.deepEqual(
    problems.map((problem) => problem.severity),
    ["warning"],
  );
});

await test("button counts, grouping and addresses", () => {
  const quick = (text: string) => ({ type: "quick_reply" as const, text });
  const url = (text: string, value = "https://example.com") => ({
    type: "url" as const,
    text,
    url: value,
  });
  assert.deepEqual(fields(draft({ buttons: [url("a"), url("b"), url("c")] })), [
    "buttons",
  ]);
  const split = [quick("yes"), url("site"), quick("no")];
  assert.deepEqual(fields(draft({ buttons: split })), ["buttons.2"]);
  assert.deepEqual(
    fields(draft({ buttons: regroupWhatsAppButtons(split) })),
    [],
  );
  assert.deepEqual(
    fields(draft({ buttons: [url("a", "https://example.com/{{1}}/x")] })),
    ["buttons.0.url", "buttons.0.sample"],
  );
  assert.deepEqual(
    fields(
      draft({ buttons: [{ type: "phone", text: "Call", phoneNumber: "98" }] }),
    ),
    ["buttons.0.phoneNumber"],
  );
});

await test("offer, carousel, passcode and validity rules", () => {
  const offer = {
    kind: "limited_time_offer",
    offer: { text: "Ends soon", hasExpiration: true },
    buttons: [{ type: "url", text: "Buy", url: "https://example.com" }],
  };
  assert.deepEqual(fields(draft(offer)), []);
  assert.deepEqual(fields(draft({ ...offer, footer: "x" })), ["footer"]);
  assert.deepEqual(fields(draft({ ...offer, body: "a".repeat(601) })), [
    "body",
  ]);
  assert.deepEqual(
    fields(
      draft({
        ...offer,
        buttons: [
          { type: "copy_code", sample: "A".repeat(16) },
          offer.buttons[0],
        ],
      }),
    ),
    ["buttons.0.sample"],
  );

  const card = {
    header: media("image"),
    body: "A course",
    buttons: [{ type: "quick_reply", text: "Tell me" }],
  };
  assert.deepEqual(
    fields(draft({ kind: "carousel", cards: [card, card] })),
    [],
  );
  assert.deepEqual(fields(draft({ kind: "carousel", cards: [card] })), [
    "cards",
  ]);
  assert.deepEqual(
    fields(
      draft({
        kind: "carousel",
        cards: [card, { ...card, header: media("video"), body: "" }],
      }),
    ),
    ["cards.1.header", "cards.1.body"],
  );

  const passcode = {
    category: "authentication",
    kind: "one_time_passcode",
    body: "",
    authentication: {
      securityRecommendation: true,
      codeExpirationMinutes: 10,
      buttonText: "Copy code",
    },
    validitySeconds: 600,
  };
  assert.deepEqual(fields(draft(passcode)), []);
  assert.deepEqual(fields(draft({ ...passcode, validitySeconds: 901 })), [
    "validitySeconds",
  ]);
  assert.deepEqual(fields(draft({ validitySeconds: 60 })), ["validitySeconds"]);
  assert.deepEqual(fields(draft({ kind: "one_time_passcode" })), ["kind"]);
});

const full = draft({
  parameterFormat: "positional",
  header: { type: "text", text: "Hi {{1}}" },
  body: "Your course {{2}} is ready, {{1}}. Start today.",
  samples: { "header.1": "Asha", "body.1": "Asha", "body.2": "Git" },
  footer: "Reply STOP to stop offers",
  buttons: [
    { type: "copy_code", sample: "SAVE20" },
    {
      type: "url",
      text: "Open",
      url: "https://example.com/c/{{1}}",
      sample: "git",
    },
    { type: "phone", text: "Call us", phoneNumber: "+919876543210" },
    { type: "quick_reply", text: "Stop promotions", optOut: true },
  ],
});

await test("a draft becomes Meta's components and comes back the same", () => {
  const meta = toMetaTemplate(full);
  assert.equal(meta.category, "MARKETING");
  assert.deepEqual(meta.components, [
    {
      type: "HEADER",
      format: "TEXT",
      text: "Hi {{1}}",
      example: { header_text: ["Asha"] },
    },
    {
      type: "BODY",
      text: "Your course {{2}} is ready, {{1}}. Start today.",
      example: { body_text: [["Asha", "Git"]] },
    },
    { type: "FOOTER", text: "Reply STOP to stop offers" },
    {
      type: "BUTTONS",
      buttons: [
        { type: "COPY_CODE", example: "SAVE20" },
        {
          type: "URL",
          text: "Open",
          url: "https://example.com/c/{{1}}",
          example: ["https://example.com/c/git"],
        },
        {
          type: "PHONE_NUMBER",
          text: "Call us",
          phone_number: "+919876543210",
        },
        { type: "QUICK_REPLY", text: "Stop promotions" },
      ],
    },
  ]);
  assert.deepEqual(fromMetaTemplate(meta), full);
});

await test("quick replies stay on the side of the first button", () => {
  const order = (types: string[]) =>
    regroupWhatsAppButtons(types.map((type) => ({ type }))).map(
      ({ type }) => type,
    );
  assert.deepEqual(order(["url", "quick_reply", "phone"]), [
    "url",
    "phone",
    "quick_reply",
  ]);
  assert.deepEqual(order(["quick_reply", "url", "quick_reply"]), [
    "quick_reply",
    "quick_reply",
    "url",
  ]);
  assert.deepEqual(order(["url", "phone"]), ["url", "phone"]);
});

await test("a WhatsApp call button keeps how many days it works", () => {
  const withCall = (days?: number) =>
    draft({
      buttons: [
        {
          type: "whatsapp_call",
          text: "Call now",
          ...(days ? { activeDays: days } : {}),
        },
      ],
    });
  const three = toMetaTemplate(withCall(3));
  assert.deepEqual(three.components.at(-1)?.buttons, [
    { type: "VOICE_CALL", text: "Call now", ttl_minutes: 4320 },
  ]);
  assert.deepEqual(fromMetaTemplate(three)?.buttons, withCall(3).buttons);
  // Without a choice, Meta's own 7 days apply.
  assert.deepEqual(toMetaTemplate(withCall()).components.at(-1)?.buttons, [
    { type: "VOICE_CALL", text: "Call now" },
  ]);
  assert.throws(() => withCall(31));
});

await test("named variables, offers, carousels and passcodes round-trip", () => {
  for (const starter of WHATSAPP_STARTER_TEMPLATES) {
    assert.deepEqual(
      fromMetaTemplate(toMetaTemplate(starter.draft)),
      starter.draft,
      starter.id,
    );
  }
  const named = toMetaTemplate(WHATSAPP_STARTER_TEMPLATES[0]!.draft);
  assert.deepEqual(named.components[1]?.example, {
    body_text_named_params: [
      { param_name: "first_name", example: "Asha" },
      { param_name: "course_name", example: "Web Development" },
    ],
  });
  const carousel = draft({
    kind: "carousel",
    cards: [0, 1].map(() => ({
      header: media("image"),
      body: "A course",
      buttons: [{ type: "quick_reply", text: "Tell me" }],
    })),
  });
  const meta = toMetaTemplate(carousel, { cards: ["h1", "h2"] });
  const cards = meta.components[1]?.cards as {
    components: { example?: unknown }[];
  }[];
  assert.deepEqual(cards[1]?.components[0]?.example, { header_handle: ["h2"] });
  assert.equal(fromMetaTemplate(meta)?.kind, "carousel");

  const passcode = toMetaTemplate(
    draft({
      category: "authentication",
      kind: "one_time_passcode",
      body: "",
      authentication: {
        securityRecommendation: true,
        codeExpirationMinutes: 5,
        buttonText: "Copy code",
      },
    }),
  );
  assert.deepEqual(passcode.components, [
    { type: "BODY", add_security_recommendation: true },
    { type: "FOOTER", code_expiration_minutes: 5 },
    {
      type: "BUTTONS",
      buttons: [{ type: "OTP", otp_type: "COPY_CODE", text: "Copy code" }],
    },
  ]);
});

await test("a template with parts we don't have is view only", () => {
  assert.equal(
    fromMetaTemplate({
      name: "shop",
      language: "en",
      category: "MARKETING",
      components: [
        { type: "BODY", text: "Shop" },
        { type: "BUTTONS", buttons: [{ type: "CATALOG", text: "View" }] },
      ],
    }),
    null,
  );
});

await test("a send carries the person's values", () => {
  assert.deepEqual(
    toSendComponents(full, {
      variables: {
        "header.1": "Ravi",
        "body.1": "Ravi",
        "body.2": "Git",
        "button.1": "git basics/1",
      },
    }),
    [
      { type: "header", parameters: [{ type: "text", text: "Ravi" }] },
      {
        type: "body",
        parameters: [
          { type: "text", text: "Ravi" },
          { type: "text", text: "Git" },
        ],
      },
      {
        type: "button",
        index: "0",
        sub_type: "copy_code",
        parameters: [{ type: "coupon_code", coupon_code: "SAVE20" }],
      },
      {
        type: "button",
        index: "1",
        sub_type: "url",
        parameters: [{ type: "text", text: "git%20basics%2F1" }],
      },
      {
        type: "button",
        index: "3",
        sub_type: "quick_reply",
        parameters: [{ type: "payload", payload: WHATSAPP_OPT_OUT_PAYLOAD }],
      },
    ],
  );
  const offer = WHATSAPP_STARTER_TEMPLATES.find(
    (starter) => starter.id === "limited_time_offer",
  )!.draft;
  const sent = toSendComponents(offer, {
    variables: { "body.first_name": "Ravi", "body.course_name": "Git" },
    offerExpiresAt: new Date(1_800_000_000_000),
  });
  assert.deepEqual(sent[0]?.parameters[0], {
    type: "text",
    text: "Ravi",
    parameter_name: "first_name",
  });
  assert.deepEqual(sent[1], {
    type: "limited_time_offer",
    parameters: [
      {
        type: "limited_time_offer",
        limited_time_offer: { expiration_time_ms: 1_800_000_000_000 },
      },
    ],
  });
  assert.equal(whatsAppVariables(offer).length, 2);
});
