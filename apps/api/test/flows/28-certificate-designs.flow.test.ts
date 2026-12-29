/**
 * Certificate designs (Platform > Certificates): staff upload blank sheets,
 * place the details, preview, finalise one; certificates are then drawn on
 * the finalised design. Files that cannot carry certificates are refused
 * and removed from storage; generated PDFs are never stored.
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "node:test";

import type { CertificateAcademySettings } from "@veolms/contracts";
import { grantPlatformRole } from "@veolms/database";
import type { Kysely } from "kysely";
import { PDFDocument, rgb } from "pdf-lib";

import { SYSTEM_ROLES } from "../../../../packages/database/src/seed/rbac.ts";
import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import type { FlowClient } from "./setup/flow-app.ts";
import { createCourse, enrollForFree } from "./setup/flow-courses.ts";

const { createCertificateDesignsService } =
  await import("../../src/modules/certificates/certificate-designs.service.ts");

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);

interface Design {
  id: string;
  name: string;
  kind: "builtin" | "upload";
  isActive: boolean;
  pageWidth: number;
  pageHeight: number;
  layout: { name: { x: number; y: number; size: number } } & Record<
    string,
    unknown
  >;
}

function ok<T>(
  response: { status: number; body: { data?: T; error?: unknown } },
  status = 200,
): T {
  assert.equal(
    response.status,
    status,
    `answered ${response.status}: ${JSON.stringify(response.body.error)}`,
  );
  return response.body.data as T;
}

const EXTENSIONS = {
  "application/pdf": "pdf",
  "image/png": "png",
  "image/jpeg": "jpg",
} as const;

/** A blank sheet made by a design tool: one A4 landscape page with a frame. */
async function blankSheet(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([841.89, 595.28]);
  page.drawRectangle({
    x: 20,
    y: 20,
    width: 801.89,
    height: 555.28,
    borderColor: rgb(0.1, 0.3, 0.7),
    borderWidth: 6,
  });
  return Buffer.from(await doc.save());
}

/** A PNG header for an image far too small to print. */
function tinyPng(): Buffer {
  const header = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(header);
  header.writeUInt32BE(13, 8);
  header.write("IHDR", 12, "latin1");
  header.writeUInt32BE(300, 16);
  header.writeUInt32BE(200, 20);
  return header;
}

/** Uploads a file as the browser does and saves it as a design. */
async function upload(
  client: FlowClient,
  bytes: Buffer,
  contentType: keyof typeof EXTENSIONS,
  name: string,
) {
  const presigned = ok<{ uploadId: string; uploadUrl: string }>(
    await client.post("/v1/certificates/designs/presign", {
      contentType,
      fileSize: bytes.length,
    }),
  );
  const key = `protected/certificate-designs/${presigned.uploadId}.${EXTENSIONS[contentType]}`;
  flow.storage.put(key, bytes, contentType);
  const response = await client.post<Design>("/v1/certificates/designs", {
    uploadId: presigned.uploadId,
    contentType,
    name,
  });
  return { response, key };
}

const designs = async (client: FlowClient) =>
  ok<{ items: Design[] }>(await client.get("/v1/certificates/designs")).items;

test.after(async () => {
  await flow.close();
});

test("only administrators manage designs; instructors may not", async () => {
  const visitor = flow.visitor();
  assert.equal((await visitor.get("/v1/certificates/designs")).status, 401);
  const { client: learner } = await signedUpLearner(flow, "designlearner");
  assert.equal((await learner.get("/v1/certificates/designs")).status, 403);

  const instructorAccount = await signedUpLearner(flow, "designteacher");
  await grantPlatformRole(flow.database, {
    userId: instructorAccount.userId,
    roleId: SYSTEM_ROLES.instructor.id,
  });
  const instructor = flow.visitor();
  await instructor.signIn(instructorAccount.learner.email);
  assert.equal((await instructor.get("/v1/certificates/designs")).status, 403);
  assert.equal((await designs(admin))[0]!.kind, "builtin");
});

test("files that cannot carry certificates are refused and removed", async () => {
  const junk = await upload(
    admin,
    Buffer.from("%PDF-1.4 not really a pdf"),
    "application/pdf",
    "Broken",
  );
  assert.equal(junk.response.status, 400);
  assert.equal(flow.storage.has(junk.key), false);

  const small = await upload(admin, tinyPng(), "image/png", "Too small");
  assert.equal(small.response.status, 400);
  assert.match(JSON.stringify(small.response.body.error), /1600 pixels/u);
  assert.equal(flow.storage.has(small.key), false);

  // Says PNG, is a PDF.
  const disguised = await upload(admin, await blankSheet(), "image/png", "Lie");
  assert.equal(disguised.response.status, 400);
});

test("upload, place the details, preview, finalise, and certificates follow", async () => {
  const { response, key } = await upload(
    admin,
    await blankSheet(),
    "application/pdf",
    "Blue frame",
  );
  const design = ok<Design>(response);
  assert.equal(design.kind, "upload");
  assert.equal(design.isActive, false);
  assert.equal(design.pageWidth, 841.89);
  assert.equal(flow.storage.has(key), true);

  // Still the built-in design until this one is finalised.
  let items = await designs(admin);
  assert.equal(items.find((item) => item.isActive)?.kind, "builtin");

  // Move the name; a position off the page is refused.
  const layout = structuredClone(design.layout);
  layout.name = { ...layout.name, y: 0.5, size: 48 };
  const saved = ok<Design>(
    await admin.patch(`/v1/certificates/designs/${design.id}`, { layout }),
  );
  assert.equal(saved.layout.name.y, 0.5);
  const offPage = structuredClone(layout);
  offPage.name = { ...offPage.name, x: 2 };
  assert.equal(
    (
      await admin.patch(`/v1/certificates/designs/${design.id}`, {
        layout: offPage,
      })
    ).status,
    400,
  );

  const preview = await admin.post(
    `/v1/certificates/designs/${design.id}/preview`,
    {},
  );
  assert.equal(preview.status, 200);
  assert.equal(preview.headers["content-type"], "application/pdf");
  assert.ok(String(preview.body.raw).startsWith("%PDF-"));

  items = ok<{ items: Design[] }>(
    await admin.post(`/v1/certificates/designs/${design.id}/activate`, {}),
  ).items;
  assert.deepEqual(
    items.filter((item) => item.isActive).map((item) => item.id),
    [design.id],
  );

  // A learner's certificate is issued, recorded with the design, and drawn
  // on it.
  const course = await createCourse(flow, {
    pricing: "free",
    lessons: [{ video: "none" }, { video: "none" }, { video: "none" }],
  });
  await flow.database
    .insertInto("course_settings")
    .values({
      id: crypto.randomUUID(),
      course_id: course.id,
      certificate_enabled: true,
    })
    .execute();
  const { client } = await signedUpLearner(flow, "designcert");
  assert.equal((await enrollForFree(client, course)).status, 200);
  await client.patch("/v1/auth/me", { displayName: "Design Learner" });
  await client.post(`/v1/learning-progress/${course.slug}/batch`, {
    items: course.lessons.map((lesson) => ({
      lessonId: lesson.id,
      progressPercent: 100,
    })),
    watchedSeconds: 30,
    timeZone: "Asia/Kolkata",
  });
  const certificate = ok<{ code: string }>(
    await client.post(`/v1/certificates/courses/${course.slug}/claim`, {}),
    201,
  );
  const row = await flow.database
    .selectFrom("certificates")
    .select("design_id")
    .where("public_code", "=", certificate.code)
    .executeTakeFirstOrThrow();
  assert.equal(row.design_id, design.id);
  const pdf = await client.get(`/v1/certificates/${certificate.code}/download`);
  assert.equal(pdf.status, 200);
  assert.match(String(pdf.headers.etag), new RegExp(design.id));
  assert.ok(String(pdf.body.raw).startsWith("%PDF-"));

  // The finalised design cannot be deleted; after finalising the built-in
  // one again it can, and its file goes too.
  assert.equal(
    (await admin.delete(`/v1/certificates/designs/${design.id}`)).status,
    409,
  );
  ok(await admin.post("/v1/certificates/designs/builtin/activate", {}));
  ok(await admin.delete(`/v1/certificates/designs/${design.id}`));
  assert.equal(flow.storage.has(key), false);
  items = await designs(admin);
  assert.ok(!items.some((item) => item.id === design.id));
  assert.equal(items.find((item) => item.isActive)?.kind, "builtin");

  // The certificate still downloads, on the built-in design.
  const again = await client.get(
    `/v1/certificates/${certificate.code}/download`,
  );
  assert.equal(again.status, 200);
  assert.match(String(again.headers.etag), /builtin/u);

  // With another signer it is drawn again, not served from a cache.
  ok(await admin.put("/v1/certificates/settings", { signerName: "Asha Rao" }));
  const signed = await client.get(
    `/v1/certificates/${certificate.code}/download`,
  );
  assert.equal(signed.status, 200);
  assert.notEqual(signed.headers.etag, again.headers.etag);
  ok(await admin.put("/v1/certificates/settings", { signerName: "" }));
});

await test("an academy from before the update keeps the old signature and badge until it has its own", async () => {
  const { up: keepLegacyArt } =
    await import("../../../../packages/database/migrations/20261228120000-certificate-legacy-art.ts");
  const migrate = () =>
    keepLegacyArt(flow.database as unknown as Kysely<unknown>);
  const table = "certificate_academy_settings" as const;
  const settings = () =>
    admin
      .get<CertificateAcademySettings>("/v1/certificates/settings")
      .then((response) => ok(response));
  const change = async (body: object) =>
    ok(await admin.put("/v1/certificates/settings", body));
  const image = (kind: string) =>
    admin.get(`/v1/certificates/settings/${kind}/file`);
  const designsService = createCertificateDesignsService({
    database: flow.database,
    storage: flow.storage as never,
  });
  const printed = async () => {
    const { design, version } = await designsService.resolveActive();
    assert.equal(design.kind, "builtin");
    return {
      ...(design as Extract<typeof design, { kind: "builtin" }>),
      version,
    };
  };

  // Set up after the migrations, as every new academy: none, and no way in.
  await flow.database.deleteFrom(table).execute();
  await change({ legacySignature: true, legacyBadge: true });
  assert.equal((await settings()).legacySignature, null);
  assert.equal((await printed()).legacySignature, false);
  assert.equal((await image("signature")).status, 404);

  // Already set up when the migration runs, with nothing saved...
  await flow.database.deleteFrom(table).execute();
  await flow.database
    .updateTable("academy")
    .set({ setup_completed: false })
    .execute();
  await migrate();
  assert.equal(
    await flow.database.selectFrom(table).selectAll().executeTakeFirst(),
    undefined,
    "an academy that is not set up yet is a new one",
  );
  await flow.database
    .updateTable("academy")
    .set({ setup_completed: true })
    .execute();
  await migrate();
  const { thresholdPercent, autoIssue } = await settings();
  assert.deepEqual([thresholdPercent, autoIssue], [95, true]);
  // ...and with settings, which stay.
  await flow.database.deleteFrom(table).execute();
  await change({ thresholdPercent: 80, autoIssue: false });
  await migrate();
  const kept = await settings();
  assert.deepEqual([kept.thresholdPercent, kept.autoIssue], [80, false]);

  const old = await printed();
  assert.deepEqual(
    [old.legacySignature, old.legacyBadge, old.signerName, old.signerTitle],
    [true, true, "Anurag Singh", "Founder & Instructor"],
  );
  assert.equal((await image("signature")).status, 200);

  // A saved signer goes first, and never gets the old one's title.
  await change({ signerName: "Asha Rao" });
  const signed = await printed();
  assert.deepEqual([signed.signerName, signed.signerTitle], ["Asha Rao", ""]);
  await change({ signerName: "" });

  // An uploaded signature never stands over the old signer's name; the badge
  // is on its own.
  const upload = (key: string | null) =>
    flow.database
      .updateTable(table)
      .set({
        signature_key: key,
        signature_content_type: key ? "image/png" : null,
      })
      .execute();
  await upload("protected/certificate-signatures/theirs.png");
  const theirs = await printed();
  assert.deepEqual(
    [theirs.legacySignature, theirs.legacyBadge, theirs.signerName],
    [false, true, ""],
  );
  assert.notEqual(theirs.version, old.version);
  await upload(null);
  assert.equal((await printed()).version, old.version);

  // Turned off without an upload, and on again.
  await change({ legacySignature: false, legacyBadge: false });
  const off = await printed();
  assert.deepEqual(
    [off.legacySignature, off.legacyBadge, off.signerName, off.signerTitle],
    [false, false, "", ""],
  );
  assert.equal((await image("badge")).status, 404);
  await change({ legacySignature: true });
  assert.equal((await printed()).signerName, "Anurag Singh");

  await flow.database.deleteFrom(table).execute();
  // The other flow files' academy is a new one.
  await flow.database
    .updateTable("academy")
    .set({ legacy_brand: null })
    .execute();
});
