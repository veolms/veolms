import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  SITE_PAGE_SCHEMA_VERSION,
  SITE_PAGE_TYPES,
  readStoredSitePage,
  sitePageDocumentSchema,
  sitePageDraftSchema,
  sitePageProblems,
  type SitePageDocument,
} from "@veolms/contracts";
import {
  newSection,
  orderSections,
  pageTemplate,
  renderSitePage,
  type SiteRenderContext,
} from "@veolms/site-render";

const context: SiteRenderContext = {
  mode: "live",
  academyName: "Asha Academy",
  year: 2026,
  courses: new Map(),
  latestCourses: [],
  pageSlugs: new Map(),
  urls: {
    course: (slug) => `https://academy.example/courses/${slug}`,
    page: (slug) => `./${slug}`,
    catalog: "https://academy.example/courses",
    legal: (slug) => `https://academy.example/${slug}`,
  },
};
const look = { themeId: "coach", colourMode: "light" } as const;

/** A page as version 1 stored it: list items had no ids. */
function asVersionOne(document: SitePageDocument): unknown {
  return {
    ...document,
    schemaVersion: 1,
    sections: document.sections.map((section) => ({
      ...section,
      settings: Object.fromEntries(
        Object.entries(section.settings).map(([key, value]) => [
          key,
          Array.isArray(value)
            ? value.map((item: unknown) => {
                if (typeof item !== "object" || item === null) return item;
                const { id: _id, ...rest } = item as Record<string, unknown>;
                return rest;
              })
            : value,
        ]),
      ),
    })),
  };
}

void describe("stored pages", () => {
  for (const type of SITE_PAGE_TYPES) {
    void test(`a ${type} page from version 1 opens and draws the same`, () => {
      const current = pageTemplate(type, "My page", "coach");
      const { document, unreadable } = readStoredSitePage(
        asVersionOne(current),
      );
      assert.deepEqual(unreadable, []);
      assert.equal(document.schemaVersion, SITE_PAGE_SCHEMA_VERSION);
      assert.ok(sitePageDocumentSchema.safeParse(document).success);
      assert.equal(
        renderSitePage({ document, look, context }).html,
        renderSitePage({ document: current, look, context }).html,
      );
    });
  }

  void test("reading the same old page twice gives the same item ids", () => {
    const old = asVersionOne(pageTemplate("home", "Home", "coach"));
    assert.deepEqual(
      readStoredSitePage(old).document,
      readStoredSitePage(old).document,
    );
  });

  void test("a broken or unknown section is set aside, the rest opens", () => {
    const page = pageTemplate("landing", "Offer", "coach");
    const { document, unreadable } = readStoredSitePage({
      ...page,
      sections: [
        ...page.sections,
        { id: "x1", type: "carousel-3d", layout: "spin", settings: {} },
        { id: "x2", type: "faq", layout: "accordion", settings: { tone: 7 } },
      ],
    });
    assert.equal(document.sections.length, page.sections.length);
    assert.deepEqual(
      unreadable.map((entry) => [entry.index, entry.type]),
      [
        [page.sections.length, "carousel-3d"],
        [page.sections.length + 1, "faq"],
      ],
    );
  });

  void test("something that is not a page at all opens as an empty page", () => {
    const { document } = readStoredSitePage("not a page");
    assert.deepEqual(document.sections, []);
  });
});

void describe("drafts and publishing", () => {
  const hero = newSection("hero", "coach", { heading: "" });
  const draft: SitePageDocument = {
    schemaVersion: SITE_PAGE_SCHEMA_VERSION,
    seo: { title: "", description: "" },
    sections: [hero],
  };

  void test("a draft may keep a headline empty; publishing may not", () => {
    assert.ok(sitePageDraftSchema.safeParse(draft).success);
    assert.ok(!sitePageDocumentSchema.safeParse(draft).success);
    const problems = sitePageProblems(draft);
    assert.equal(problems.length, 1);
    assert.equal(problems[0]?.sectionId, hero.id);
    assert.equal(problems[0]?.path, `sections/${hero.id}/settings/heading`);
    assert.equal(problems[0]?.message, "Headline is needed");
  });

  void test("a half-typed address is a draft, not a page to publish", () => {
    const typing = {
      ...draft,
      sections: [
        {
          ...hero,
          settings: {
            ...hero.settings,
            heading: "Hello",
            primary: { label: "Go", link: { kind: "url", href: "https://" } },
          },
        },
      ],
    };
    assert.ok(sitePageDraftSchema.safeParse(typing).success);
    assert.match(sitePageProblems(typing)[0]?.message ?? "", /https:\/\//u);
  });

  void test("no draft may hold an address that could run script", () => {
    for (const href of [
      "javascript:alert(1)",
      " JavaScript:x",
      "data:text/html,x",
    ]) {
      const unsafe = {
        ...draft,
        sections: [
          {
            ...hero,
            settings: {
              ...hero.settings,
              primary: { label: "Go", link: { kind: "url", href } },
            },
          },
        ],
      };
      assert.ok(!sitePageDraftSchema.safeParse(unsafe).success, href);
    }
  });

  void test("every new section's list items have their own ids", () => {
    const faq = newSection("faq", "coach");
    const ids = (faq.settings as { items: { id: string }[] }).items.map(
      (item) => item.id,
    );
    assert.ok(ids.length > 0);
    assert.equal(new Set(ids).size, ids.length);
  });
});

void describe("section order", () => {
  void test("headers come first and footers last, the rest as arranged", () => {
    const order = orderSections([
      { type: "hero" },
      { type: "footer" },
      { type: "faq" },
      { type: "header" },
    ]).map((section) => section.type);
    assert.deepEqual(order, ["header", "hero", "faq", "footer"]);
  });
});
