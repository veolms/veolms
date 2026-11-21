/**
 * Website builder, phase 2 (Website Builder PRD, section 14): pages start
 * from templates, can be copied, and a deleted page can be brought back.
 *
 * - A page made from a template holds that template's sections.
 * - A copy is a draft named "… copy" at a free address, with the same
 *   sections.
 * - A deleted page leaves the site at once, frees its address, is listed
 *   in Recently deleted, and comes back as a draft (at a new address when
 *   its old one was taken meanwhile).
 * - Only staff who may publish can delete, list deleted pages or restore.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { grantPlatformRole } from "@veolms/database";

import { SYSTEM_ROLES } from "../../../../packages/database/src/seed/rbac.ts";
import {
  signedUpLearner,
  startFlowApp,
  type FlowResponse,
} from "./setup/flow-app.ts";

const flow = await startFlowApp();
const adminAccount = await signedUpLearner(flow, "siteadmin3");
await grantPlatformRole(flow.database, {
  userId: adminAccount.userId,
  roleId: SYSTEM_ROLES.admin.id,
});
const admin = flow.visitor();
await admin.signIn(adminAccount.learner.email);
const learnerAccount = await signedUpLearner(flow, "sitelearner3");
const learner = flow.visitor();
await learner.signIn(learnerAccount.learner.email);
const visitor = flow.visitor();

const suffix = crypto.randomUUID().slice(0, 8);

interface PageResponse {
  page: {
    id: string;
    slug: string;
    title: string;
    status: "draft" | "published" | "changed";
  };
  document: { sections: { id: string; type: string; layout: string }[] };
}
interface DeletedResponse {
  pages: {
    id: string;
    slug: string;
    deletedAt: string;
    restorableUntil: string;
  }[];
}

function ok<T>(response: FlowResponse<T>, status = 200): T {
  assert.equal(
    response.status,
    status,
    `answered ${response.status}: ${JSON.stringify(response.body.error)}`,
  );
  return response.body.data as T;
}

function address(name: string) {
  return `${name}-${suffix}`;
}

async function newPage(slug: string, templateId?: string) {
  return ok(
    await admin.post<PageResponse>("/v1/site/pages", {
      title: "Pages flow",
      slug,
      type: "landing",
      ...(templateId ? { templateId } : {}),
    }),
    201,
  );
}

async function liveStatus(slug: string) {
  return (await visitor.request("GET", `/v1/site/p/${slug}`)).status;
}

test.after(async () => {
  await flow.close();
});

test("a page made from a template holds the template's sections", async () => {
  const page = await newPage(address("tpl"), "sales-short");
  // The same sections, in the same order and layouts, as the template.
  const { templateSections, siteTemplate } =
    await import("@veolms/site-render");
  const expected = templateSections(siteTemplate("sales-short")!, "coach");
  assert.deepEqual(
    page.document.sections.map((section) => [section.type, section.layout]),
    expected.map((section) => [section.type, section.layout]),
  );

  const unknown = await admin.post("/v1/site/pages", {
    title: "Nope",
    slug: address("tpl-unknown"),
    type: "landing",
    templateId: "no-such-template",
  });
  assert.equal(unknown.status, 400);
});

test("a copy is a draft at a free address with the same sections", async () => {
  // A template without sample portraits, so it can be published as it is.
  const page = await newPage(address("orig"), "soon");
  ok(await admin.post(`/v1/site/pages/${page.page.id}/publish`), 200);

  const copy = ok(
    await admin.post<PageResponse>(`/v1/site/pages/${page.page.id}/duplicate`),
    201,
  );
  assert.equal(copy.page.slug, `${page.page.slug}-copy`);
  assert.equal(copy.page.title, "Pages flow copy");
  assert.equal(copy.page.status, "draft");
  assert.deepEqual(
    copy.document.sections.map((section) => section.type),
    page.document.sections.map((section) => section.type),
  );

  const second = ok(
    await admin.post<PageResponse>(`/v1/site/pages/${page.page.id}/duplicate`),
    201,
  );
  assert.equal(second.page.slug, `${page.page.slug}-copy-2`);
});

test("a deleted page leaves the site, frees its address and can be restored", async () => {
  const slug = address("gone");
  const page = await newPage(slug);
  ok(await admin.post(`/v1/site/pages/${page.page.id}/publish`), 200);
  assert.equal(await liveStatus(slug), 200);

  ok(await admin.delete(`/v1/site/pages/${page.page.id}`));
  assert.equal(await liveStatus(slug), 404);
  assert.equal((await admin.get(`/v1/site/pages/${page.page.id}`)).status, 404);

  const deleted = ok(
    await admin.get<DeletedResponse>("/v1/site/deleted-pages"),
  );
  const entry = deleted.pages.find((item) => item.id === page.page.id);
  assert.ok(entry, "listed in Recently deleted");
  const keptDays =
    (Date.parse(entry.restorableUntil) - Date.parse(entry.deletedAt)) /
    86_400_000;
  assert.equal(keptDays, 30);

  // Its address is free for another page meanwhile.
  const taker = await newPage(slug);

  const restored = ok(
    await admin.post<PageResponse>(
      `/v1/site/deleted-pages/${page.page.id}/restore`,
    ),
  );
  assert.equal(restored.page.slug, `${slug}-2`);
  assert.equal(restored.page.status, "draft");
  assert.equal(await liveStatus(slug), 404, "the taker is not published");
  assert.ok(taker.page.id !== restored.page.id);

  const after = ok(await admin.get<DeletedResponse>("/v1/site/deleted-pages"));
  assert.ok(!after.pages.some((item) => item.id === page.page.id));
  assert.equal(
    (await admin.post(`/v1/site/deleted-pages/${page.page.id}/restore`)).status,
    404,
  );
});

test("a restored page keeps its old address when it is still free", async () => {
  const slug = address("back");
  const page = await newPage(slug);
  ok(await admin.delete(`/v1/site/pages/${page.page.id}`));
  const restored = ok(
    await admin.post<PageResponse>(
      `/v1/site/deleted-pages/${page.page.id}/restore`,
    ),
  );
  assert.equal(restored.page.slug, slug);
});

test("only staff who may publish can delete, see or restore deleted pages", async () => {
  const page = await newPage(address("guard"));
  assert.equal(
    (await learner.delete(`/v1/site/pages/${page.page.id}`)).status,
    403,
  );
  assert.equal((await learner.get("/v1/site/deleted-pages")).status, 403);
  assert.equal(
    (await learner.post(`/v1/site/deleted-pages/${page.page.id}/restore`))
      .status,
    403,
  );
  assert.equal(
    (await learner.post(`/v1/site/pages/${page.page.id}/duplicate`)).status,
    403,
  );
});

test("the picture library lists uploaded public pictures, newest first, page by page", async () => {
  const owner = learnerAccount.userId;
  const base = {
    owner_id: owner,
    storage_provider: "s3",
    mime_type: "image/jpeg",
    size_bytes: 1000,
    duration_seconds: null,
    metadata: JSON.stringify({}),
    status: "uploaded" as const,
    upload_id: null,
    upload_part_size: null,
  };
  const older = crypto.randomUUID();
  const newer = crypto.randomUUID();
  const hidden = crypto.randomUUID();
  await flow.database
    .insertInto("media_assets")
    .values([
      {
        ...base,
        id: older,
        type: "image",
        storage_key: `public/thumbnails/${older}/original.jpg`,
        original_filename: "older.jpg",
        width: 1600,
        height: 900,
        created_at: new Date(Date.now() - 60_000),
      },
      {
        ...base,
        id: newer,
        type: "image",
        storage_key: `public/thumbnails/${newer}/original.jpg`,
        original_filename: "newer.jpg",
        width: 800,
        height: 600,
      },
      {
        ...base,
        id: hidden,
        type: "image",
        storage_key: `protected/thumbnails/${hidden}/original.jpg`,
        original_filename: "private.jpg",
        width: 800,
        height: 600,
      },
    ])
    .execute();

  interface Library {
    images: { id: string; url: string; width: number | null }[];
    nextCursor: string | null;
  }
  // An admin sees everyone's public pictures; a private one never shows.
  const first = ok(await admin.get<Library>("/v1/media/images?limit=1"));
  assert.equal(first.images[0]?.id, newer);
  assert.ok(first.images[0]!.url.includes(`${newer}/full.webp`));
  assert.ok(first.nextCursor);
  const second = ok(
    await admin.get<Library>(
      `/v1/media/images?limit=1&cursor=${encodeURIComponent(first.nextCursor)}`,
    ),
  );
  assert.equal(second.images[0]?.id, older);
  assert.equal(second.images[0]?.width, 1600);

  const all = ok(await admin.get<Library>("/v1/media/images?limit=60"));
  assert.ok(!all.images.some((image) => image.id === hidden));

  // A learner can't open the library.
  assert.equal((await learner.get("/v1/media/images")).status, 403);
});
