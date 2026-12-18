import type {
  OrderBumpAuditAction,
  OrderBumpOfferStatus,
  OrderBumpParentType,
} from "@veolms/database";
import { sql } from "kysely";
import { httpError } from "../../../lib/errors.ts";
import type { Executor } from "../shared/repository.types.ts";
import { countedRefunds } from "../refunds/refund.repository.ts";

/** The cache tag of the offer on one parent: cleared on every change to it. */
export function orderBumpTag(
  parentType: OrderBumpParentType,
  parentId: string,
): string {
  return `order-bump:${parentType}:${parentId}`;
}

const versionConflict = () =>
  httpError(
    409,
    "CONFLICT",
    "The offer was changed by someone else. Reload and try again.",
  );

export interface VersionValues {
  bump_type: OrderBumpParentType;
  bump_course_id: string | null;
  bump_bundle_id: string | null;
  headline: string;
  description: string;
  image_media_id: string | null;
  price_amount: number;
  currency: string;
  intl_price_amount: number | null;
  intl_currency: string | null;
  starts_at: Date | null;
  ends_at: Date | null;
}

/** `lock` takes the row for the rest of the transaction. */
export async function findOfferById(
  database: Executor,
  offerId: string,
  lock = false,
) {
  const query = database
    .selectFrom("order_bump_offers")
    .selectAll()
    .where("id", "=", offerId);
  return await (lock ? query.forUpdate() : query).executeTakeFirst();
}

/** Serialises writers of one parent's offer (the first save creates it). */
export async function lockParent(
  database: Executor,
  parentType: OrderBumpParentType,
  parentId: string,
) {
  const query =
    parentType === "course"
      ? database.selectFrom("courses").select("id").where("id", "=", parentId)
      : database
          .selectFrom("course_bundles")
          .select("id")
          .where("id", "=", parentId);
  await query.forNoKeyUpdate().execute();
}

/** The offer on a parent that is not archived (at most one exists). */
export async function findLiveOfferByParent(
  database: Executor,
  parentType: OrderBumpParentType,
  parentId: string,
  lock = false,
) {
  const query = database
    .selectFrom("order_bump_offers")
    .selectAll()
    .where("status", "<>", "archived")
    .where(
      parentType === "course" ? "parent_course_id" : "parent_bundle_id",
      "=",
      parentId,
    );
  return await (lock ? query.forUpdate() : query).executeTakeFirst();
}

export async function insertOffer(
  database: Executor,
  values: {
    parentType: OrderBumpParentType;
    parentId: string;
    createdBy: string | null;
  },
) {
  return await database
    .insertInto("order_bump_offers")
    .values({
      parent_type: values.parentType,
      parent_course_id: values.parentType === "course" ? values.parentId : null,
      parent_bundle_id: values.parentType === "bundle" ? values.parentId : null,
      created_by: values.createdBy,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
}

export async function updateOffer(
  database: Executor,
  offerId: string,
  values: {
    status?: OrderBumpOfferStatus;
    current_version_id?: string | null;
  },
) {
  await database
    .updateTable("order_bump_offers")
    .set({ ...values, updated_at: new Date() })
    .where("id", "=", offerId)
    .execute();
}

export async function findVersionById(database: Executor, versionId: string) {
  return await database
    .selectFrom("order_bump_offer_versions")
    .selectAll()
    .where("id", "=", versionId)
    .executeTakeFirst();
}

/** The one editable version: not yet published. */
export async function findDraftVersion(database: Executor, offerId: string) {
  return await database
    .selectFrom("order_bump_offer_versions")
    .selectAll()
    .where("offer_id", "=", offerId)
    .where("published_at", "is", null)
    .executeTakeFirst();
}

async function maxVersion(database: Executor, offerId: string) {
  const row = await database
    .selectFrom("order_bump_offer_versions")
    .select((eb) => eb.fn.max("version").as("version"))
    .where("offer_id", "=", offerId)
    .where("published_at", "is not", null)
    .executeTakeFirst();
  return Number(row?.version ?? 0);
}

/** Writes the offer's draft: updates the unpublished version, or starts one. */
export async function upsertDraftVersion(
  database: Executor,
  offerId: string,
  values: VersionValues,
) {
  const draft = await findDraftVersion(database, offerId);
  if (draft) {
    // Never rewrite a version that was published: orders point at it.
    const updated = await database
      .updateTable("order_bump_offer_versions")
      .set(values)
      .where("id", "=", draft.id)
      .where("published_at", "is", null)
      .returningAll()
      .executeTakeFirst();
    if (!updated) throw versionConflict();
    return updated;
  }
  return await database
    .insertInto("order_bump_offer_versions")
    .values({
      offer_id: offerId,
      version: (await maxVersion(database, offerId)) + 1,
      ...values,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
}

/** Makes the draft the next numbered, published version. */
export async function publishVersion(
  database: Executor,
  draftId: string,
  offerId: string,
  publishedBy: string | null,
) {
  const published = await database
    .updateTable("order_bump_offer_versions")
    .set({
      version: (await maxVersion(database, offerId)) + 1,
      published_at: new Date(),
      published_by: publishedBy,
    })
    .where("id", "=", draftId)
    .where("published_at", "is", null)
    .returningAll()
    .executeTakeFirst();
  if (!published) throw versionConflict();
  return published;
}

export async function insertAudit(
  database: Executor,
  values: {
    offerId: string;
    versionId: string | null;
    actorUserId: string | null;
    action: OrderBumpAuditAction;
  },
) {
  await database
    .insertInto("order_bump_audit")
    .values({
      offer_id: values.offerId,
      version_id: values.versionId,
      actor_user_id: values.actorUserId,
      action: values.action,
      // Rows of one transaction must still sort in the order they were made.
      created_at: sql<Date>`clock_timestamp()`,
    })
    .execute();
}

export async function listAuditActions(database: Executor, offerId: string) {
  const rows = await database
    .selectFrom("order_bump_audit")
    .select("action")
    .where("offer_id", "=", offerId)
    .orderBy("created_at", "asc")
    .orderBy("id", "asc")
    .execute();
  return rows.map((row) => row.action);
}

// --- What the offer points at ---

export async function findParentCourse(database: Executor, courseId: string) {
  return await database
    .selectFrom("courses")
    .leftJoin("course_pricing", "course_pricing.course_id", "courses.id")
    .select([
      "courses.id",
      "courses.title",
      "courses.status",
      "course_pricing.pricing_type",
      "course_pricing.price",
      "course_pricing.sale_price",
      "course_pricing.currency",
      "course_pricing.international_currency",
      "course_pricing.international_sale_price_minor",
    ])
    .where("courses.id", "=", courseId)
    .where("courses.deleted_at", "is", null)
    .executeTakeFirst();
}

export async function findParentBundle(database: Executor, bundleId: string) {
  return await database
    .selectFrom("course_bundles")
    .select(["id", "title", "status", "price", "currency"])
    .where("id", "=", bundleId)
    .where("deleted_at", "is", null)
    .executeTakeFirst();
}

export async function listBundleCourseIds(
  database: Executor,
  bundleId: string,
) {
  const rows = await database
    .selectFrom("course_bundle_items")
    .select("course_id")
    .where("bundle_id", "=", bundleId)
    .execute();
  return rows.map((row) => row.course_id);
}

export async function findMediaStorageKey(database: Executor, mediaId: string) {
  const row = await database
    .selectFrom("media_assets")
    .select("storage_key")
    .where("id", "=", mediaId)
    .executeTakeFirst();
  return row?.storage_key ?? null;
}

// --- Report ---

const PAID_STATUSES = ["paid", "partially_refunded"] as const;

/**
 * How the offer did, counting paid and partially refunded orders only.
 * Refunds on a line count as the line refund total does (processed and
 * pending, not surplus-payment ones).
 */
export async function loadOfferStats(database: Executor, offerId: string) {
  const versionIds = database
    .selectFrom("order_bump_offer_versions")
    .select("id")
    .where("offer_id", "=", offerId);

  const offered = await database
    .selectFrom("orders")
    .select((eb) => eb.fn.countAll<string>().as("count"))
    .where("offered_bump_version_id", "in", versionIds)
    .where("status", "in", [...PAID_STATUSES])
    .executeTakeFirstOrThrow();

  const bumpVersionIds = database
    .selectFrom("order_bump_offer_versions")
    .select("id")
    .where("offer_id", "=", offerId);

  const lines = await database
    .selectFrom("order_items as oi")
    .innerJoin("orders as o", "o.id", "oi.order_id")
    .select((eb) => [
      "o.currency",
      eb.fn.countAll<string>().as("accepted"),
      eb.fn.sum<string>("oi.final_amount").as("amount"),
    ])
    .where("oi.line_role", "=", "bump")
    .where("oi.bump_offer_version_id", "in", bumpVersionIds)
    .where("o.status", "in", [...PAID_STATUSES])
    .groupBy("o.currency")
    .orderBy("o.currency")
    .execute();

  const refunds = await countedRefunds(database)
    .innerJoin("order_items as oi", "oi.id", "r.order_item_id")
    .innerJoin("orders as o", "o.id", "oi.order_id")
    .select((eb) => [
      "o.currency",
      eb.fn.sum<string>("r.amount").as("refunded"),
    ])
    .where("oi.line_role", "=", "bump")
    .where("oi.bump_offer_version_id", "in", bumpVersionIds)
    .where("o.status", "in", [...PAID_STATUSES])
    .groupBy("o.currency")
    .execute();
  const refundedBy = new Map(
    refunds.map((row) => [row.currency, Number(row.refunded)]),
  );

  return {
    offered: Number(offered.count),
    revenue: lines.map((row) => ({
      currency: row.currency,
      accepted: Number(row.accepted),
      amount: Number(row.amount),
      refunded: refundedBy.get(row.currency) ?? 0,
    })),
  };
}
