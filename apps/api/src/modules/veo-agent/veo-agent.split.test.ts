import assert from "node:assert/strict";
import test from "node:test";

import { hasList, partsOf, readParts, splitItems } from "./veo-agent.split.ts";

const itemsOf = (text: string) => splitItems(text, 5).items;

void test("one report with steps or details stays one, word for word", () => {
  for (const text of [
    "The certificate does not open.\nSteps:\n1. Open the course\n2. Press Certificate\n3. The page is blank",
    "1. Open the course\n2. Press play\n3. The screen goes black",
    "1. I logged in\n2. I clicked on My courses\n3. Nothing is there",
    "How to reproduce:\n- video page\n- any lesson",
    "- pay with UPI\n- then the page hangs",
    "The video page is broken:\n- no sound\n- no captions",
    "Task for Rahul:\n- check the header\n- check the footer",
  ]) {
    assert.deepEqual(itemsOf(text), [text]);
  }
});

void test("a list that is called one, or stands alone, is several", () => {
  assert.equal(
    itemsOf("Tasks for Rahul:\n1. Open a coupon\n2. Start the new batch")
      .length,
    2,
  );
  assert.equal(
    itemsOf("Hi Veo,\nI have two problems:\n- no sound\n- refund missing")
      .length,
    2,
  );
  assert.equal(itemsOf("Hello!\n- fix login\n- write the mail").length, 2);
  assert.equal(itemsOf("For Rahul:\n- fix login\n- write mail").length, 2);
  assert.equal(itemsOf("- lesson 1 has no sound\n- lesson 2 fails").length, 2);
});

void test("the lines under a bullet go with it; those after the list with all", () => {
  assert.deepEqual(
    splitItems(
      "Tasks:\n- fix login\n  only on phones\n  - Android too\n- write docs\n\nAll by Friday\n",
      5,
    ),
    {
      preamble: "Tasks:\nAll by Friday",
      items: ["fix login\n  only on phones\n  - Android too", "write docs"],
      truncated: false,
    },
  );
  assert.equal(splitItems("Tasks:\n- a\n- b\n\nThanks!", 5).preamble, "Tasks:");
});

void test("where another matter may begin", () => {
  const parts = (text: string, max = 5) => partsOf(text, max)?.items ?? null;
  assert.deepEqual(
    parts("Lesson 3 has no sound. Also my refund has not come."),
    ["Lesson 3 has no sound.", "Also my refund has not come."],
  );
  assert.deepEqual(
    parts("Hi Veo\n\nLesson 3 has no sound.\n\nMy refund is late.\n\nThanks!"),
    ["Hi Veo\nLesson 3 has no sound.", "My refund is late.\nThanks!"],
  );
  assert.deepEqual(
    parts("Video nahi chal raha. Aur ek problem hai, payment kat gaya"),
    ["Video nahi chal raha.", "Aur ek problem hai, payment kat gaya"],
  );
  assert.equal(
    parts("The page has trouble:\n- no sound\n- no login")?.length,
    2,
  );
  assert.equal(parts("It also happens on my phone"), null);
  assert.equal(parts("Steps:\n1. Open it\n2. Press play"), null);
  assert.deepEqual(
    parts("one is broken\n\ntwo is broken\n\nthree is broken", 2),
    ["one is broken", "two is broken\nthree is broken"],
  );
});

void test("only a part that is surely separate becomes one", () => {
  const parts = partsOf(
    "Lesson 3 has no sound.\n\nI tried two browsers.\n\nMy refund is late.",
    5,
  )!;
  const said = (separate: number) => ({
    type: "choice",
    probabilities: { separate },
  });
  assert.deepEqual(
    readParts(parts, { part_2: said(0.6), part_3: said(0.9) }).items,
    ["Lesson 3 has no sound.\nI tried two browsers.", "My refund is late."],
  );
  assert.equal(readParts(parts, {}).items.length, 1);
});

void test("a list is a list, whatever it holds", () => {
  assert.equal(hasList("1. Open it\n2. Press play"), true);
  assert.equal(hasList("- one thing"), false);
});

void test("steps that end in what was seen stay one, in Hindi too", () => {
  for (const text of [
    "Login issues:\n1. Open the app\n2. Click login\n3. Screen goes blank",
    "1. Upload an image\n2. Save changes\n3. The editor crashes",
    "1. App kholo\n2. Login par click karo\n3. White screen aa jati hai",
    "एक दिक्कत है:\n1. ऐप खोलें\n2. लॉगिन पर क्लिक करें\n3. स्क्रीन खाली दिखती है",
    "1. ऐप खोलें\n2. लॉगिन पर क्लिक करें\n3. स्क्रीन खाली दिखती है",
  ]) {
    assert.deepEqual(itemsOf(text), [text]);
    assert.equal(partsOf(text, 5), null);
  }
  // Work to do, and troubles of their own, are still several.
  for (const text of [
    "1. Add a dark mode\n2. Create a coupon\n3. Fix the crash in the editor",
    "Tasks for Rahul:\n1. Upload the video\n2. Save a backup\n3. Tell me what fails",
    "Issues:\n1. Login fails\n2. Play button does nothing",
  ]) {
    assert.ok(itemsOf(text).length > 1, text);
  }
});

void test("only plain thanks after a list are left out", () => {
  const preamble = (tail: string) =>
    splitItems(`Tasks:\n- fix login\n- write docs\n\n${tail}`, 5).preamble;
  assert.equal(preamble("Thanks a lot!"), "Tasks:");
  assert.equal(
    preamble("Thanks! Please assign both to Priya by Friday"),
    "Tasks:\nThanks! Please assign both to Priya by Friday",
  );
});

void test("short sentences that each tell of a trouble may be two matters", () => {
  assert.deepEqual(partsOf("Payment fails. Videos are blank.", 5)?.items, [
    "Payment fails.",
    "Videos are blank.",
  ]);
  assert.equal(partsOf("The video stops. I use Chrome.", 5), null);
});
