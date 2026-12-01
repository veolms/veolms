import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { csvCell } from "../commerce/orders/orders-csv.ts";

await test("a registrant's name that is a spreadsheet formula stays text", () => {
  assert.equal(
    csvCell('=HYPERLINK("https://x.example")'),
    `"'=HYPERLINK(""https://x.example"")"`,
  );
  assert.equal(csvCell("@SUM(1)"), "'@SUM(1)");
});

await test("the registrants file writes its cells with the shared, guarded cell", () => {
  const source = fs.readFileSync(
    fileURLToPath(new URL("./workshops.service.ts", import.meta.url)),
    "utf8",
  );
  assert.match(source, /const cell = csvCell;/u);
  assert.doesNotMatch(source, /const cell = \(value: string \| null/u);
});
