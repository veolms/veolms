import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

import { LEGAL_PAGE_SLUGS, legalPageContentSchema } from "@veolms/contracts";
import {
  escapeMarkdown,
  type LegalPageDefault,
} from "@veolms/contracts/legal-page-defaults/fill";

const root = fileURLToPath(new URL("../../../../../", import.meta.url));
const SOURCES = [
  "apps/web/src",
  "apps/web/public",
  "apps/api/src",
  "packages/contracts/src",
];
/** Not an academy's branding. */
const ALLOWED = [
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

test("the default legal texts fit any academy, and say who it is", async () => {
  const folder = path.join(root, "packages/contracts/src/legal-page-defaults");
  const long = "Long name ".repeat(26).slice(0, 255);
  const pages = LEGAL_PAGE_SLUGS.map(async (slug) => {
    const [text] = Object.values(
      await import(path.join(folder, `${slug}.ts`)),
    ) as [LegalPageDefault];
    for (const name of ["Sunrise", long, "A*B [x](y) <b>", " "]) {
      for (const supportEmail of ["help_me@sunrise.test", null]) {
        const page = text({ name, supportEmail });
        legalPageContentSchema.parse(page);
        const words = Object.values(page).join("\n");
        assert.match(words, /\S/u);
        assert.doesNotMatch(
          words,
          /ProCodrr|LLP|Bengaluru|India|Anurag|Discord|Android|Google Play|Razorpay|Grievance|undefined|null|\d+ (?:hours|days)/u,
        );
        assert.equal(words.includes("mailto:"), supportEmail !== null);
        assert.equal(words.includes("](/support)"), supportEmail === null);
        if (name.startsWith("A*B")) {
          assert.ok(page.markdown.includes("A\\*B \\[x\\]\\(y\\) \\<b\\>"));
          assert.ok(!page.markdown.includes(name));
        }
      }
    }
    assert.ok(
      text({ name: "Sunrise", supportEmail: null }).title.includes("Sunrise"),
    );
  });
  await Promise.all(pages);
});

test("a name that reads like an address is not made a link", () => {
  for (const name of ["www.a.com", "https://a.com", "me@a.com"]) {
    const escaped = escapeMarkdown(name).replaceAll("\\", "");
    assert.notEqual(escaped, name);
    assert.equal(escaped.replaceAll("\u2060", ""), name);
  }
});
