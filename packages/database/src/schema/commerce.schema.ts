import type { Generated } from "kysely";
import type { Json } from "./json.schema.ts";

export type BundleStatus = "draft" | "published" | "archived";
export type CartItemType = "course" | "bundle";
export type OrderItemType = "course" | "bundle" | "quiz" | "workshop";
export type CouponDiscountType = "percentage" | "fixed";
export type OrderStatus =
  | "pending"
  | "payment_processing"
  | "paid"
  | "payment_failed"
  | "cancelled"
  | "expired"
  | "partially_refunded"
  | "refunded";
export type PaymentStatus =
  "initiated" | "processing" | "captured" | "failed" | "refunded";
export type PaymentAttemptStatus =
  "initiated" | "processing" | "captured" | "failed";
export type RefundStatus = "pending" | "processed" | "failed";
export type EnrollmentStatus = "active" | "suspended" | "revoked" | "expired";
export type EnrollmentSource =
  | "direct_purchase"
  | "bundle_purchase"
  | "free_grant"
  | "admin_grant"
  | "linked_course";

export interface CourseBundleTable {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  thumbnail_media_id: string | null;
  status: BundleStatus;
  price: number;
  currency: string;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  deleted_at: Date | null;
}

export interface CourseBundleItemTable {
  id: string;
  bundle_id: string;
  course_id: string;
  created_at: Generated<Date>;
}

export interface CartTable {
  id: string;
  user_id: string;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface CartItemTable {
  id: string;
  cart_id: string;
  item_type: CartItemType;
  course_id: string | null;
  bundle_id: string | null;
  created_at: Generated<Date>;
}

export interface CouponTable {
  id: string;
  code: string;
  description: string | null;
  discount_type: CouponDiscountType;
  discount_value: number;
  max_discount_amount: number | null;
  min_order_amount: Generated<number>;
  starts_at: Date;
  expires_at: Date;
  global_usage_limit: number | null;
  per_user_limit: Generated<number>;
  is_active: Generated<boolean>;
  restricted_course_ids: string[] | null;
  restricted_bundle_ids: string[] | null;
  /** Null for coupons that predate ownership; those are admin-managed. */
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export type CouponDiscountRuleTarget = "course" | "bundle";

/** A course's or bundle's own discount under a coupon. */
export interface CouponDiscountRuleTable {
  id: string;
  coupon_id: string;
  target_type: CouponDiscountRuleTarget;
  target_id: string;
  discount_type: CouponDiscountType;
  discount_value: number;
  max_discount_amount: number | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface CouponRedemptionTable {
  id: string;
  coupon_id: string;
  user_id: string;
  order_id: string;
  discount_amount: number;
  created_at: Generated<Date>;
}

export interface OrderTable {
  id: string;
  order_number: string;
  user_id: string;
  status: OrderStatus;
  currency: string;
  /**
   * ISO 3166-1 alpha-2 country code from checkout (Cloudflare's country
   * header), or backfilled from buyer session/phone/INR history; null when
   * unknown.
   */
  country: Generated<string | null>;
  subtotal_amount: number;
  discount_amount: Generated<number>;
  tax_amount: Generated<number>;
  total_amount: number;
  /** Creator earnings after commission, in smallest currency units (paise). */
  after_commission_amount: number | null;
  /**
   * For an order paid in another currency: what the gateway settles it for
   * in `settlement_currency` (Razorpay: INR), in minor units. Null for an
   * order paid in the settlement currency itself.
   */
  settlement_amount: number | null;
  settlement_currency: string | null;
  /** The settlement is at the day's rate: the gateway has not paid out yet. */
  settlement_estimated: Generated<boolean>;
  /** When the gateway was last asked what the sale earned. */
  settlement_checked_at: Generated<Date | null>;
  coupon_id: string | null;
  /** Set together, on an order that pays EMIs `emi_from`..`emi_to`. */
  emi_plan_id: Generated<string | null>;
  emi_from: Generated<number | null>;
  emi_to: Generated<number | null>;
  idempotency_key: string | null;
  expires_at: Date;
  paid_at: Date | null;
  /**
   * "<prefix>/<year>/<running number>", issued once when the order is paid
   * (see `assignInvoiceNumber`). Null for an order never paid.
   */
  invoice_number: string | null;
  /**
   * Where the invoice PDF is kept in object storage, once it has been made
   * (shortly after payment, or on the first download). Null until then.
   */
  invoice_pdf_key: string | null;
  gstin: string | null;
  cgst_amount: Generated<number>;
  sgst_amount: Generated<number>;
  igst_amount: Generated<number>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** The last invoice number issued in each calendar year (India time). */
export interface InvoiceNumberCounterTable {
  year: number;
  last_number: number;
}

export interface OrderItemTable {
  id: string;
  order_id: string;
  item_type: OrderItemType;
  course_id: string | null;
  bundle_id: string | null;
  quiz_pricing_id: string | null;
  workshop_id: string | null;
  title_snapshot: string;
  unit_price: number;
  discount_amount: Generated<number>;
  tax_amount: Generated<number>;
  final_amount: number;
  /**
   * What of `unit_price` the buyer added of their own will, in minor units.
   * Null on lines written before it was kept.
   */
  voluntary_amount: Generated<number | null>;
  /**
   * On an upgrade from part of a course, the order lines whose price was
   * taken off. Null on any other line, and on upgrades written before it
   * was kept.
   */
  credited_order_item_ids: Generated<string[] | null>;
  hsn_sac_code: string | null;
  tax_rate_percent: Generated<number>;
  cgst_amount: Generated<number>;
  sgst_amount: Generated<number>;
  igst_amount: Generated<number>;
  created_at: Generated<Date>;
}

/**
 * Which courses an order item granted when its order was fulfilled: one row
 * for a course item, one per course for a bundle item (its contents at that
 * moment). Append-only. See the migration that creates it for what is and is
 * not filled in for orders paid before it existed.
 */
export interface OrderItemCourseTable {
  id: Generated<string>;
  order_item_id: string;
  order_id: string;
  user_id: string;
  course_id: string;
  granted_at: Generated<Date>;
}

export interface PaymentTable {
  id: string;
  order_id: string;
  gateway_provider: string;
  gateway_order_id: string;
  gateway_payment_id: string | null;
  gateway_key_id: string | null;
  amount: number;
  currency: string;
  status: PaymentStatus;
  payment_method: Json | null;
  error_code: string | null;
  error_description: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface PaymentAttemptTable {
  id: string;
  payment_id: string;
  gateway_payment_id: string | null;
  attempt_number: number;
  status: PaymentAttemptStatus;
  error_code: string | null;
  error_description: string | null;
  raw_payload: Json | null;
  created_at: Generated<Date>;
}

export interface RefundTable {
  id: string;
  order_id: string;
  order_item_id: string | null;
  payment_id: string;
  gateway_refund_id: string | null;
  amount: number;
  currency: string;
  reason: string | null;
  status: RefundStatus;
  created_by: string | null;
  idempotency_key: string | null;
  /**
   * Admin's choice to keep the learner's access despite the refund. Persisted
   * so the async paths (gateway webhook, reconciliation worker) that finish a
   * refund later can honor it — they have no request context.
   */
  preserve_access: Generated<boolean>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface AccessGrantTable {
  id: string;
  user_id: string;
  course_id: string;
  order_id: string | null;
  status: "active" | "suspended" | "revoked" | "expired";
  source:
    | "purchase"
    | "bundle_purchase"
    | "free_grant"
    | "admin_grant"
    | "linked_course"
    | "emi";
  valid_from: Generated<Date>;
  valid_until: Date | null;
  /**
   * On a `linked_course` or `emi` grant, the sections it opens; null for
   * every section. Ignored on a grant of any other source.
   */
  section_ids: string[] | null;
  /**
   * Staff extended this access (Students → Extend validity): it lasts at
   * least until `extended_until`, or for life. Kept apart from
   * `valid_until` so a linked course's sync, which works the end out from
   * the courses linking it, does not undo the extension.
   */
  extended_until: Date | null;
  extended_lifetime: Generated<boolean>;
  extended_at: Date | null;
  extended_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface EnrollmentTable {
  id: string;
  user_id: string;
  course_id: string;
  order_id: string | null;
  status: EnrollmentStatus;
  source: EnrollmentSource;
  access_starts_at: Generated<Date>;
  access_expires_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** Bought access as it was before a waiting refund held it. */
export interface RefundHeldAccessTable {
  order_id: string;
  course_id: string;
  user_id: string;
  source: AccessGrantTable["source"];
  valid_from: Date;
  valid_until: Date | null;
  /** The grant's own, to tell an extension made while the refund waits. */
  extended_at: Date | null;
  /** Null when the grant had no enrollment. */
  enrollment_source: EnrollmentSource | null;
  access_starts_at: Date | null;
  access_expires_at: Date | null;
  /** Staff took the course away while the refund waits: not given back. */
  taken_away_at: Date | null;
  created_at: Generated<Date>;
}

export interface CreatorPaymentConfigTable {
  id: string;
  creator_id: string;
  provider: string;
  encrypted_key_id: string;
  encrypted_key_secret: string;
  encrypted_webhook_secret: string | null;
  is_active: Generated<boolean>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export type RefundRequestStatus =
  "pending" | "approved" | "rejected" | "cancelled";

export interface RefundRequestTable {
  id: string;
  order_id: string;
  user_id: string;
  reason: string;
  status: Generated<RefundRequestStatus>;
  admin_notes: string | null;
  resolved_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export type ManualPaymentStatus =
  "pending" | "verified" | "rejected" | "withdrawn";

export interface ManualPaymentRequestTable {
  id: string;
  order_id: string;
  user_id: string;
  payment_method: string;
  transaction_reference: string;
  proof_media_id: string | null;
  status: Generated<ManualPaymentStatus>;
  admin_notes: string | null;
  verified_by: string | null;
  verified_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface CreditNoteTable {
  id: string;
  credit_note_number: string;
  refund_id: string;
  order_id: string;
  user_id: string;
  total_refund_amount: number;
  tax_adjustment_amount: Generated<number>;
  created_at: Generated<Date>;
}

export interface EmiPlanTable {
  id: string;
  user_id: string;
  course_id: string;
  total_amount: number;
  currency: string;
  /** The end of a fixed-time course's access; null for lifetime. */
  access_until: Date | null;
  /** When EMI 1 was paid. A plan without it was never begun. */
  started_at: Date | null;
  created_at: Generated<Date>;
}

export interface EmiPlanPartTable {
  plan_id: string;
  number: number;
  amount: number;
  /** A `date`: read it as text (`::text`). */
  due_on: string;
  section_ids: string[];
  paid_order_id: string | null;
  reminded_on: string | null;
}
