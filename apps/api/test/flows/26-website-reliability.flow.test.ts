/**
 * Website builder, phase 1 (Website Builder PRD, section 24.1): the editor
 * never loses work and published pages stay true.
 *
 * - A draft saves even while a field is still empty; publishing is what
 *   asks for a complete page, and says which fields to fix.
 * - Every save names the draft revision it started from; a missing or old
 *   revision is refused instead of overwriting newer work.
 * - Pages stored in an older shape open upgraded, and a section that can
 *   no longer be read does not stop the page from opening.
 * - A live page shows a course's new price without being published again.
 * - Visitors' browsers can revalidate a live page cheaply (ETag, 304).
 * - Publishing the same content again adds no version.
 * - A theme change can be undone.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { grantPlatformRole } from "@veolms/database";
import { sql } from "kysely";

import { SYSTEM_ROLES } from "../../../../packages/database/src/seed/rbac.ts";
import {
  signedUpLearner,
  startFlowApp,
  type FlowResponse,
} from "./setup/flow-app.ts";
import { createCourse } from "./setup/flow-courses.ts";

const flow = await startFlowApp();
const adminAccount = await signedUpLearner(flow, "siteadmin2");
await grantPlatformRole(flow.database, {
  userId: adminAccount.userId,
  roleId: SYSTEM_ROLES.admin.id,
});
const admin = flow.visitor();
await admin.signIn(adminAccount.learner.email);
const visitor = flow.visitor();

const course = await createCourse(flow, {
  title: "Reliable pricing course",
  price: 499,
});

const suffix = crypto.randomUUID().slice(0, 8);

interface Section {
  id: string;
  type: string;
  layout: string;
  settings: Record<string, unknown>;
}
interface Document {
  schemaVersion: number;
  seo: { title: string; description: string };
  sections: Section[];
}
interface PageResponse {
  page: {
    id: string;
    slug: string;
    status: "draft" | "published" | "changed";
  };
  document: Document;
  draftRevision: number;
  versions: { id: string; number: number; isLive: boolean }[];
  unreadable: { index: number; type: string; reason: string }[];
}

function ok<T>(response: FlowResponse<T>, status = 200): T {
  assert.equal(
    response.status,
    status,
    `answered ${response.status}: ${JSON.stringify(response.body.error)}`,
  );
  return response.body.data as T;
}

function withHero(
  document: Document,
  settings: Record<string, unknown>,
): Document {
  return {
    ...document,
    sections: document.sections.map((section) =>
      section.type === "hero"
        ? { ...section, settings: { ...section.settings, ...settings } }
        : section,
    ),
  };
}

async function newPage(type = "landing"): Promise<PageResponse> {
  const slug = `p-${suffix}-${Math.random().toString(36).slice(2, 8)}`;
  return ok(
    await admin.post<PageResponse>("/v1/site/pages", {
      title: "Reliability",
      slug,
      type,
    }),
    201,
  );
}

async function live(slug: string, headers: Record<string, string> = {}) {
  const response = await visitor.request(
    "GET",
    `/v1/site/p/${slug}`,
    undefined,
    headers,
  );
  return {
    status: response.status,
    html: String(response.body.raw ?? ""),
    headers: response.headers,
  };
}

test.after(async () => {
  await admin.put("/v1/site/look", { themeId: "coach", colourMode: "system" });
  await flow.close();
});

test("a draft with an empty headline still saves; publishing says what to fix", async () => {
  const page = await newPage();
  const hero = page.document.sections.find(
    (section) => section.type === "hero",
  )!;

  const saved = ok(
    await admin.put<PageResponse>(`/v1/site/pages/${page.page.id}/draft`, {
      document: withHero(page.document, { heading: "" }),
      baseRevision: page.draftRevision,
    }),
  );
  assert.equal(saved.draftRevision, page.draftRevision + 1);
  const stored = ok(
    await admin.get<PageResponse>(`/v1/site/pages/${page.page.id}`),
  );
  assert.equal(
    stored.document.sections.find((section) => section.type === "hero")
      ?.settings.heading,
    "",
  );

  const publish = await admin.post(`/v1/site/pages/${page.page.id}/publish`, {
    baseRevision: saved.draftRevision,
  });
  assert.equal(publish.status, 422);
  assert.equal(publish.body.error?.code, "SITE_PAGE_NOT_READY");
  const issues = (publish.body.error as { issues?: { path: string }[] }).issues;
  assert.ok(
    issues?.some((issue) => issue.path.startsWith(`sections/${hero.id}/`)),
    JSON.stringify(issues),
  );
});

test("a save must name the revision it started from, and an old one is refused", async () => {
  const page = await newPage();

  const missing = await admin.put(`/v1/site/pages/${page.page.id}/draft`, {
    document: page.document,
  });
  assert.equal(missing.status, 400);

  const first = ok(
    await admin.put<PageResponse>(`/v1/site/pages/${page.page.id}/draft`, {
      document: withHero(page.document, { heading: "First tab" }),
      baseRevision: page.draftRevision,
    }),
  );
  const stale = await admin.put(`/v1/site/pages/${page.page.id}/draft`, {
    document: withHero(page.document, { heading: "Second tab" }),
    baseRevision: page.draftRevision,
  });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.error?.code, "SITE_DRAFT_CONFLICT");

  // The newer words are kept, and the page says which revision holds them.
  const current = ok(
    await admin.get<PageResponse>(`/v1/site/pages/${page.page.id}`),
  );
  assert.equal(current.draftRevision, first.draftRevision);
  assert.equal(
    current.document.sections.find((section) => section.type === "hero")
      ?.settings.heading,
    "First tab",
  );

  // Publishing what an older tab saw is refused too.
  const publish = await admin.post(`/v1/site/pages/${page.page.id}/publish`, {
    baseRevision: page.draftRevision,
  });
  assert.equal(publish.status, 409);
});

test("a page stored in the older shape opens upgraded, even with a broken section", async () => {
  const page = await newPage();
  const oldShape = {
    schemaVersion: 1,
    seo: { title: "", description: "" },
    sections: [
      {
        id: "faq_1",
        type: "faq",
        layout: "accordion",
        settings: {
          tone: "default",
          spacing: "md",
          heading: "Questions",
          items: [{ question: "Is it live?", answer: "Yes." }],
        },
      },
      {
        id: "gone_1",
        type: "no-longer-exists",
        layout: "x",
        settings: {},
      },
    ],
  };
  await sql`update site_pages set draft = ${JSON.stringify(oldShape)}::jsonb where id = ${page.page.id}`.execute(
    flow.database,
  );

  const opened = ok(
    await admin.get<PageResponse>(`/v1/site/pages/${page.page.id}`),
  );
  assert.equal(opened.document.schemaVersion, 2);
  assert.deepEqual(
    opened.document.sections.map((section) => section.id),
    ["faq_1"],
  );
  const items = opened.document.sections[0]!.settings.items as {
    id?: string;
  }[];
  assert.ok(items[0]?.id, "list items get an id");
  assert.deepEqual(
    opened.unreadable.map((entry) => [entry.index, entry.type]),
    [[1, "no-longer-exists"]],
  );

  // It saves and publishes in the new shape.
  const saved = ok(
    await admin.put<PageResponse>(`/v1/site/pages/${page.page.id}/draft`, {
      document: opened.document,
      baseRevision: opened.draftRevision,
    }),
  );
  ok(
    await admin.post(`/v1/site/pages/${page.page.id}/publish`, {
      baseRevision: saved.draftRevision,
    }),
  );
  assert.ok((await live(page.page.slug)).html.includes("Is it live?"));
});

test("a live page shows a course's new price without being published again", async () => {
  const page = await newPage("home");
  const picked: Document = {
    ...page.document,
    sections: page.document.sections.map((section) =>
      section.type === "courses"
        ? {
            ...section,
            settings: {
              ...section.settings,
              source: "picked",
              courseIds: [course.id],
              showPrice: true,
            },
          }
        : section,
    ),
  };
  const saved = ok(
    await admin.put<PageResponse>(`/v1/site/pages/${page.page.id}/draft`, {
      document: picked,
      baseRevision: page.draftRevision,
    }),
  );
  ok(await admin.post(`/v1/site/pages/${page.page.id}/publish`));
  assert.ok((await live(page.page.slug)).html.includes("₹499"));
  assert.equal(saved.document.sections.length, picked.sections.length);

  ok(
    await admin.put(`/v1/courses/${course.id}/pricing`, {
      price: 799,
      salePrice: 799,
      currency: "INR",
    }),
  );
  const after = await live(page.page.slug);
  assert.ok(after.html.includes("₹799"), "the new price shows");
  assert.ok(!after.html.includes("₹499"), "the old price is gone");
});

test("a visitor's browser can check a live page without downloading it again", async () => {
  const page = await newPage();
  ok(await admin.post(`/v1/site/pages/${page.page.id}/publish`));
  const first = await live(page.page.slug);
  const etag = String(first.headers.etag ?? "");
  assert.ok(etag, "the page has an ETag");

  const again = await live(page.page.slug, { "if-none-match": etag });
  assert.equal(again.status, 304);
});

test("publishing the same content again adds no version", async () => {
  const page = await newPage();
  const once = ok(
    await admin.post<PageResponse>(`/v1/site/pages/${page.page.id}/publish`),
  );
  const twice = ok(
    await admin.post<PageResponse>(`/v1/site/pages/${page.page.id}/publish`),
  );
  assert.equal(once.versions.length, 1);
  assert.equal(twice.versions.length, 1);
});

test("putting back the version the draft already holds shows as published", async () => {
  const page = await newPage();
  const first = ok(
    await admin.post<PageResponse>(`/v1/site/pages/${page.page.id}/publish`),
  );
  const changed = ok(
    await admin.put<PageResponse>(`/v1/site/pages/${page.page.id}/draft`, {
      document: withHero(first.document, { heading: "Changed" }),
      baseRevision: first.draftRevision,
    }),
  );
  ok(await admin.post(`/v1/site/pages/${page.page.id}/publish`));
  // Back to the first words in the draft, then put version 1 live.
  ok(
    await admin.put(`/v1/site/pages/${page.page.id}/draft`, {
      document: first.document,
      baseRevision: changed.draftRevision,
    }),
  );
  const restored = ok(
    await admin.post<PageResponse>(
      `/v1/site/pages/${page.page.id}/versions/${first.versions[0]!.id}/restore`,
    ),
  );
  assert.equal(restored.page.status, "published");
});

test("a theme change can be undone", async () => {
  const page = await newPage();
  ok(await admin.post(`/v1/site/pages/${page.page.id}/publish`));
  ok(
    await admin.put("/v1/site/look", { themeId: "coach", colourMode: "light" }),
  );
  ok(await admin.put("/v1/site/look", { themeId: "tech", colourMode: "dark" }));
  assert.ok((await live(page.page.slug)).html.includes('data-mode="dark"'));

  const undone = ok(
    await admin.post<{ look: { themeId: string; colourMode: string } }>(
      "/v1/site/look/undo",
    ),
  );
  assert.deepEqual(undone.look, { themeId: "coach", colourMode: "light" });
  assert.ok((await live(page.page.slug)).html.includes('data-mode="light"'));
});
