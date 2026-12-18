/**
 * Helpers shared by the order bump flows (34 and 36): switch the feature on,
 * publish an add-on offer, make a bundle.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { cacheTags, invalidateCache } from "@veolms/api-core";
import { sql } from "kysely";

import type { FlowApp, FlowClient } from "./flow-app.ts";

/** Switches the order bump on for the academy and clears the cached flags. */
export async function enableOrderBumps(flow: FlowApp): Promise<void> {
  await sql`
    update features set enabled = true where feature_key = 'order_bump'
  `.execute(flow.database);
  invalidateCache([cacheTags.rbac]);
}

export interface PublishBumpInput {
  parentType: "course" | "bundle";
  parentId: string;
  bumpType: "course" | "bundle";
  bumpId: string;
  /** In rupees, as an owner types it (the offer is saved in paise). */
  price: number;
  /** International price in minor units (cents). */
  intlPrice?: number;
  intlCurrency?: string;
  startsAt?: string;
  endsAt?: string;
}

/** Saves the draft and publishes it; returns the offer and its new version. */
export async function publishBump(
  admin: FlowClient,
  input: PublishBumpInput,
): Promise<{ offerId: string; versionId: string }> {
  const saved = await admin.put<{ id: string }>(
    `/v1/order-bumps/by-parent/${input.parentType}/${input.parentId}/draft`,
    {
      bumpType: input.bumpType,
      bumpId: input.bumpId,
      headline: "Add this",
      description: "",
      imageMediaId: null,
      price: input.price * 100,
      currency: "INR",
      intlPrice: input.intlPrice ?? null,
      intlCurrency: input.intlPrice ? (input.intlCurrency ?? "USD") : null,
      startsAt: input.startsAt ?? null,
      endsAt: input.endsAt ?? null,
    },
  );
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const offerId = saved.body.data!.id;
  const published = await admin.post<{ published: { id: string } }>(
    `/v1/order-bumps/${offerId}/publish`,
  );
  assert.equal(published.status, 200, JSON.stringify(published.body));
  return { offerId, versionId: published.body.data!.published.id };
}

/** Creates a published bundle of courses at a price in rupees. */
export function makeBundle(
  admin: FlowClient,
  input: { title: string; price: number; courseIds: string[] },
) {
  return admin.post<{ id: string }>("/v1/bundles", {
    slug: `flow-bundle-${randomUUID().slice(0, 8)}`,
    title: input.title,
    status: "published",
    price: input.price,
    courseIds: input.courseIds,
  });
}
