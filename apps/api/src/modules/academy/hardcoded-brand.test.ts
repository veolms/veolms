import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

import {
  LEGAL_PAGE_SLUGS,
  legalPageContentSchema,
  type LegalPageSlug,
} from "@veolms/contracts";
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
  // What a site from before keeps showing where nothing is set.
  "apps/web/src/legacy-brand/",
  "packages/contracts/src/legacy-brand.ts",
  // Whose old signature it may still print.
  "apps/api/src/modules/certificates/certificate-designs.service.ts",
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
          if (
            /ProCodrr|PROCODRR|Anurag Singh/u.test(line) &&
            !COMMENT.test(line)
          ) {
            found.push(`${name}:${index + 1}`);
          }
        });
    }
  }
  assert.deepEqual(found, []);
});

test("only the lazy way leads to the legacy branding", () => {
  // Anything else would put it in the bundle of the academies without it.
  const allowed =
    /import type|from "#built-legacy-brand"|await import\("\.\.\/legacy-brand"\)|from "[./]+\/legacy-brand\/legal"/u;
  const source = path.join(root, "apps/web/src");
  const found: string[] = [];
  for (const file of files(source)) {
    if (file.includes("/legacy-brand/")) continue;
    for (const line of fs.readFileSync(file, "utf8").split("\n")) {
      if (/["/]legacy-brand["/]/u.test(line) && !allowed.test(line)) {
        found.push(`${path.relative(source, file)}: ${line.trim()}`);
      }
    }
  }
  assert.deepEqual(found, []);
});

test("the legacy legal texts can be saved as they are", async () => {
  const folder = path.join(root, "apps/web/src/legacy-brand/legal");
  for (const slug of LEGAL_PAGE_SLUGS) {
    const { default: page } = await import(path.join(folder, `${slug}.ts`));
    legalPageContentSchema.parse(page);
    assert.match(page.title, /ProCodrr/u, slug);
  }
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
          /procodrr|\bLLP\b|Bengaluru|Karnataka|India|Anurag|Discord|Android|Google Play|Grievance|Consumer Protection Act|learning to program|JavaScript|undefined|null|\[object/u,
        );
        // The About page names no way to write.
        const writes = slug !== "about";
        assert.equal(words.includes("mailto:"), writes && !!supportEmail);
        assert.equal(words.includes("](/support)"), writes && !supportEmail);
        if (name.startsWith("A*B")) {
          assert.ok(page.markdown.includes("A\\*B \\[x\\]\\(y\\) \\<b\\>"));
          // A section heading is plain text, so only there it is as it is.
          assert.ok(!page.markdown.replace(/^## .*$/gmu, "").includes(name));
        }
      }
    }
    assert.ok(
      text({ name: "Sunrise", supportEmail: null }).title.includes("Sunrise"),
    );
  });
  await Promise.all(pages);
});

/** Links from other pages, emails and search results lead to these. */
const SECTION_ANCHORS: Record<LegalPageSlug, string> = {
  terms:
    "who-we-are-and-what-these-terms-cover who-may-use-the-services your-account courses-purchases-and-access the-android-app acceptable-use discussions-and-content-you-post content-and-intellectual-property third-party-services availability-and-changes-to-the-services disclaimers-and-limitation-of-liability suspension-termination-and-deleting-your-account governing-law-and-disputes changes-to-these-terms contact-and-grievance-officer",
  privacy:
    "scope collect google use share location retention delete rights security children third-party changes contact",
  policies:
    "refund-policy refund-and-cancellation-policy cancellation-policy delivery-policy account-deletion contact-us",
  "community-guidelines":
    "be-respectful stay-on-topic no-self-promotion-or-advertising keep-content-appropriate-and-legal respect-privacy reporting-a-problem moderation enjoy-and-learn",
  about: "what-we-offer why-we-use-google-sign-in",
  contact: "email postal-address grievance-officer",
  "delete-account":
    "how-to-request-deletion what-happens-next what-is-deleted public-comments what-is-kept-and-for-how-long questions",
};

test("the default legal texts keep the sections that links lead to", async () => {
  const folder = path.join(root, "packages/contracts/src/legal-page-defaults");
  for (const slug of LEGAL_PAGE_SLUGS) {
    const [text] = Object.values(
      await import(path.join(folder, `${slug}.ts`)),
    ) as [LegalPageDefault];
    const { markdown } = text({ name: "Sunrise {#x}", supportEmail: null });
    const anchors = [...markdown.matchAll(/^## .+ \{(#[^}]+)\}$/gmu)];
    assert.equal(
      anchors.map(([, ids]) => ids!.replaceAll("#", "")).join(" "),
      SECTION_ANCHORS[slug],
      slug,
    );
  }
});

test("a name that reads like an address is not made a link", () => {
  for (const name of ["www.a.com", "https://a.com", "me@a.com"]) {
    const escaped = escapeMarkdown(name).replaceAll("\\", "");
    assert.notEqual(escaped, name);
    assert.equal(escaped.replaceAll("\u2060", ""), name);
  }
});
