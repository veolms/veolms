import type { Kysely } from "kysely";
import type { Database } from "@veolms/database";
import type {
  Coupon,
  CouponDiscountRule,
  CouponListItem,
  CouponListResponse,
  CouponSort,
  CreateCouponRequest,
  ListCouponsQuery,
  UpdateCouponRequest,
} from "@veolms/contracts";
import { matchesFuzzyText } from "@veolms/contracts";
import { AppError } from "../../../lib/errors.ts";
import { isCursorUuid } from "../../../lib/keyset.ts";
import {
  createAuthorizationService,
  hasAcademyPermission,
} from "../../authorization/index.ts";
import {
  listPublishedCoursePrices,
  type CourseService,
} from "../../courses/index.ts";
import { isUniqueViolation } from "../shared/db-errors.ts";
import * as couponRepo from "./coupon.repository.ts";
import {
  couponCoursePrices,
  highestPercentOff,
  ratesDiffer,
} from "./course-savings.ts";

/**
 * Discounts actually given are transacted money: redemption rows store the
 * order's discount in minor units, and they leave the API that way.
 */
const discountGivenToMinor = (amountMinor: number) => Math.round(amountMinor);

/** The staff member managing coupons. */
export interface CouponActor {
  id: string;
  roles: readonly string[];
}

/** An admin of the academy (role "admin"), not any other team role. */
function isAdmin(actor: CouponActor): boolean {
  return actor.roles.some((role) => role.toLowerCase() === "admin");
}

/**
 * A role that reaches every course covers every coupon; anyone else manages
 * only the coupons they created.
 */
async function canManageCoupon(
  database: Kysely<Database>,
  actorId: string,
  coupon: { created_by: string | null },
): Promise<boolean> {
  return (
    (await hasAcademyPermission(database, actorId, "coupon.manage")) ||
    coupon.created_by === actorId
  );
}

/**
 * The id of the coupon with this code, when this person may manage it now:
 * having created it is not enough without coupon.manage.
 */
export async function findManageableCouponId(
  database: Kysely<Database>,
  actorId: string,
  code: string,
): Promise<string | undefined> {
  // As the coupon update route: an own-course role counts.
  const { allowed } = await createAuthorizationService(database).check({
    userId: actorId,
    permission: "coupon.manage",
  });
  if (!allowed) return undefined;
  const coupon = await couponRepo.findCouponByCode(database, code);
  return coupon && (await canManageCoupon(database, actorId, coupon))
    ? coupon.id
    : undefined;
}

export interface CouponService {
  listCoupons(
    actor: CouponActor,
    query?: ListCouponsQuery,
  ): Promise<CouponListResponse>;
  getCouponById(actor: CouponActor, id: string): Promise<Coupon>;
  createCoupon(
    actor: CouponActor,
    request: CreateCouponRequest,
  ): Promise<Coupon>;
  updateCoupon(
    actor: CouponActor,
    id: string,
    request: UpdateCouponRequest,
  ): Promise<Coupon>;
  deleteCoupon(id: string): Promise<void>;
}

/** `[createdAt, id]`, then what the sort goes by first, if anything else. */
function encodeCouponCursor(
  sortBy: CouponSort,
  row: {
    id: string;
    created_at: Date;
    discount_value: number;
    expires_at: Date;
  },
): string {
  const place: unknown[] = [row.created_at.toISOString(), row.id];
  if (sortBy === "discount_high") place.push(row.discount_value);
  if (sortBy === "expiring_soon") place.push(row.expires_at.toISOString());
  return Buffer.from(JSON.stringify(place), "utf8").toString("base64url");
}

function decodeCouponCursor(
  sortBy: CouponSort,
  value: string,
): couponRepo.CouponCursor {
  const dateOf = (text: unknown) => {
    const date = new Date(typeof text === "string" ? text : Number.NaN);
    if (Number.isNaN(date.getTime())) throw new Error("Invalid date");
    return date;
  };
  try {
    const decoded: unknown = JSON.parse(
      Buffer.from(value, "base64url").toString("utf8"),
    );
    if (!Array.isArray(decoded)) throw new Error("Malformed cursor");
    const [createdAt, id, sortedBy] = decoded as unknown[];
    if (!isCursorUuid(id)) throw new Error("Malformed cursor");
    const place = { createdAt: dateOf(createdAt), id };
    if (sortBy === "discount_high") {
      // The column is a 32-bit integer; the database fails on a larger number.
      if (sortedBy !== (Number(sortedBy) | 0))
        throw new Error("Malformed cursor");
      return { ...place, discountValue: sortedBy as number };
    }
    if (sortBy === "expiring_soon") {
      return { ...place, expiresAt: dateOf(sortedBy) };
    }
    return place;
  } catch {
    throw new AppError(
      400,
      "INVALID_COUPON_CURSOR",
      "The coupon pagination cursor is invalid or expired.",
    );
  }
}

function assertValidWindow(startsAt: Date, expiresAt: Date) {
  if (Number.isNaN(startsAt.getTime()) || Number.isNaN(expiresAt.getTime())) {
    throw new AppError(
      400,
      "INVALID_COUPON_DATES",
      "Coupon start and expiry dates must be valid.",
    );
  }
  if (startsAt >= expiresAt) {
    throw new AppError(
      400,
      "INVALID_COUPON_DATES",
      "Expiry date must be after the start date.",
    );
  }
}

/**
 * A rule only gives an item the coupon already applies to its own discount;
 * it never widens the coupon. With course restrictions only those courses
 * qualify (and no bundle); with bundle restrictions only those bundles (and
 * no course, unless courses are restricted too); with none, everything.
 */
export function assertRulesWithinScope(
  rules: readonly CouponDiscountRule[],
  restrictedCourseIds: readonly string[] | null | undefined,
  restrictedBundleIds: readonly string[] | null | undefined,
): void {
  const courses = new Set(restrictedCourseIds ?? []);
  const bundles = new Set(restrictedBundleIds ?? []);
  for (const rule of rules) {
    const inScope =
      rule.targetType === "course"
        ? courses.size > 0
          ? courses.has(rule.targetId)
          : bundles.size === 0
        : bundles.size > 0
          ? bundles.has(rule.targetId)
          : courses.size === 0;
    if (!inScope) {
      throw new AppError(
        400,
        "COUPON_RULE_OUT_OF_SCOPE",
        `A ${rule.targetType} with its own discount must be one this coupon applies to. Add it to the coupon's ${rule.targetType}s, or remove its discount.`,
      );
    }
  }
}

const toRuleRows = (rules: readonly CouponDiscountRule[]) =>
  rules.map((rule) => ({
    target_type: rule.targetType,
    target_id: rule.targetId,
    discount_type: rule.discountType,
    discount_value: rule.discountValue,
    max_discount_amount: rule.maxDiscountAmount ?? null,
  }));

export function createCouponService({
  database,
  courseService,
}: {
  database: Kysely<Database>;
  courseService: Pick<CourseService, "listOwnedCourseIds">;
}): CouponService {
  /**
   * Coupon permissions held through a role that reaches every course (admin,
   * or a team role) cover every coupon; an instructor's cover only their own.
   */
  const coversEveryCoupon = (
    actor: CouponActor,
    permission: "coupon.read" | "coupon.manage",
  ) => hasAcademyPermission(database, actor.id, permission);

  function couponNotFound(id: string): AppError {
    return new AppError(
      404,
      "COUPON_NOT_FOUND",
      `Coupon with id "${id}" was not found.`,
    );
  }

  /**
   * Admins manage every coupon. Anyone else manages only coupons they
   * created; other coupons (including pre-ownership rows with no creator)
   * answer exactly like a missing id.
   */
  async function assertCanManageCoupon(
    actor: CouponActor,
    coupon: { id: string; created_by: string | null },
  ): Promise<void> {
    if (!(await canManageCoupon(database, actor.id, coupon))) {
      throw couponNotFound(coupon.id);
    }
  }

  /**
   * A non-admin's coupon must name the courses it applies to, and they must
   * all be the actor's own: an empty restriction means "every course and
   * bundle in the academy", which is an admin decision. Bundles are
   * admin-managed, so a non-admin coupon cannot target them either.
   */
  async function assertOwnCourseScope(
    actor: CouponActor,
    restrictedCourseIds: readonly string[] | null | undefined,
    restrictedBundleIds: readonly string[] | null | undefined,
  ): Promise<void> {
    if (await coversEveryCoupon(actor, "coupon.manage")) return;

    if (!restrictedCourseIds || restrictedCourseIds.length === 0) {
      throw new AppError(
        403,
        "COUPON_SCOPE_REQUIRED",
        "Choose at least one of your own courses for this coupon. Only administrators can create coupons that apply to every course.",
      );
    }
    if (restrictedBundleIds && restrictedBundleIds.length > 0) {
      throw new AppError(
        403,
        "COUPON_SCOPE_FORBIDDEN",
        "Only administrators can create coupons for bundles.",
      );
    }

    const owned = new Set(await courseService.listOwnedCourseIds(actor.id));
    if (!restrictedCourseIds.every((courseId) => owned.has(courseId))) {
      throw new AppError(
        403,
        "COUPON_SCOPE_FORBIDDEN",
        "A coupon can only apply to courses you created.",
      );
    }
  }

  function mapToCoupon(
    row: NonNullable<Awaited<ReturnType<typeof couponRepo.findCouponById>>>,
    rules: Awaited<ReturnType<typeof couponRepo.listCouponDiscountRules>>,
  ): Coupon {
    return {
      id: row.id,
      code: row.code,
      description: row.description,
      discountType: row.discount_type,
      discountValue: row.discount_value,
      maxDiscountAmount: row.max_discount_amount,
      minOrderAmount: row.min_order_amount,
      startsAt: row.starts_at,
      expiresAt: row.expires_at,
      globalUsageLimit: row.global_usage_limit,
      perUserLimit: row.per_user_limit,
      isActive: row.is_active,
      restrictedCourseIds: row.restricted_course_ids,
      restrictedBundleIds: row.restricted_bundle_ids,
      discountRules: rules.map((rule) => ({
        targetType: rule.target_type,
        targetId: rule.target_id,
        discountType: rule.discount_type,
        discountValue: rule.discount_value,
        maxDiscountAmount: rule.max_discount_amount,
      })),
    };
  }

  function mapToCouponListItem(
    row: Awaited<ReturnType<typeof couponRepo.listCoupons>>[number],
    redemptionCount: number,
    upToPercent: number | null,
  ): CouponListItem {
    return {
      id: row.id,
      code: row.code,
      description: row.description,
      discountType: row.discount_type,
      discountValue: row.discount_value,
      startsAt: row.starts_at,
      expiresAt: row.expires_at,
      globalUsageLimit: row.global_usage_limit,
      isActive: row.is_active,
      redemptionCount,
      createdAt: row.created_at,
      upToPercent,
    };
  }

  /**
   * The coupons a search finds, by the app's own search rule
   * (`matchesFuzzyText`), which forgives a typo in a short code where the
   * database's `word_similarity` does not.
   * shortcut: reads every code and description, for up to a few thousand
   * coupons; beyond that, search in the database.
   */
  async function findCouponIds(search: string, scope: couponRepo.CouponScope) {
    const coupons = await couponRepo.listCouponSearchTexts(database, scope);
    return coupons
      .filter((coupon) =>
        matchesFuzzyText(search, coupon.code, coupon.description),
      )
      .map((coupon) => coupon.id);
  }

  /** The highest saving of each coupon whose courses have different rates. */
  async function highestSavings(
    coupons: Awaited<ReturnType<typeof couponRepo.listCoupons>>,
  ): Promise<Map<string, number | null>> {
    const rules = await couponRepo.listCouponRules(
      database,
      coupons.map((coupon) => coupon.id),
    );
    const varied = coupons
      .map((coupon) => ({
        coupon,
        own: rules.filter((rule) => rule.coupon_id === coupon.id),
      }))
      .filter(({ coupon, own }) => ratesDiffer(coupon, own));
    if (varied.length === 0) return new Map();
    const courses = await listPublishedCoursePrices(database);
    return new Map(
      varied.map(({ coupon, own }) => {
        const onCourses =
          highestPercentOff(couponCoursePrices(coupon, own, courses)) ?? 0;
        // A bundle's rate counts too when it is a plain percentage.
        const onBundles = own
          .filter(
            (rule) =>
              rule.target_type === "bundle" &&
              rule.discount_type === "percentage" &&
              rule.max_discount_amount === null,
          )
          .map((rule) => Number(rule.discount_value));
        return [coupon.id, Math.max(onCourses, ...onBundles) || null];
      }),
    );
  }

  async function listCoupons(
    actor: CouponActor,
    query?: ListCouponsQuery,
  ): Promise<CouponListResponse> {
    const limit = query?.limit ?? 30;
    const sortBy = query?.sortBy ?? "newest";
    const cursor = query?.cursor
      ? decodeCouponCursor(sortBy, query.cursor)
      : undefined;
    const createdBy = (await coversEveryCoupon(actor, "coupon.read"))
      ? undefined
      : actor.id;

    const scope = { courseId: query?.courseId, createdBy };
    const filters = {
      ...scope,
      ids: query?.search ? await findCouponIds(query.search, scope) : undefined,
      status: query?.status,
      statuses: query?.statuses,
      statusMode: query?.statusMode,
      discountType: query?.discountType,
      discountTypes: query?.discountTypes,
      discountTypeMode: query?.discountTypeMode,
    };
    // One moment for the list and the counts, so they agree on each status.
    const now = new Date();

    // The counts describe the whole list and the whole library, so only the
    // first page carries them; later pages would recompute the same numbers.
    const [rows, matchingCount, summary] = await Promise.all([
      couponRepo.listCoupons(database, {
        filters,
        now,
        sortBy,
        reverse: query?.reverse,
        cursor,
        limit,
      }),
      cursor
        ? undefined
        : couponRepo.countMatchingCoupons(database, filters, now),
      cursor
        ? undefined
        : couponRepo.getCouponOverallSummary(database, scope, now),
    ]);

    const hasMore = rows.length > limit;
    const pageRows = hasMore ? rows.slice(0, limit) : rows;

    const [counts, savings] = await Promise.all([
      couponRepo.listCouponRedemptionCounts(
        database,
        pageRows.map((row) => row.id),
      ),
      highestSavings(pageRows),
    ]);
    const redemptionCountById = new Map(
      counts.map((row) => [row.coupon_id, Number(row.redemption_count ?? 0)]),
    );

    const items = pageRows.map((row) =>
      mapToCouponListItem(
        row,
        redemptionCountById.get(row.id) ?? 0,
        savings.get(row.id) ?? null,
      ),
    );
    const lastRow = pageRows.at(-1);

    return {
      items,
      nextCursor:
        hasMore && lastRow ? encodeCouponCursor(sortBy, lastRow) : null,
      matchingCount,
      ...(summary
        ? {
            summary: {
              ...summary,
              // The money given away is the admins' figure (owner, 22 Nov
              // 2026): other team members who see coupons get the counts.
              totalDiscountGiven: isAdmin(actor)
                ? discountGivenToMinor(summary.totalDiscountGiven)
                : undefined,
            },
          }
        : {}),
    };
  }

  async function getCouponById(
    actor: CouponActor,
    id: string,
  ): Promise<Coupon> {
    const coupon = await couponRepo.findCouponById(database, id);
    if (!coupon) throw couponNotFound(id);
    // Reading takes coupon.read, as the list does: a team role that views
    // every coupon opens each one without also holding coupon.manage.
    if (
      !(await coversEveryCoupon(actor, "coupon.read")) &&
      coupon.created_by !== actor.id
    ) {
      throw couponNotFound(id);
    }
    const [rules, redemptionCount] = await Promise.all([
      couponRepo.listCouponDiscountRules(database, coupon.id),
      couponRepo.countCouponRedemptionsGlobal(database, coupon.id),
    ]);
    return { ...mapToCoupon(coupon, rules), redemptionCount };
  }

  async function createCoupon(
    actor: CouponActor,
    request: CreateCouponRequest,
  ): Promise<Coupon> {
    await assertOwnCourseScope(
      actor,
      request.restrictedCourseIds,
      request.restrictedBundleIds,
    );

    if (request.discountType === "percentage" && request.discountValue > 100) {
      throw new AppError(
        400,
        "INVALID_COUPON_DISCOUNT",
        "Percentage discount cannot exceed 100%.",
      );
    }

    assertValidWindow(new Date(request.startsAt), new Date(request.expiresAt));
    const rules = request.discountRules ?? [];
    assertRulesWithinScope(
      rules,
      request.restrictedCourseIds,
      request.restrictedBundleIds,
    );

    const existing = await couponRepo.findCouponByCode(database, request.code);
    if (existing) {
      throw new AppError(
        409,
        "COUPON_CODE_ALREADY_EXISTS",
        `Coupon code "${request.code}" already exists.`,
      );
    }

    const now = new Date();
    const created = await database
      .transaction()
      .execute(async (trx) => {
        const coupon = await couponRepo.insertCoupon(trx, {
          id: crypto.randomUUID(),
          code: request.code.toUpperCase(),
          description: request.description ?? null,
          discount_type: request.discountType,
          discount_value: request.discountValue,
          max_discount_amount: request.maxDiscountAmount ?? null,
          min_order_amount: request.minOrderAmount ?? 0,
          starts_at: new Date(request.startsAt),
          expires_at: new Date(request.expiresAt),
          global_usage_limit: request.globalUsageLimit ?? null,
          per_user_limit: request.perUserLimit ?? 1,
          is_active: request.isActive ?? true,
          restricted_course_ids: request.restrictedCourseIds ?? null,
          restricted_bundle_ids: request.restrictedBundleIds ?? null,
          created_by: actor.id,
          created_at: now,
          updated_at: now,
        });
        await couponRepo.replaceCouponDiscountRules(
          trx,
          coupon.id,
          toRuleRows(rules),
        );
        return coupon;
      })
      .catch((error: unknown) => {
        // Two requests creating the same code at once both pass the check
        // above; the second is the same refusal, not a server error. Only
        // the code's own unique rule: any other unique violation is not
        // about the code, and is left for the error handler's general
        // answer instead of being reported as a code that is taken.
        if (isUniqueViolation(error, "coupons_code_key")) {
          throw new AppError(
            409,
            "COUPON_CODE_ALREADY_EXISTS",
            `Coupon code "${request.code}" already exists.`,
          );
        }
        throw error;
      });

    return mapToCoupon(
      created,
      await couponRepo.listCouponDiscountRules(database, created.id),
    );
  }

  async function updateCoupon(
    actor: CouponActor,
    id: string,
    request: UpdateCouponRequest,
  ): Promise<Coupon> {
    const existing = await couponRepo.findCouponById(database, id);
    if (!existing) throw couponNotFound(id);
    await assertCanManageCoupon(actor, existing);
    // Check the restriction the coupon will have AFTER this update, so a
    // partial update cannot widen it (e.g. `restrictedCourseIds: null`).
    await assertOwnCourseScope(
      actor,
      request.restrictedCourseIds === undefined
        ? existing.restricted_course_ids
        : request.restrictedCourseIds,
      request.restrictedBundleIds === undefined
        ? existing.restricted_bundle_ids
        : request.restrictedBundleIds,
    );

    const effectiveDiscountType =
      request.discountType ?? existing.discount_type;
    const effectiveDiscountValue =
      request.discountValue ?? existing.discount_value;
    if (
      effectiveDiscountType === "percentage" &&
      effectiveDiscountValue > 100
    ) {
      throw new AppError(
        400,
        "INVALID_COUPON_DISCOUNT",
        "Percentage discount cannot exceed 100%.",
      );
    }

    const nextStartsAt = request.startsAt
      ? new Date(request.startsAt)
      : existing.starts_at;
    const nextExpiresAt = request.expiresAt
      ? new Date(request.expiresAt)
      : existing.expires_at;
    assertValidWindow(nextStartsAt, nextExpiresAt);

    // The rules the coupon will have, checked against the scope it will
    // have: narrowing the courses must not leave a rule outside them.
    const nextRules =
      request.discountRules ??
      (await couponRepo.listCouponDiscountRules(database, id)).map((rule) => ({
        targetType: rule.target_type,
        targetId: rule.target_id,
        discountType: rule.discount_type,
        discountValue: rule.discount_value,
        maxDiscountAmount: rule.max_discount_amount,
      }));
    assertRulesWithinScope(
      nextRules,
      request.restrictedCourseIds === undefined
        ? existing.restricted_course_ids
        : request.restrictedCourseIds,
      request.restrictedBundleIds === undefined
        ? existing.restricted_bundle_ids
        : request.restrictedBundleIds,
    );

    const updated = await database.transaction().execute(async (trx) => {
      const row = await couponRepo.updateCoupon(trx, id, {
        description: request.description,
        discount_type: request.discountType,
        discount_value: request.discountValue,
        max_discount_amount: request.maxDiscountAmount,
        min_order_amount: request.minOrderAmount,
        starts_at: request.startsAt ? new Date(request.startsAt) : undefined,
        expires_at: request.expiresAt ? new Date(request.expiresAt) : undefined,
        global_usage_limit: request.globalUsageLimit,
        per_user_limit: request.perUserLimit,
        is_active: request.isActive,
        restricted_course_ids: request.restrictedCourseIds,
        restricted_bundle_ids: request.restrictedBundleIds,
      });
      if (row && request.discountRules) {
        await couponRepo.replaceCouponDiscountRules(
          trx,
          id,
          toRuleRows(request.discountRules),
        );
      }
      return row;
    });

    if (!updated) {
      throw new AppError(
        404,
        "COUPON_NOT_FOUND",
        `Coupon with id "${id}" was not found.`,
      );
    }

    return mapToCoupon(
      updated,
      await couponRepo.listCouponDiscountRules(database, id),
    );
  }

  async function deleteCoupon(id: string): Promise<void> {
    const existing = await couponRepo.findCouponById(database, id);
    if (!existing) {
      throw new AppError(
        404,
        "COUPON_NOT_FOUND",
        `Coupon with id "${id}" was not found.`,
      );
    }

    const redemptionCount = await couponRepo.countCouponRedemptionsGlobal(
      database,
      id,
    );
    if (redemptionCount > 0) {
      throw new AppError(
        409,
        "COUPON_HAS_REDEMPTIONS",
        "This coupon has already been redeemed. Deactivate it instead of deleting.",
      );
    }

    await couponRepo.deleteCoupon(database, id);
  }

  return {
    listCoupons,
    getCouponById,
    createCoupon,
    updateCoupon,
    deleteCoupon,
  };
}
