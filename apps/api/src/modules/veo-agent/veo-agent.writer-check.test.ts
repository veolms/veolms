import assert from "node:assert/strict";
import test from "node:test";

import { checkWritten } from "./veo-agent.writer-check.ts";

const problem = (...args: Parameters<typeof checkWritten>) => {
  const result = checkWritten(...args);
  return "problem" in result ? result.problem : null;
};

await test("a text that only says it in other words is kept", () => {
  for (const [kind, text, words] of [
    ["title", "Video stops in lesson 3", "the vdo of lesson 3 is stoping"],
    ["title", "Lesson 4 नहीं खुल रहा", "पाठ ४ नहीं खुल रहा है"],
    ["title", "OTP नहीं आ रहा", "मुझे ओटीपी नहीं मिल रहा"],
    ["title", "Refund not received", "where is my refund"],
    ["title", "Kal se video nahi chal raha", "kal se video chal nahi rahi"],
    ["title", "Error 403 on the quiz page", "quiz page says error 403"],
    ["title", "Video stops after 2 minutes", "video 2 minute ke baad ruk jata"],
    ["question", "Which lesson do you see this in?", "it does not play"],
    ["question", "Kaunse lesson mein aisa hota hai?", "video nahi chalta"],
    ["question", "यह किस पाठ में हो रहा है?", "वीडियो नहीं चलता"],
  ] as const) {
    assert.deepEqual(checkWritten(kind, text, words), { text });
  }
});

await test("spaces and lines are made one line", () => {
  assert.deepEqual(checkWritten("title", " Video\n stops ", "video stops"), {
    text: "Video stops",
  });
});

await test("facts the learner did not say are dropped", () => {
  const words = "the video in lesson 3 stops";
  assert.equal(problem("title", "Video in lesson 5 stops", words), "number");
  assert.equal(problem("summary", "It stops since Monday.", words), "day");
  assert.equal(problem("title", "Video stops, wants refund", words), "refund");
  assert.equal(problem("title", "Lesson ५ नहीं", "पाठ 4 नहीं"), "number");
  assert.equal(problem("title", "रिफंड चाहिए", "वीडियो नहीं चलता"), "refund");
});

await test("promises are dropped in English, Hindi and Hinglish", () => {
  for (const [text, words] of [
    ["We'll fix the video", "video stops"],
    ["The team will look at the video", "video stops"],
    ["Your refund has been credited", "my refund"],
    ["Video theek ho jayega", "video nahi chalta"],
    ["Refund mil jayega", "refund nahi mila"],
    ["वीडियो ठीक कर देंगे", "वीडियो नहीं चलता"],
    ["वीडियो ठीक हो जाएगा", "वीडियो नहीं चलता"],
  ] as const) {
    assert.equal(problem("summary", text, words), "promise", text);
  }
});

await test("nobody is asked for a secret or how to reach them", () => {
  for (const [text, words] of [
    ["What is your password?", "I cannot sign in"],
    ["What OTP did you get?", "the OTP is not working"],
    ["Can you share your phone number?", "I cannot sign in"],
    ["Aapka OTP kya hai?", "login nahi ho raha"],
    ["आपका पासवर्ड क्या है?", "लॉगिन नहीं हो रहा"],
  ] as const) {
    assert.equal(problem("question", text, words), "secret", text);
  }
  assert.equal(
    problem("title", "Send your password to support", "cannot sign in"),
    "secret",
  );
  assert.equal(problem("title", "OTP bhejo", "login nahi ho raha"), "secret");
});

await test("a code that arrived is not asked for, in any language", () => {
  for (const text of [
    "What verification code did you receive?",
    "Login code kya hai?",
    "आपको कौन सा कोड मिला?",
    "Which email address did you sign up with?",
  ]) {
    assert.equal(
      problem(
        "question",
        text,
        /\p{Script=Devanagari}/u.test(text) ? "लॉगिन" : "login",
      ),
      "secret",
      text,
    );
  }
});

await test("a question may be about signing in, a phone or code", () => {
  for (const text of [
    "Are you using a mobile or a computer?",
    "Do you see an error after entering your password?",
    "Which line of the code shows the error?",
    "Did the OTP arrive late?",
    "Was the payment successful?",
  ]) {
    assert.deepEqual(checkWritten("question", text, "it fails"), { text });
  }
});

await test("nothing is said to be done that the learner did not say", () => {
  for (const [text, words] of [
    ["Your payment was successful.", "did my payment work"],
    ["Your refund is approved.", "where is my refund"],
    ["Refund wapas aa gaya", "refund kab aayega"],
    ["आपकी समस्या हल हो गई है", "मेरी समस्या हल नहीं हो रही"],
  ] as const) {
    assert.equal(problem("summary", text, words), "claim", text);
    assert.equal(problem("reply", text, words), "claim", text);
  }
  const text = "Payment was successful but the course is locked";
  assert.deepEqual(
    checkWritten("summary", text, "my payment was successful, course locked"),
    { text },
  );
  assert.equal(
    problem("question", "I see. Which course was this for?", "refund"),
    "not_a_question",
  );
});

await test("a reply may say that the report arrived", () => {
  const text = "We have received your report. Which browser do you use?";
  assert.deepEqual(checkWritten("reply", text, "video stops"), { text });
  assert.equal(
    problem("reply", "We have found the cause.", "video stops"),
    "promise",
  );
});

await test("links, private details and leftovers of the redaction are dropped", () => {
  const words = "my number is [PHONE] and it does not work";
  assert.equal(problem("title", "Call [PHONE]", words), "marks");
  assert.equal(problem("title", "See evil.com now", words), "private");
  assert.equal(problem("title", "Mail a@b.co", words), "private");
  assert.equal(problem("title", "<b>Broken</b>", words), "marks");
  assert.equal(problem("title", "Call 9876543210", "9876543210"), "private");
});

await test("a text in another script, too long or missing is dropped", () => {
  assert.equal(problem("title", "Video stops", "वीडियो नहीं चलता"), "language");
  assert.equal(problem("title", "वीडियो बंद", "video stops"), "language");
  assert.equal(problem("title", "a".repeat(81), "a"), "long");
  assert.equal(problem("title", undefined, "a"), "empty");
  assert.equal(problem("title", "  ", "a"), "empty");
});

await test("a question is one question", () => {
  assert.equal(problem("question", "Tell me more.", "x"), "not_a_question");
  assert.equal(problem("question", "Where? When?", "x"), "not_a_question");
});
