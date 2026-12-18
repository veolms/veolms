import type { Generated } from "kysely";

export type OrderBumpParentType = "course" | "bundle";
export type OrderBumpOfferStatus =
  "draft" | "published" | "paused" | "archived";
export type OrderBumpAuditAction =
  "create" | "edit" | "publish" | "pause" | "resume" | "archive";

/**
 * The add-on offered at checkout on one course or bundle (migration
 * 20261217100000-order-bumps.ts). Exactly one parent id is set.
 */
export interface OrderBumpOfferTable {
  id: Generated<string>;
  parent_type: OrderBumpParentType;
  parent_course_id: string | null;
  parent_bundle_id: string | null;
  status: Generated<OrderBumpOfferStatus>;
  current_version_id: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/**
 * What the learner is shown and charged. Unpublished (`published_at` null)
 * is the one editable draft; a paid order points at the version it bought.
 */
export interface OrderBumpOfferVersionTable {
  id: Generated<string>;
  offer_id: string;
  version: number;
  bump_type: OrderBumpParentType;
  bump_course_id: string | null;
  bump_bundle_id: string | null;
  headline: string;
  description: Generated<string>;
  image_media_id: string | null;
  /** Minor units, a whole multiple of the currency's major unit. */
  price_amount: number;
  currency: string;
  /** International price in minor units; set together with its currency. */
  intl_price_amount: number | null;
  intl_currency: string | null;
  starts_at: Date | null;
  ends_at: Date | null;
  published_by: string | null;
  published_at: Date | null;
  created_at: Generated<Date>;
}

export interface OrderBumpAuditTable {
  id: Generated<string>;
  offer_id: string;
  version_id: string | null;
  actor_user_id: string | null;
  action: OrderBumpAuditAction;
  created_at: Generated<Date>;
}
