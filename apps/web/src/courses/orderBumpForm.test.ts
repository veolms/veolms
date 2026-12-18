// Run: node --test apps/web/src/courses/orderBumpForm.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { formatMoney } from "@veolms/contracts/commerce/money";
import {
  formErrors,
  fromView,
  statsLine,
  toDraftInput,
  type OrderBumpFormState,
} from "./orderBumpForm.ts";

const BUMP_ID = "5f1c1f0e-6a52-4f0b-9a52-0a1d2d3c4b5a";
const MEDIA_ID = "9b2c1f0e-6a52-4f0b-9a52-0a1d2d3c4b5b";

const version = {
  id: "7d1c1f0e-6a52-4f0b-9a52-0a1d2d3c4b5c",
  version: 2,
  bumpType: "course" as const,
  bumpId: BUMP_ID,
  headline: "Add the workbook",
  description: "Worked examples.",
  imageMediaId: MEDIA_ID,
  imageUrl: "https://cdn.example.com/a.png",
  bumpTitle: "Workbook",
  price: 49_900,
  currency: "INR",
  intlPrice: 600,
  intlCurrency: "USD",
  startsAt: "2026-12-20T00:00:00.000Z",
  endsAt: "2026-12-31T00:00:00.000Z",
};

const view = {
  id: "1a1c1f0e-6a52-4f0b-9a52-0a1d2d3c4b5d",
  status: "draft" as const,
  published: null,
  draft: version,
  warnings: [],
  stats: { offered: 0, accepted: 0, takeRatePercent: null, revenue: [] },
};

test("a draft survives the form and back, rupees turned into paise", () => {
  const form = fromView(view);
  assert.equal(form.price, "499");
  assert.deepEqual(toDraftInput(form, "INR", "USD"), {
    bumpType: "course",
    bumpId: BUMP_ID,
    headline: "Add the workbook",
    description: "Worked examples.",
    imageMediaId: MEDIA_ID,
    price: 49_900,
    currency: "INR",
    intlPrice: 600,
    intlCurrency: "USD",
    startsAt: "2026-12-20T00:00:00.000Z",
    endsAt: "2026-12-31T00:00:00.000Z",
  });
});

test("no offer gives an empty form; no international price stays null", () => {
  const form = fromView(null);
  assert.equal(form.headline, "");
  const input = toDraftInput({ ...form, price: "10" }, "INR", null);
  assert.equal(input.intlPrice, null);
  assert.equal(input.intlCurrency, null);
  assert.equal(input.startsAt, null);
  assert.equal(input.imageMediaId, null);
});

const ok: OrderBumpFormState = {
  ...fromView(view),
};

test("formErrors passes a good form", () => {
  assert.deepEqual(formErrors(ok), {});
});

test("formErrors flags what the server would refuse", () => {
  assert.ok(formErrors({ ...ok, headline: " " }).headline);
  assert.ok(formErrors({ ...ok, headline: "x".repeat(81) }).headline);
  assert.equal(
    formErrors({ ...ok, headline: "x".repeat(80) }).headline,
    undefined,
  );
  assert.ok(formErrors({ ...ok, description: "x".repeat(401) }).description);
  assert.ok(formErrors({ ...ok, price: "0" }).price);
  assert.ok(formErrors({ ...ok, price: "" }).price);
  assert.ok(formErrors({ ...ok, intlPrice: "0" }).intlPrice);
  assert.ok(formErrors({ ...ok, bumpId: "" }).bumpId);
  const same = "2026-12-20T00:00:00.000Z";
  assert.ok(formErrors({ ...ok, startsAt: same, endsAt: same }).endsAt);
  assert.ok(
    formErrors({ ...ok, startsAt: same, endsAt: "2026-12-19T00:00:00.000Z" })
      .endsAt,
  );
});

test("statsLine reads offered, added, rate and revenue", () => {
  assert.equal(
    statsLine(
      {
        offered: 312,
        accepted: 71,
        takeRatePercent: 22.8,
        revenue: [{ currency: "INR", amount: 3_542_900, refunded: 0 }],
      },
      formatMoney,
    ),
    "Offered 312 · Added 71 (22.8%) · ₹35,429",
  );
});

test("statsLine prefers rupees and stops short when nothing was offered", () => {
  assert.equal(
    statsLine(
      { offered: 0, accepted: 0, takeRatePercent: null, revenue: [] },
      formatMoney,
    ),
    "Offered 0 · Added 0",
  );
  assert.equal(
    statsLine(
      {
        offered: 10,
        accepted: 2,
        takeRatePercent: 20,
        revenue: [
          { currency: "USD", amount: 1_000, refunded: 0 },
          { currency: "INR", amount: 100_000, refunded: 0 },
        ],
      },
      formatMoney,
    ),
    "Offered 10 · Added 2 (20%) · ₹1,000",
  );
});

test("an international price takes cents; a domestic one stays whole", () => {
  const form = { ...fromView(view), intlPrice: "4.99" };
  assert.equal(formErrors(form).intlPrice, undefined);
  assert.equal(toDraftInput(form, "INR", "USD").intlPrice, 499);
  assert.ok(formErrors({ ...form, intlPrice: "4.999" }).intlPrice);
  assert.ok(formErrors({ ...form, intlPrice: "1e3" }).intlPrice);
  assert.ok(formErrors({ ...form, price: "4.99" }).price);
  assert.ok(formErrors({ ...form, price: "0x10" }).price);
});

test("a fractional international price round-trips and can be saved again", () => {
  const fractional = {
    ...view,
    draft: { ...version, intlPrice: 499 },
  };
  const form = fromView(fractional);
  assert.equal(form.intlPrice, "4.99");
  assert.deepEqual(formErrors(form), {});
  assert.equal(toDraftInput(form, "INR", "USD").intlPrice, 499);
});

test("statsLine notes refunded add-on revenue", () => {
  assert.equal(
    statsLine(
      {
        offered: 10,
        accepted: 2,
        takeRatePercent: 20,
        revenue: [{ currency: "INR", amount: 100_000, refunded: 50_000 }],
      },
      formatMoney,
    ),
    "Offered 10 · Added 2 (20%) · ₹1,000 (₹500 refunded)",
  );
});
