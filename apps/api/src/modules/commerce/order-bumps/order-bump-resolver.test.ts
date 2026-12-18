import assert from "node:assert/strict";
import { test } from "node:test";

import { type BumpFacts, bumpEligibility } from "./order-bump-resolver.ts";

const base = (): BumpFacts => ({
  offer: {
    offerId: "offer-1",
    status: "published",
    versionId: "version-1",
    bumpType: "course",
    bumpId: "course-2",
    headline: "Add this",
    description: "More",
    imageStorageKey: null,
    priceAmount: 49_900,
    currency: "INR",
    intlPriceAmount: 900,
    intlCurrency: "USD",
    startsAt: null,
    endsAt: null,
  },
  now: new Date("2026-06-01T00:00:00Z"),
  primaryUnitPrice: 2_000,
  pricingTotal: 2_000,
  pricingCurrency: "INR",
  amountUnit: "major",
  onSale: true,
  owned: false,
  partialRefunds: true,
  imageUrl: null,
});

const intl = (): BumpFacts => ({
  ...base(),
  pricingCurrency: "USD",
  amountUnit: "minor",
  primaryUnitPrice: 5_000,
  pricingTotal: 5_000,
});

test("a domestic offer resolves with its price in major units", () => {
  assert.equal(bumpEligibility(base())?.price, 499);
});

test("an international offer resolves with its price in minor units", () => {
  const bump = bumpEligibility(intl());
  assert.equal(bump?.price, 900);
  assert.equal(bump?.amountUnit, "minor");
  assert.equal(bump?.currency, "USD");
});

test("a paused offer does not resolve", () => {
  const facts = base();
  facts.offer.status = "paused";
  assert.equal(bumpEligibility(facts), null);
});

test("an offer before its start does not resolve", () => {
  const facts = base();
  facts.offer.startsAt = "2026-06-02T00:00:00Z";
  assert.equal(bumpEligibility(facts), null);
});

test("an offer resolves from its start and not at its end", () => {
  const facts = base();
  facts.offer.startsAt = "2026-06-01T00:00:00Z";
  facts.offer.endsAt = "2026-06-02T00:00:00Z";
  assert.notEqual(bumpEligibility(facts), null);
  facts.now = new Date("2026-06-02T00:00:00Z");
  assert.equal(bumpEligibility(facts), null);
});

test("an owned bump does not resolve", () => {
  assert.equal(bumpEligibility({ ...base(), owned: true }), null);
});

test("a bump product that is not on sale does not resolve", () => {
  assert.equal(bumpEligibility({ ...base(), onSale: false }), null);
});

test("an international buyer with no international price gets nothing", () => {
  const facts = intl();
  facts.offer.intlPriceAmount = null;
  facts.offer.intlCurrency = null;
  assert.equal(bumpEligibility(facts), null);
});

test("a currency that differs from the pricing's does not resolve", () => {
  assert.equal(bumpEligibility({ ...base(), pricingCurrency: "EUR" }), null);
});

test("a gateway without partial refunds gets nothing", () => {
  assert.equal(bumpEligibility({ ...base(), partialRefunds: false }), null);
});

test("a free primary line gets nothing", () => {
  assert.equal(bumpEligibility({ ...base(), primaryUnitPrice: 0 }), null);
});

test("a total under the minimum card payment gets nothing", () => {
  const facts = intl();
  facts.primaryUnitPrice = 1;
  facts.pricingTotal = 0;
  facts.offer.intlPriceAmount = 10;
  assert.equal(bumpEligibility(facts), null);
});
