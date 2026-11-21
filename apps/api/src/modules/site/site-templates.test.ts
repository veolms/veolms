import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  SITE_PAGE_SCHEMA_VERSION,
  SITE_SECTION_TYPES,
  SITE_THEME_IDS,
  sitePageDocumentSchema,
  sitePageDraftSchema,
  sitePageProblems,
  type SiteLook,
  type SitePageDocument,
} from "@veolms/contracts";
import {
  SITE_PRESETS,
  SITE_TEMPLATES,
  presetSection,
  renderSitePage,
  siteTemplate,
  templatePage,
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

function issues(result: ReturnType<typeof sitePageDocumentSchema.safeParse>) {
  return result.success
    ? ""
    : result.error.issues
        .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
        .join("; ");
}

void describe("page templates", () => {
  void test("there are at least 12, each with its own id", () => {
    assert.ok(SITE_TEMPLATES.length >= 12);
    const ids = new Set(SITE_TEMPLATES.map((entry) => entry.id));
    assert.equal(ids.size, SITE_TEMPLATES.length);
  });

  void test("every template can be published once its sample portraits are replaced, in every theme", () => {
    for (const template of SITE_TEMPLATES) {
      for (const themeId of SITE_THEME_IDS) {
        const document = templatePage(template, template.name, themeId);
        assert.ok(
          sitePageDraftSchema.safeParse(document).success,
          `${template.id}/${themeId}: ${issues(sitePageDraftSchema.safeParse(document))}`,
        );
        // The only thing publishing asks for: real photos of sample people.
        const parsed = sitePageDocumentSchema.safeParse(document);
        const others = parsed.success
          ? []
          : parsed.error.issues.filter(
              (issue) => issue.path.at(-1) !== "sample",
            );
        assert.deepEqual(others, [], `${template.id}/${themeId}`);
        for (const colourMode of ["light", "dark"] as const) {
          const look: SiteLook = { themeId, colourMode };
          const { html } = renderSitePage({ document, look, context });
          assert.ok(html.length > 1000, `${template.id}/${themeId}`);
          assert.ok(!html.includes("undefined"), `${template.id}/${themeId}`);
        }
      }
    }
  });

  void test("a template gives fresh section and item ids every time", () => {
    const template = SITE_TEMPLATES[0]!;
    const one = templatePage(template, "A", "coach");
    const two = templatePage(template, "B", "coach");
    assert.notEqual(one.sections[0]!.id, two.sections[0]!.id);
    assert.equal(one.schemaVersion, SITE_PAGE_SCHEMA_VERSION);
  });
});

void describe("section presets", () => {
  void test("at least 60, two or more for every section type", () => {
    assert.ok(SITE_PRESETS.length >= 60, String(SITE_PRESETS.length));
    for (const type of SITE_SECTION_TYPES) {
      const count = SITE_PRESETS.filter((entry) => entry.type === type).length;
      assert.ok(count >= 2, `${type} has ${count}`);
    }
    const ids = new Set(SITE_PRESETS.map((entry) => entry.id));
    assert.equal(ids.size, SITE_PRESETS.length);
  });

  void test("every preset can be published and renders", () => {
    for (const entry of SITE_PRESETS) {
      const section = presetSection(entry, "coach");
      assert.equal(section.layout, entry.layout);
      const document: SitePageDocument = {
        schemaVersion: SITE_PAGE_SCHEMA_VERSION,
        seo: { title: "", description: "" },
        sections: [section],
      };
      const parsed = sitePageDocumentSchema.safeParse(document);
      assert.ok(parsed.success, `${entry.id}: ${issues(parsed)}`);
      renderSitePage({
        document,
        look: { themeId: "coach", colourMode: "light" },
        context,
      });
    }
  });
});

void describe("sample pictures and words in templates", () => {
  const template = SITE_TEMPLATES.find((entry) => entry.id === "sales-long")!;
  const document = templatePage(template, "Sales", "coach");
  const look: SiteLook = { themeId: "coach", colourMode: "light" };

  void test("an empty picture with a sample draws it, in the theme's colours", () => {
    const { html } = renderSitePage({ document, look, context });
    assert.ok(html.includes('class="vp-hero-img vp-sample"'));
    assert.ok(html.includes("var(--s-accent)"));
  });

  void test("sample quotes show in a template preview, never on a live page", () => {
    const live = renderSitePage({ document, look, context }).html;
    assert.ok(!live.includes("They were stuck too."));
    const preview = renderSitePage({
      document,
      look,
      context: { ...context, mode: "template" },
    }).html;
    assert.ok(preview.includes("They were stuck too."));
    assert.ok(preview.includes("vp-quote-avatar"));
  });
});

void describe("sample photos", () => {
  const document = templatePage(siteTemplate("home-teacher")!, "Home", "coach");
  const look: SiteLook = { themeId: "coach", colourMode: "light" };

  void test("where samples are served, a sample portrait is a photo", () => {
    const { html } = renderSitePage({
      document,
      look,
      context: { ...context, sampleUrl: (file) => `../samples/${file}` },
    });
    assert.ok(html.includes('src="../samples/teacher-woman.webp"'));
  });

  void test("a page with a stranger's sample portrait can't be published", () => {
    const problems = sitePageProblems(document);
    assert.ok(
      problems.some((problem) =>
        problem.message.includes("replace the sample photo"),
      ),
      JSON.stringify(problems),
    );
    const replaced = JSON.parse(
      JSON.stringify(document).replaceAll(
        '"src":"","alt":"Priya, the teacher","sample":"teacher-woman"',
        '"src":"https://cdn.example/me.webp","alt":"Me"',
      ),
    );
    assert.ok(
      !sitePageProblems(replaced).some((problem) =>
        problem.message.includes("sample photo"),
      ),
    );
  });
});
