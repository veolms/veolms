/**
 * What staff type or pick in Marketing is kept on the computer until the
 * server has it: a new campaign, changes to a WhatsApp template Meta has
 * already approved, and a picture whose upload did not finish.
 *
 * Meta and the file storage are stood in for: their answers are given here.
 */
import type { WhatsAppTemplateDetail } from "@veolms/contracts";
import type { Page, Route } from "@playwright/test";

import { WEB_URL } from "./support/ports";
import { expect, test } from "./support/test";

const RESTORED = "Your unsaved changes are back.";

const answer = (route: Route, json: unknown) =>
  route.fulfill({
    json,
    headers: {
      "Access-Control-Allow-Origin": WEB_URL,
      "Access-Control-Allow-Credentials": "true",
    },
  });

const TEMPLATE_ID = "0b0f7d3a-6a43-4a7e-9a52-5b5b6f0c1d2e";

const approved: WhatsAppTemplateDetail = {
  id: TEMPLATE_ID,
  name: "course_reminder",
  language: "en",
  category: "utility",
  kind: "standard",
  status: "approved",
  quality: "unknown",
  rejectionReason: null,
  statusDetail: null,
  locked: false,
  editable: true,
  excerpt: "Your class starts soon.",
  updatedAt: "2026-01-01T00:00:00.000Z",
  deletedAt: null,
  sent: 0,
  read: 0,
  metaTemplateId: "1",
  draft: {
    name: "course_reminder",
    language: "en",
    category: "utility",
    kind: "standard",
    parameterFormat: "positional",
    header: { type: "none" },
    body: "Your class starts soon.",
    samples: {},
    footer: "See you there",
    buttons: [],
    offer: null,
    cards: [],
    authentication: null,
    validitySeconds: null,
  },
  editsLeft: { today: 1, month: 10 },
  inUse: 0,
  components: [],
  headerMediaUrl: null,
  submittedAt: null,
  lastSyncedAt: null,
  createdAt: "2026-01-01T00:00:00.000Z",
};

const campaignName = (page: Page) =>
  page.getByRole("textbox", { name: /^Name/u });

test("a new campaign survives a reload until it is started over", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  await page.goto("/marketing/new?channel=email");
  await campaignName(page).fill("Winter offer");

  await page.reload();
  await expect(campaignName(page)).toHaveValue("Winter offer");
  await expect(page.getByText(RESTORED)).toBeVisible();

  await page.getByRole("button", { name: "Start over" }).click();
  await expect(campaignName(page)).toHaveValue("");
  await page.reload();
  await expect(campaignName(page)).toHaveValue("");
  await expect(page.getByText(RESTORED)).toHaveCount(0);
});

test("changes to an approved template survive a reload", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  await page.route(`**/marketing/whatsapp/templates/${TEMPLATE_ID}`, (route) =>
    answer(route, approved),
  );
  await page.goto(`/marketing/whatsapp/templates/${TEMPLATE_ID}?edit`);
  const footer = page.getByRole("textbox", { name: /^Footer/u });
  await expect(footer).toHaveValue("See you there");
  await footer.fill("Bring a notebook");
  await expect(
    page.getByText("Kept on this device until you submit"),
  ).toBeVisible();

  await page.reload();
  await expect(footer).toHaveValue("Bring a notebook");
  await expect(page.getByText(RESTORED)).toBeVisible();

  await page.getByRole("button", { name: "Start over" }).click();
  await expect(footer).toHaveValue("See you there");
  await page.reload();
  await expect(footer).toHaveValue("See you there");
  await expect(page.getByText(RESTORED)).toHaveCount(0);
});

test("a picture whose upload failed is uploaded after a reload", async ({
  page,
  academy,
}) => {
  const picture = "https://cdn.example.test/kept.png";
  let storageUp = false;
  await page.route("**/marketing/images/presign", (route) =>
    storageUp
      ? answer(route, {
          uploadId: "upload-1",
          uploadUrl: "https://uploads.example.test/kept",
        })
      : route.abort(),
  );
  await page.route("https://uploads.example.test/**", (route) =>
    answer(route, {}),
  );
  await page.route("**/marketing/images/complete", (route) =>
    answer(route, { url: picture }),
  );

  await academy.signInAsAdmin();
  await page.goto("/marketing/new?channel=email");
  await campaignName(page).fill("Picture offer");
  await page.getByRole("button", { name: "Next" }).click();
  await expect(
    page.getByRole("heading", { name: "Choose a template" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByRole("button", { name: "Add a block", exact: true }).click();
  await page.getByRole("button", { name: /^Image/u }).click();
  await page.getByRole("button", { name: "Upload image" }).waitFor();
  await page.locator('input[type="file"]').setInputFiles({
    name: "banner.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpWwAAAAABJRU5ErkJggg==",
      "base64",
    ),
  });
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();

  storageUp = true;
  const saved = page.waitForRequest(
    (request) =>
      request.method() === "PATCH" &&
      (request.postData() ?? "").includes(picture),
  );
  await page.reload();
  await saved;
  await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(0);

  // The campaign was made, so nothing of it is brought back here.
  await page.goto("/marketing/new?channel=email");
  await expect(campaignName(page)).toHaveValue("");
  await expect(page.getByText(RESTORED)).toHaveCount(0);
});

test("a reload on a new template opens the draft that was made", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  await page.goto("/marketing/whatsapp/templates/new");
  await page.getByRole("button", { name: "Next", exact: true }).click();
  const footer = page.getByRole("textbox", { name: /^Footer/u });
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() !== "GET" &&
      (response.request().postData() ?? "").includes("Bring a notebook") &&
      response.ok(),
  );
  // The draft is made with the first thing typed.
  await footer.fill("Bring a notebook");
  await saved;
  await expect(page).toHaveURL(/[?&]draft=/u);

  await page.reload();
  await expect(footer).toHaveValue("Bring a notebook");
  await expect(page).toHaveURL(/[?&]draft=/u);
});
