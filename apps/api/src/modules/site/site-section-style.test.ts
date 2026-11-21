import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  SITE_PAGE_SCHEMA_VERSION,
  siteLookSchema,
  sitePageDocumentSchema,
  sitePageDraftSchema,
  type SitePageDocument,
  type SiteSection,
} from "@veolms/contracts";
import {
  newSection,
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

function page(sections: SiteSection[]): SitePageDocument {
  return {
    schemaVersion: SITE_PAGE_SCHEMA_VERSION,
    seo: { title: "", description: "" },
    sections,
  };
}

function styled(extra: Partial<SiteSection>): SiteSection {
  return { ...newSection("features", "coach"), ...extra } as SiteSection;
}

void describe("a section's own design", () => {
  void test("width, alignment, background, cards, dividers and devices become classes", () => {
    const section = styled({
      style: {
        width: "narrow",
        align: "center",
        spacingTop: "xl",
        background: { kind: "gradient", preset: 2 },
        card: "glass",
        dividerBottom: "wave",
        hover: "lift",
        animationDelay: 200,
        anchor: "why-us",
      },
      responsive: { phone: { hidden: true }, tablet: { columns: 2 } },
    });
    assert.ok(sitePageDocumentSchema.safeParse(page([section])).success);
    const { html } = renderSitePage({
      document: page([section]),
      look,
      context,
    });
    for (const name of [
      "vp-w-narrow",
      "vp-al-center",
      "vp-pt-xl",
      "vp-bg-g2",
      "vp-cs-glass",
      "vp-db-wave",
      "vp-hv-lift",
      "vp-p-hide",
      "vp-t-cols-2",
    ]) {
      assert.ok(html.includes(name), name);
    }
    assert.ok(html.includes('id="why-us"'));
    assert.ok(html.includes("--anim-delay:200ms"));
    // The page carries the rules it uses, and not the others.
    assert.ok(html.includes(".vp-cs-glass .vp-card"));
    assert.ok(!html.includes(".vp-cs-flat .vp-card"));
    assert.ok(!html.includes("vp-dt-curve"));
  });

  void test("a page without design settings carries none of their CSS", () => {
    const plain = pageTemplate("home", "Home", "coach");
    const { html } = renderSitePage({ document: plain, look, context });
    assert.ok(!html.includes("vp-p-hide{"));
    assert.ok(!html.includes("vp-db-") && !html.includes("vp-dt-"));
  });

  void test("a background colour must be #rrggbb, and words follow its lightness", () => {
    for (const value of ["red", "#fff", "#12345g", "#ffffff;x:y"]) {
      const bad = styled({ style: { background: { kind: "colour", value } } });
      assert.ok(!sitePageDraftSchema.safeParse(page([bad])).success, value);
    }
    const dark = styled({
      style: { background: { kind: "colour", value: "#101828" } },
    });
    const light = styled({
      style: { background: { kind: "colour", value: "#fef3c7" } },
    });
    assert.ok(
      renderSitePage({ document: page([dark]), look, context }).html.includes(
        "vp-bg-dark",
      ),
    );
    assert.ok(
      !renderSitePage({ document: page([light]), look, context }).html.includes(
        "vp-bg-dark",
      ),
    );
  });

  void test("a background picture is escaped like any other, and can't run script", () => {
    const unsafe = styled({
      style: {
        background: {
          kind: "image",
          overlay: 60,
          image: { src: "javascript:alert(1)", alt: "x" },
        },
      },
    });
    assert.ok(!sitePageDraftSchema.safeParse(page([unsafe])).success);
    const quoted = styled({
      style: {
        background: {
          kind: "image",
          overlay: 40,
          image: { src: "https://cdn.example/a.webp", alt: '"><script>' },
        },
      },
    });
    const { html } = renderSitePage({
      document: page([quoted]),
      look,
      context,
    });
    assert.ok(html.includes("&quot;&gt;&lt;script&gt;"));
    assert.ok(html.includes("vp-bg-img"));
  });

  void test("two sections can't share a link name", () => {
    const one = styled({ style: { anchor: "offer" } });
    const two = { ...styled({ style: { anchor: "offer" } }), id: "other" };
    assert.ok(!sitePageDraftSchema.safeParse(page([one, two])).success);
  });
});

void describe("the creator's own brand", () => {
  void test("a brand colour sets the accent, with readable words on it", () => {
    const document = page([newSection("hero", "coach")]);
    const yellow = renderSitePage({
      document,
      look: {
        ...look,
        brand: { colour: "#facc15", buttonShape: "square", corners: "none" },
      },
      context,
    }).html;
    assert.ok(yellow.includes("--accent:#facc15"));
    assert.ok(yellow.includes("--on-accent:#111827"));
    assert.ok(yellow.includes("--btn-radius:6px"));
    assert.ok(yellow.includes("--radius:0px"));
    const navy = renderSitePage({
      document,
      look: { ...look, brand: { colour: "#1e3a8a" } },
      context,
    }).html;
    assert.ok(navy.includes("--on-accent:#ffffff"));
  });

  void test("a brand colour must be #rrggbb", () => {
    for (const colour of ["blue", "#12", "#1e3a8a;}body{x:y"]) {
      assert.ok(
        !siteLookSchema.safeParse({ ...look, brand: { colour } }).success,
        colour,
      );
    }
  });
});

void describe("rich text and columns", () => {
  void test("rich text marks become formatting, and words stay escaped", async () => {
    const { inlineMarks } =
      await import("../../../../../packages/site-render/src/sections/richtext.ts");
    const out = inlineMarks(
      "**Bold** and *soft* <b>x</b> [ok](https://a.example) [bad](javascript:alert(1))",
    ).value;
    assert.ok(out.includes("<strong>Bold</strong>"));
    assert.ok(out.includes("<em>soft</em>"));
    assert.ok(out.includes("&lt;b&gt;x&lt;/b&gt;"));
    assert.ok(out.includes('href="https://a.example"'));
    assert.ok(!out.includes("javascript:"));
  });

  void test("a Columns section draws each piece in its column", () => {
    const section = newSection("columns", "coach");
    assert.ok(sitePageDocumentSchema.safeParse(page([section])).success);
    const { html } = renderSitePage({
      document: page([section]),
      look,
      context,
    });
    assert.ok(html.includes("vp-cols"));
    assert.ok(html.includes("Learn by doing"));
    assert.ok(html.includes("<li>Real projects</li>"));
  });
});

void describe("smaller copies of uploaded pictures", () => {
  const assetId = "6f1c2a3b-4d5e-4f60-8a71-92b3c4d5e6f7";
  const cdn: SiteRenderContext = {
    ...context,
    imageUrl: (id, width) =>
      `https://cdn.example/public/thumbnails/${id}/${width}.webp`,
  };
  const hero = (image: Record<string, unknown>) =>
    page([
      {
        ...newSection("hero", "coach"),
        layout: "split",
        settings: {
          ...newSection("hero", "coach").settings,
          image: { src: "https://cdn.example/full.webp", alt: "Me", ...image },
        },
      } as SiteSection,
    ]);

  void test("an upload offers every width up to its own, and no larger", () => {
    const { html } = renderSitePage({
      document: hero({ assetId, width: 700, height: 500 }),
      look,
      context: cdn,
    });
    assert.ok(html.includes(`${assetId}/160.webp 160w`));
    assert.ok(html.includes(`${assetId}/640.webp 640w`));
    assert.ok(!html.includes(`${assetId}/960.webp`));
    assert.ok(html.includes('sizes="(max-width: 719px) 100vw'));
  });

  void test("an outside address, or no CDN, keeps a single address", () => {
    const outside = renderSitePage({
      document: hero({}),
      look,
      context: cdn,
    }).html;
    assert.ok(!outside.includes("srcset="));
    const noCdn = renderSitePage({
      document: hero({ assetId, width: 2000, height: 1000 }),
      look,
      context,
    }).html;
    assert.ok(!noCdn.includes("srcset="));
  });

  void test("a background picture gets copies too, sized to the screen", () => {
    const section = styled({
      style: {
        background: {
          kind: "image",
          overlay: 40,
          image: {
            src: "https://cdn.example/full.webp",
            alt: "",
            assetId,
            width: 3000,
            height: 2000,
          },
        },
      },
    });
    assert.ok(sitePageDocumentSchema.safeParse(page([section])).success);
    const { html } = renderSitePage({
      document: page([section]),
      look,
      context: cdn,
    });
    assert.ok(html.includes(`${assetId}/1280.webp 1280w`));
    assert.ok(html.includes('sizes="100vw"'));
  });

  void test("an asset id must be a uuid", () => {
    assert.ok(!sitePageDraftSchema.safeParse(hero({ assetId: "x" })).success);
  });
});

void describe("own gradients, glows and blurred pictures", () => {
  const render = (background: unknown) =>
    renderSitePage({
      document: page([
        styled({ style: { background } } as Partial<SiteSection>),
      ]),
      look,
      context,
    }).html;

  void test("an own gradient uses the two colours and reads well", () => {
    const dark = render({
      kind: "blend",
      from: "#0f172a",
      to: "#4338ca",
      angle: 90,
      shape: "linear",
    });
    assert.ok(dark.includes("vp-bg-blend"));
    assert.ok(dark.includes("--bg-a:#0f172a;--bg-b:#4338ca;--bg-angle:90deg"));
    assert.ok(dark.includes("vp-bg-dark"));
    const light = render({
      kind: "blend",
      from: "#fde68a",
      to: "#fca5a5",
      angle: 135,
      shape: "radial",
    });
    assert.ok(light.includes("vp-bg-blend-radial"));
    assert.ok(!light.includes("vp-bg-dark"));
  });

  void test("a glow puts soft colours over its base", () => {
    const html = render({
      kind: "glow",
      base: "#0b1020",
      colours: ["#22d3ee", "#a855f7"],
      strength: "strong",
    });
    assert.ok(html.includes("vp-bg-glow vp-bg-glow-strong"));
    assert.ok(html.includes("--g1:#22d3ee;--g2:#a855f7;--g3:#a855f7"));
    assert.ok(html.includes(".vp-bg-glow::after"));
  });

  void test("a background picture can be blurred", () => {
    const html = render({
      kind: "image",
      overlay: 20,
      blur: 8,
      image: { src: "https://cdn.example/a.webp", alt: "" },
    });
    assert.ok(html.includes("vp-bg-blur"));
    assert.ok(html.includes("--bg-blur:8px"));
  });

  void test("only #rrggbb colours and the listed choices are taken", () => {
    const bad = [
      { kind: "blend", from: "red", to: "#000000", angle: 90, shape: "linear" },
      {
        kind: "blend",
        from: "#000000",
        to: "#ffffff",
        angle: 33,
        shape: "linear",
      },
      { kind: "glow", base: "#000000", colours: [], strength: "soft" },
      {
        kind: "glow",
        base: "#000000",
        colours: ["#ffffff;x:y"],
        strength: "soft",
      },
      {
        kind: "image",
        overlay: 20,
        blur: 50,
        image: { src: "https://cdn.example/a.webp", alt: "" },
      },
    ];
    for (const background of bad) {
      const section = styled({ style: { background } } as Partial<SiteSection>);
      assert.ok(
        !sitePageDraftSchema.safeParse(page([section])).success,
        JSON.stringify(background),
      );
    }
  });
});

void describe("edge colours and own text colour", () => {
  void test("a shaped edge is drawn in its colour, the page background by default", () => {
    const html = renderSitePage({
      document: page([
        styled({
          style: {
            dividerBottom: "curve",
            dividerBottomColour: "#ffffff",
            dividerTop: "wave",
          },
        }),
      ]),
      look,
      context,
    }).html;
    assert.ok(html.includes('class="vp-edge-b"'));
    assert.ok(html.includes('class="vp-edge-t"'));
    assert.ok(html.includes("--edge-b:#ffffff"));
    assert.ok(!html.includes("--edge-t:"));
    assert.ok(html.includes("background:var(--edge-b,var(--bg))"));
  });

  void test("an own text colour wins over the background's choice", () => {
    const html = renderSitePage({
      document: page([
        styled({
          style: {
            background: { kind: "colour", value: "#0f172a" },
            textColour: "#fde68a",
          },
        }),
      ]),
      look,
      context,
    }).html;
    const style = /style="([^"]*--s-bg:#0f172a[^"]*)"/u.exec(html)?.[1] ?? "";
    assert.ok(style.indexOf("--s-text:#fde68a") > 0, style);
    assert.ok(
      !sitePageDraftSchema.safeParse(
        page([styled({ style: { textColour: "yellow" } })]),
      ).success,
    );
  });
});

void describe("the site's own fonts", () => {
  void test("chosen fonts load from our own address, the heading one first", () => {
    const html = renderSitePage({
      document: page([newSection("hero", "coach")]),
      look: {
        ...look,
        brand: { headingFont: "playfair-display", bodyFont: "inter" },
      },
      context: { ...context, fontUrl: (file) => `../fonts/${file}` },
    }).html;
    assert.ok(
      html.includes(
        'rel="preload" as="font" type="font/woff2" href="../fonts/playfair-display-latin-wght-normal.woff2"',
      ),
    );
    assert.ok(html.includes("url('../fonts/inter-latin-wght-normal.woff2')"));
    assert.ok(html.includes("--font-heading:'Playfair Display Variable'"));
  });

  void test("without a choice, no font is downloaded", () => {
    const html = renderSitePage({
      document: page([newSection("hero", "coach")]),
      look,
      context: { ...context, fontUrl: (file) => `../fonts/${file}` },
    }).html;
    assert.ok(!html.includes("@font-face"));
    assert.ok(
      !siteLookSchema.safeParse({
        ...look,
        brand: { headingFont: "comic-sans" },
      }).success,
    );
  });
});
