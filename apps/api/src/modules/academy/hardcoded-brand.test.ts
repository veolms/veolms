import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const root = fileURLToPath(new URL("../../../../../", import.meta.url));
const SOURCES = [
  "apps/web/src",
  "apps/web/public",
  "apps/api/src",
  "packages/contracts/src",
];
/** The original academy's own art and words, shown only to it. */
const ALLOWED = [
  "apps/web/src/legal/documents/",
  "apps/web/src/legal/LegalPageLayout.tsx", // its company name in the footer
  "apps/web/src/editor/editorLink.ts", // the published extension's name
  "apps/web/src/learning/courseMetadata.ts", // a demo course's title
  "apps/web/src/reviews/reviewsData.ts",
];
const COMMENT = /^\s*(\/\/|\/\*|\*|\{\/\*)/u;

function* files(directory: string): Generator<string> {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) yield* files(file);
    else if (/\.(tsx?|js|json|webmanifest|txt|html)$/u.test(entry.name))
      yield file;
  }
}

test("no academy's name is written into what people see", () => {
  const found: string[] = [];
  for (const source of SOURCES) {
    for (const file of files(path.join(root, source))) {
      const name = path.relative(root, file).replaceAll("\\", "/");
      if (/\.test\.|\.well-known/u.test(name)) continue;
      if (ALLOWED.some((allowed) => name.startsWith(allowed))) continue;
      fs.readFileSync(file, "utf8")
        .split("\n")
        .forEach((line, index) => {
          // Capitalised is the brand; lower case is hosts and identifiers.
          if (/ProCodrr|PROCODRR/u.test(line) && !COMMENT.test(line)) {
            found.push(`${name}:${index + 1}`);
          }
        });
    }
  }
  assert.deepEqual(found, []);
});
