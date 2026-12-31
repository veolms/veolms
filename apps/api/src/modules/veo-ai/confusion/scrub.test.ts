import assert from "node:assert/strict";
import { test } from "node:test";
import { scrubLearnerText } from "./scrub.ts";

const names = ["Riya Sharma", "riya_s", "Al"];

await test("names, their parts and mentions", () => {
  assert.equal(
    scrubLearnerText("Thanks Riya Sharma and riya, see @riya_s", names),
    "Thanks [name] and [name], see [name]",
  );
});

await test("email, phone and link", () => {
  assert.equal(
    scrubLearnerText(
      "mail riya.s@example.com or +91 98765 43210, see https://x.dev/u/riya",
      names,
    ),
    "mail [email] or [phone], see [link]",
  );
});

await test("short names and ordinary words are left alone", () => {
  const text = "My program runs on port 3000 with algorithm v2";
  assert.equal(scrubLearnerText(text, names), text);
});

await test("a name in another script", () => {
  assert.equal(
    scrubLearnerText("धन्यवाद रिया जी", ["रिया"]),
    "धन्यवाद [name] जी",
  );
});

await test("regex characters in a name do not throw", () => {
  assert.doesNotThrow(() => scrubLearnerText("why (a+b)*c?", ["(a+b)*", "?"]));
});

await test("a name inside a longer word is left alone", () => {
  assert.equal(
    scrubLearnerText("Use the Sharman library", ["Riya Sharma"]),
    "Use the Sharman library",
  );
});

await test("phone numbers written with brackets or dots", () => {
  assert.equal(
    scrubLearnerText(
      "call (555) 123-4567 or 555.123.4567 or +1 (415) 555 2671",
      [],
    ),
    "call [phone] or [phone] or [phone]",
  );
});

await test("a version, a port and a short number are not a phone", () => {
  const text = "Node 20.11.1 on port 3000, 1.5 times, 192.168.1.1";
  assert.equal(scrubLearnerText(text, []), text);
});

await test("a link without http", () => {
  assert.equal(
    scrubLearnerText("see www.example.com/u/riya now", []),
    "see [link] now",
  );
});

await test("a two-letter name is removed as written, the same letters as a word are not", () => {
  assert.equal(
    scrubLearnerText("thanks Li, it is on. Om said so; li and om", [
      "Li Na",
      "Om Rao",
    ]),
    "thanks [name], it is on. [name] said so; li and om",
  );
});

await test("a link with a path but no http or www", () => {
  assert.equal(
    scrubLearnerText(
      "see github.com/adarsh-k/app and linkedin.com/in/rahul-verma-91 or Me.GitHub.IO/riya",
      [],
    ),
    "see [link] and [link] or [link]",
  );
});

await test("code with dots is not a link", () => {
  const text =
    "use fs.readFile, process.nextTick and module.exports in src/app.js";
  assert.equal(scrubLearnerText(text, []), text);
});

await test("names in scripts without spaces or capitals", () => {
  assert.equal(
    scrubLearnerText("谢谢王小明的解答, 李雷! 민수는 दिया ओम", [
      "王小明",
      "李雷",
      "민수",
      "ओम",
    ]),
    "谢谢[name]的解答, [name]! [name]는 दिया [name]",
  );
});

await test("links and emails are found wherever their run starts", () => {
  assert.equal(
    scrubLearnerText("..github.com/riya a..b.com/x riya+a@x.dev", []),
    "[link] [link] [email]",
  );
});

await test("a long comment without spaces is read at once", () => {
  const start = performance.now();
  for (const piece of ["x", "x.", "x@", "1-", "www"])
    scrubLearnerText(piece.repeat(20_000 / piece.length), ["Riya Sharma"]);
  assert.ok(performance.now() - start < 500);
});
