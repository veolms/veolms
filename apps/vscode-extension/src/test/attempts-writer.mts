// Run by attempts.test.ts as a separate process: one "window" writing to the shared store.
import { createAttempts } from "../attempts.ts";

const [root, key, tag, count] = process.argv.slice(2) as [
  string,
  string,
  string,
  string,
];
const at = createAttempts(root);
const report = {
  durationMs: 1,
  results: [{ id: "t", name: "t", hidden: false, passed: true, ms: 1 }],
};
for (let i = 0; i < Number(count); i++) {
  const id = `${tag}${i}`;
  await at.add(key, [{ path: "index.js", content: id }], report, "v1", {
    attemptId: id,
    suiteHash: "h",
    status: "waiting",
  });
  await at.setStatus(key, id, "checking");
}
