import assert from "node:assert/strict";
import { test } from "node:test";

import { createAnswerDocs } from "../answer-docs.ts";
import { createHelp } from "../lab-answer.ts";

test("an answer fetched for A never opens after a switch that lands while the compare is preparing", async () => {
  const opened: string[] = [];
  const docs = createAnswerDocs({
    scheme: "procodrr-answer",
    openDiff: async (l) => void opened.push(l.path),
    pickFile: async () => undefined,
  });
  // As the strip does: the generation is taken when the click starts.
  const since = docs.mark();
  const help = createHelp({
    fetchAnswer: async () => ({
      kind: "answer",
      files: [{ path: "index.js", content: "A's answer" }] as never,
      state: {} as never,
      account: "A",
    }),
    writeState: async () => {},
    compare: async (files, account) => {
      // The lab files are read here (disk and the lab-sync round trip); the switch lands meanwhile.
      await new Promise((r) => setTimeout(r, 10));
      return docs.compare(
        { labKey: "s|1", folder: "/f", entry: "index.js", files: ["index.js"] },
        files,
        account,
        since,
      );
    },
    show: () => {},
    online: () => true,
    isCurrent: () => true,
  });
  const click = help.click();
  setTimeout(() => docs.clear(), 2); // sign-out or a sign-in link calls dropAnswers()
  await click;
  assert.equal(opened.length, 0, `opened after the switch: ${opened.join()}`);
});
