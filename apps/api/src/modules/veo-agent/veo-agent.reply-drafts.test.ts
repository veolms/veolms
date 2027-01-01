import assert from "node:assert/strict";
import test from "node:test";

import { withoutNames } from "./veo-agent.reply-drafts.ts";

await test("names of the people in it are taken out of a text", () => {
  assert.equal(
    withoutNames("Hi Asha, Rahul fixed it. Ashas list stays.", [
      "Asha Rao",
      "Rahul",
    ]),
    "Hi someone, someone fixed it. Ashas list stays.",
  );
  assert.equal(withoutNames("नमस्ते आशा जी", ["आशा"]), "नमस्ते someone जी");
  assert.equal(withoutNames("Al is here (x)", ["Al (x"]), "Al is here (x)");
  assert.equal(withoutNames("Nothing", []), "Nothing");
});
