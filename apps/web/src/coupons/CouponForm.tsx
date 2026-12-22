import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import type {
  CouponDiscountRule,
  CreateCouponRequest,
  UpdateCouponRequest,
} from "@veolms/contracts";
import { CaretRightIcon as CaretRight } from "@phosphor-icons/react/CaretRight";
import { CircleNotchIcon as CircleNotch } from "@phosphor-icons/react/CircleNotch";
import { DiceFiveIcon as DiceFive } from "@phosphor-icons/react/DiceFive";
import { WarningCircleIcon as WarningCircle } from "@phosphor-icons/react/WarningCircle";
import { XIcon as X } from "@phosphor-icons/react/X";
import { Button } from "../components/Button";
import { CenteredLoadingSpinner } from "../components/LoadingSpinner";
import { ThemedSelect } from "../ThemedSelect";
import { ThemedDateTimePicker } from "../ThemedDateTimePicker";
import { useMyCourses, usePartialAccessOptions } from "../services/courses";
import {
  useCouponById,
  useCreateCoupon,
  useUpdateCoupon,
} from "../services/coupons";
import { getApiError } from "../lib/api-error";
import { SidePanelHeader, UnsavedPanelGuard } from "../components/SidePanel";
import { QuizRichTextField } from "../quizzes/QuizRichTextField";
import { CouponTicketPreview } from "./CouponTicketPreview";
import {
  CouponCourseRatesField,
  type CourseRateDraft,
} from "./CouponCourseRatesField";
import {
  couponMoneyToForm,
  formatCouponDate,
  inputClass,
  isoToLocalDateTimeValue,
  packCouponCopy,
  parseLocalDateTime,
  sanitizeNumberInput,
  toCouponMoneyPayload,
  toLocalDateTimeValue,
  unpackCouponCopy,
} from "./couponHelpers";

export interface CouponFormProps {
  /** The coupon to edit; "create" for a new one. */
  couponId: string;
  /** Saved, or given up: the panel closes. */
  onDone: () => void;
  setNotice?: (message: string) => void;
}

const discountTypeOptions: readonly [string, string][] = [
  ["percentage", "Percentage"],
  ["fixed", "Fixed amount"],
];

function generateRandomCode(): string {
  const prefixes = [
    "PROMO",
    "SPECIAL",
    "SUPER",
    "SAVE",
    "FLASH",
    "MEGA",
    "LEARN",
  ];
  const prefix =
    prefixes[Math.floor(Math.random() * prefixes.length)] ?? "PROMO";
  return `${prefix}${Math.floor(10 + Math.random() * 89)}`;
}

function RequiredMark() {
  return <span className="text-(--accent)"> *</span>;
}

function FieldLabel({
  htmlFor,
  children,
  required,
}: {
  htmlFor?: string;
  children: React.ReactNode;
  required?: boolean;
}) {
  return (
    <label
      htmlFor={htmlFor}
      className="mb-1.5 block text-[13px] font-medium text-(--text)"
    >
      {children}
      {required ? <RequiredMark /> : null}
    </label>
  );
}

const fieldClass = `${inputClass} h-11 rounded-xl`;

function Switch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative h-6 w-11 shrink-0 rounded-full transition-colors cursor-pointer ${
        checked
          ? "bg-(--accent)"
          : "bg-[color-mix(in_srgb,var(--text)_22%,transparent)]"
      }`}
    >
      <span
        className={`absolute top-0.5 left-0.5 size-5 rounded-full bg-white shadow-sm transition-transform ${
          checked ? "translate-x-5" : "translate-x-0"
        }`}
      />
    </button>
  );
}

/**
 * A coupon, new or existing, in the Coupons page's side panel. What every
 * coupon needs is in view; the rest waits under More options.
 */
export function CouponForm({ couponId, onDone, setNotice }: CouponFormProps) {
  const isEditMode = couponId !== "create";
  const [searchParams] = useSearchParams();
  const presetCourseId = searchParams.get("courseId");
  const couponQuery = useCouponById(isEditMode ? couponId : null);
  const existingCoupon = couponQuery.data;
  const { data: myCourses, isPending } = useMyCourses();
  const { data: partialAccess } = usePartialAccessOptions();
  // The courses a coupon can be limited to, partial access links among
  // them (each an unlisted course of its own, named with the course it is
  // part of).
  const courses = useMemo(
    () => [
      ...(myCourses?.courses ?? []).map(({ id, title }) => ({ id, title })),
      ...(partialAccess?.items ?? []).map((option) => ({
        id: option.courseId,
        title: `${option.title} (partial access to ${option.courseTitle})`,
      })),
    ],
    [myCourses?.courses, partialAccess?.items],
  );
  const createMutation = useCreateCoupon();
  const updateMutation = useUpdateCoupon();

  const defaultStart = useMemo(
    () => toLocalDateTimeValue(new Date(), "start"),
    [],
  );
  const defaultEnd = useMemo(
    () =>
      toLocalDateTimeValue(
        new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        "end",
      ),
    [],
  );

  const [code, setCode] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [discountType, setDiscountType] = useState<"percentage" | "fixed">(
    "percentage",
  );
  const [discountValue, setDiscountValue] = useState<number | "">(20);
  const [startsAt, setStartsAt] = useState(defaultStart);
  const [expiresAt, setExpiresAt] = useState(defaultEnd);
  const [hasUsageLimit, setHasUsageLimit] = useState(false);
  const [usageLimit, setUsageLimit] = useState<number | "">(2000);
  // Every coupon has a per-user limit of at least 1; there is no "unlimited".
  // The switch that used to sit here saved a limit of 1 when turned off.
  const [perUserLimit, setPerUserLimit] = useState<number | "">(1);
  const [restrictedCourseIds, setRestrictedCourseIds] = useState<string[]>([]);
  const [courseRates, setCourseRates] = useState<CourseRateDraft[]>([]);
  // Bundle rules have no editor here; they are kept as they are on save.
  const [otherRules, setOtherRules] = useState<CouponDiscountRule[]>([]);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showMore, setShowMore] = useState(false);

  // What the form held when it was filled in, to tell unsaved typing.
  const values = JSON.stringify([
    code,
    title,
    description,
    discountType,
    discountValue,
    startsAt,
    expiresAt,
    hasUsageLimit,
    usageLimit,
    perUserLimit,
    restrictedCourseIds,
    courseRates,
  ]);
  // Not filled in yet: undefined. Just filled in, to be read next: null.
  const [savedValues, setSavedValues] = useState<string | null>();
  const finishedRef = useRef(false);

  const handleDiscountTypeChange = (value: string) => {
    const nextType = value as "percentage" | "fixed";
    setDiscountType(nextType);
    if (
      nextType === "percentage" &&
      typeof discountValue === "number" &&
      discountValue > 100
    ) {
      setDiscountValue(100);
    }
  };

  const handleDiscountValueChange = (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const sanitized = sanitizeNumberInput(event.target.value, {
      max: discountType === "percentage" ? 100 : 100000,
    });
    setDiscountValue(sanitized);
  };

  const handleUsageLimitChange = (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const sanitized = sanitizeNumberInput(event.target.value, {
      max: 1000000,
    });
    setUsageLimit(sanitized);
  };

  const handlePerUserLimitChange = (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const sanitized = sanitizeNumberInput(event.target.value, {
      max: 100000,
    });
    setPerUserLimit(sanitized);
  };

  useEffect(() => {
    if (isEditMode && existingCoupon) {
      const money = couponMoneyToForm(existingCoupon);
      const copy = unpackCouponCopy(existingCoupon.description);
      setCode(existingCoupon.code);
      setTitle(copy.title);
      setDescription(copy.description);
      setDiscountType(existingCoupon.discountType);
      setDiscountValue(money.discountValue);
      setStartsAt(
        isoToLocalDateTimeValue(existingCoupon.startsAt) || defaultStart,
      );
      setExpiresAt(
        isoToLocalDateTimeValue(existingCoupon.expiresAt) || defaultEnd,
      );
      setHasUsageLimit(Boolean(existingCoupon.globalUsageLimit));
      setUsageLimit(existingCoupon.globalUsageLimit ?? 2000);
      setPerUserLimit(existingCoupon.perUserLimit ?? 1);
      setRestrictedCourseIds(existingCoupon.restrictedCourseIds ?? []);
      const rules = existingCoupon.discountRules ?? [];
      setCourseRates(
        rules
          .filter((rule) => rule.targetType === "course")
          .map((rule) => ({
            courseId: rule.targetId,
            discountType: rule.discountType,
            discountValue: rule.discountValue,
          })),
      );
      setOtherRules(rules.filter((rule) => rule.targetType !== "course"));
      setErrorMessage(null);
      setSavedValues(null);
      return;
    }

    if (!isEditMode) {
      setCode(generateRandomCode());
      setTitle("");
      setDescription("");
      setDiscountType("percentage");
      setDiscountValue(20);
      setStartsAt(defaultStart);
      setExpiresAt(defaultEnd);
      setHasUsageLimit(false);
      setUsageLimit(2000);
      setPerUserLimit(1);
      setRestrictedCourseIds(presetCourseId ? [presetCourseId] : []);
      setCourseRates([]);
      setOtherRules([]);
      setErrorMessage(null);
      setSavedValues(null);
    }
  }, [defaultEnd, defaultStart, existingCoupon, isEditMode, presetCourseId]);
  // Runs once the values set above are in.
  useEffect(() => {
    if (savedValues === null) setSavedValues(values);
  }, [savedValues, values]);

  const restrictedCoursesLabel = useMemo(() => {
    if (restrictedCourseIds.length === 0) return "on all courses";
    if (restrictedCourseIds.length === 1) {
      const course = courses.find((item) => item.id === restrictedCourseIds[0]);
      return course ? `on ${course.title}` : "on 1 selected course";
    }
    return `on ${restrictedCourseIds.length} selected courses`;
  }, [courses, restrictedCourseIds]);

  const availableCourseOptions = useMemo(
    () =>
      courses
        .filter((course) => !restrictedCourseIds.includes(course.id))
        .map((course) => [course.id, course.title] as const),
    [courses, restrictedCourseIds],
  );

  const addRestrictedCourse = (courseId: string) => {
    if (!courseId) return;
    setRestrictedCourseIds((current) =>
      current.includes(courseId) ? current : [...current, courseId],
    );
  };

  const removeRestrictedCourse = (courseId: string) => {
    setRestrictedCourseIds((current) =>
      current.filter((id) => id !== courseId),
    );
    // A course the coupon no longer applies to cannot keep its own rate.
    setCourseRates((current) =>
      current.filter((rate) => rate.courseId !== courseId),
    );
  };

  // Only courses the coupon applies to can have their own rate.
  const rateCourses = useMemo(
    () =>
      restrictedCourseIds.length > 0
        ? courses.filter((course) => restrictedCourseIds.includes(course.id))
        : courses,
    [courses, restrictedCourseIds],
  );

  const handleSubmit = async (event?: React.FormEvent) => {
    event?.preventDefault();
    setErrorMessage(null);

    const cleanCode = code.trim().toUpperCase();
    const cleanTitle = title.trim();
    if (!cleanCode) {
      setErrorMessage("Coupon code is required.");
      return;
    }
    const numericDiscountValue = Number(discountValue) || 0;
    if (!discountValue || numericDiscountValue <= 0) {
      setErrorMessage("Discount value must be greater than 0.");
      return;
    }
    if (discountType === "percentage" && numericDiscountValue > 100) {
      setErrorMessage("Percentage discount cannot exceed 100%.");
      return;
    }

    if (!startsAt || !expiresAt) {
      if (!startsAt) setShowMore(true);
      setErrorMessage("Start and expiry dates are required.");
      return;
    }

    const startDateObj = parseLocalDateTime(startsAt);
    const endDateObj = parseLocalDateTime(expiresAt);
    if (!startDateObj || !endDateObj || startDateObj >= endDateObj) {
      setErrorMessage("Expiry date must be after start date.");
      return;
    }

    for (const rate of courseRates) {
      const value = Number(rate.discountValue) || 0;
      if (value <= 0) {
        setShowMore(true);
        setErrorMessage("Each course with its own discount needs a value.");
        return;
      }
      if (rate.discountType === "percentage" && value > 100) {
        setShowMore(true);
        setErrorMessage("Percentage discount cannot exceed 100%.");
        return;
      }
    }
    const discountRules: CouponDiscountRule[] = [
      ...courseRates.map((rate) => ({
        targetType: "course" as const,
        targetId: rate.courseId,
        discountType: rate.discountType,
        discountValue: Math.round(Number(rate.discountValue)),
        maxDiscountAmount: null,
      })),
      ...otherRules,
    ];

    const money = toCouponMoneyPayload({
      discountType,
      discountValue: numericDiscountValue,
    });
    const packedDescription = packCouponCopy(cleanTitle, description);

    try {
      if (isEditMode) {
        if (!existingCoupon) {
          setErrorMessage("Could not load coupon details to update.");
          return;
        }
        // No minOrderAmount: this form does not edit it, so the stored
        // value must be left as it is.
        const payload: UpdateCouponRequest = {
          description: packedDescription,
          discountType,
          discountValue: money.discountValue,
          startsAt: startDateObj.toISOString(),
          expiresAt: endDateObj.toISOString(),
          globalUsageLimit:
            hasUsageLimit && usageLimit ? Number(usageLimit) : null,
          perUserLimit: perUserLimit ? Number(perUserLimit) : 1,
          isActive: existingCoupon.isActive,
          restrictedCourseIds:
            restrictedCourseIds.length > 0 ? restrictedCourseIds : null,
          discountRules,
        };
        await updateMutation.mutateAsync({ id: existingCoupon.id, payload });
        setNotice?.(`${existingCoupon.code} updated.`);
      } else {
        const payload: CreateCouponRequest = {
          code: cleanCode,
          description: packedDescription,
          discountType,
          discountValue: money.discountValue,
          minOrderAmount: money.minOrderAmount,
          startsAt: startDateObj.toISOString(),
          expiresAt: endDateObj.toISOString(),
          globalUsageLimit:
            hasUsageLimit && usageLimit ? Number(usageLimit) : undefined,
          perUserLimit: perUserLimit ? Number(perUserLimit) : 1,
          isActive: true,
          restrictedCourseIds:
            restrictedCourseIds.length > 0 ? restrictedCourseIds : undefined,
          discountRules,
        };
        await createMutation.mutateAsync(payload);
        setNotice?.(`${cleanCode} created.`);
      }
      finishedRef.current = true;
      onDone();
    } catch (err) {
      setErrorMessage(getApiError(err).message);
    }
  };

  const isSubmitting = createMutation.isPending || updateMutation.isPending;
  const header = (
    <SidePanelHeader title={isEditMode ? "Edit coupon" : "New coupon"} />
  );

  if (isEditMode && !existingCoupon) {
    return (
      <>
        {header}
        {couponQuery.isError ? (
          <div className="p-5 text-sm">
            <p role="alert" className="m-0 mb-4 text-(--text)">
              This coupon could not be loaded.
            </p>
            <Button onClick={() => void couponQuery.refetch()}>
              Try again
            </Button>
          </div>
        ) : (
          <CenteredLoadingSpinner label="Loading coupon" className="py-24" />
        )}
      </>
    );
  }

  // What is set under More options shows while they are folded.
  const moreSummary = [
    `Starts ${formatCouponDate(startsAt, true)}`,
    hasUsageLimit && usageLimit ? `${usageLimit} uses in all` : null,
    `${perUserLimit || 1} per person`,
    courseRates.length > 0
      ? `${courseRates.length} ${courseRates.length === 1 ? "course has its" : "courses have their"} own discount`
      : null,
  ]
    .filter(Boolean)
    .join(", ");

  return (
    <>
      <UnsavedPanelGuard
        unsaved={savedValues != null && values !== savedValues}
        allows={() => finishedRef.current}
      />
      {header}
      <form
        onSubmit={handleSubmit}
        noValidate
        className="flex min-h-0 flex-1 flex-col"
      >
        <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-5">
          <div className="min-w-0">
            <FieldLabel htmlFor="coupon-code" required>
              Coupon Code
            </FieldLabel>
            <div className={`${fieldClass} flex w-full items-center gap-2`}>
              <input
                id="coupon-code"
                type="text"
                value={code}
                disabled={isEditMode}
                onChange={(event) =>
                  setCode(
                    event.target.value
                      .toUpperCase()
                      .replace(/[^A-Z0-9_-]/g, ""),
                  )
                }
                placeholder="DIWALI50"
                maxLength={30}
                required
                className="w-full min-w-0 border-0 bg-transparent font-semibold uppercase outline-none disabled:opacity-60"
              />
              {isEditMode ? null : (
                <button
                  type="button"
                  onClick={() => setCode(generateRandomCode())}
                  title="Generate code"
                  className="shrink-0 text-(--muted) hover:text-(--text) cursor-pointer"
                >
                  <DiceFive size={18} weight="bold" />
                </button>
              )}
            </div>
            <p className="mt-1.5 text-[12px] text-(--muted)">
              Use uppercase letters, numbers only
            </p>
          </div>
          <div className="grid w-full gap-4 grid-cols-2">
            <div className="min-w-0">
              <FieldLabel required>Discount Type</FieldLabel>
              <div className={`${fieldClass} flex w-full items-center`}>
                <ThemedSelect
                  id="coupon-discount-type"
                  value={discountType}
                  onValueChange={handleDiscountTypeChange}
                  options={discountTypeOptions}
                  ariaLabel="Discount type"
                  triggerClassName="h-11! p-0! bg-transparent! shadow-none! border-0! text-sm font-medium hover:bg-transparent! flex w-full items-center justify-between"
                />
              </div>
            </div>
            <div className="min-w-0">
              <FieldLabel htmlFor="coupon-discount-value" required>
                Discount Value
              </FieldLabel>
              <div className={`${fieldClass} flex w-full items-center gap-2`}>
                <input
                  id="coupon-discount-value"
                  type="number"
                  min={1}
                  max={discountType === "percentage" ? 100 : 100000}
                  value={discountValue}
                  onChange={handleDiscountValueChange}
                  placeholder={discountType === "percentage" ? "20" : "500"}
                  required
                  className="w-full border-0 bg-transparent outline-none"
                />
                <span className="text-sm font-semibold text-(--muted)">
                  {discountType === "percentage" ? "%" : "₹"}
                </span>
              </div>
              {discountType === "fixed" ? (
                <p className="m-0 mt-1.5 text-xs text-(--muted)">
                  On a course sold in dollars outside India, it takes off the
                  same share of the price.
                </p>
              ) : null}
            </div>
          </div>

          <div>
            <FieldLabel htmlFor="coupon-expires-at" required>
              Expires
            </FieldLabel>
            <ThemedDateTimePicker
              id="coupon-expires-at"
              value={expiresAt}
              onChange={setExpiresAt}
              ariaLabel="Expires"
              placeholder="dd/mm/yyyy --:--"
              className="w-full"
              triggerClassName="text-sm!"
            />
          </div>

          {isPending || courses.length > 0 || restrictedCourseIds.length > 0 ? (
            <div>
              <FieldLabel htmlFor="coupon-restrict-courses">Courses</FieldLabel>
              <div className={`${fieldClass} flex w-full items-center`}>
                <ThemedSelect
                  id="coupon-restrict-courses"
                  value=""
                  onValueChange={addRestrictedCourse}
                  options={availableCourseOptions}
                  searchable
                  searchPlaceholder="Search courses..."
                  defaultLimit={6}
                  disabled={availableCourseOptions.length === 0}
                  ariaLabel="Search courses"
                  className="w-full"
                  triggerClassName="h-11! p-0! bg-transparent! shadow-none! border-0! text-sm font-medium hover:bg-transparent! flex w-full items-center justify-between"
                />
              </div>
              {restrictedCourseIds.length > 0 ? (
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {restrictedCourseIds.map((courseId) => {
                    const course = courses.find((item) => item.id === courseId);
                    const label = course?.title ?? "Course";
                    return (
                      <span
                        key={courseId}
                        className="inline-flex max-w-full items-center gap-1 rounded-full border border-(--accent)/40 bg-(--accent)/12 py-1 pl-3 pr-1.5 text-xs font-semibold text-(--accent)"
                      >
                        <span className="truncate">{label}</span>
                        <button
                          type="button"
                          aria-label={`Remove ${label}`}
                          onClick={() => removeRestrictedCourse(courseId)}
                          className="flex size-5 shrink-0 items-center justify-center rounded-full hover:bg-(--accent)/20 cursor-pointer"
                        >
                          <X size={11} weight="bold" />
                        </button>
                      </span>
                    );
                  })}
                </div>
              ) : (
                <p className="mt-1.5 text-[12px] text-(--muted)">
                  Works on every course until you pick some.
                </p>
              )}
            </div>
          ) : null}

          <div className="border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] pt-4">
            <button
              type="button"
              aria-expanded={showMore}
              onClick={() => setShowMore((shown) => !shown)}
              className="flex min-h-11 w-full cursor-pointer items-center gap-2 text-left"
            >
              <CaretRight
                size={14}
                weight="bold"
                aria-hidden="true"
                className={`shrink-0 text-(--muted) transition-transform ${showMore ? "rotate-90" : ""}`}
              />
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-(--text)">
                  More options
                </span>
                {showMore ? null : (
                  <span className="block text-xs text-(--muted)">
                    {moreSummary}
                  </span>
                )}
              </span>
            </button>
          </div>

          {showMore ? (
            <>
              <div className="min-w-0">
                <FieldLabel htmlFor="coupon-title">Title</FieldLabel>
                <input
                  id="coupon-title"
                  type="text"
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  placeholder={code ? `${code} offer` : "Diwali Special Offer"}
                  className={`${fieldClass} w-full`}
                />
              </div>
              <div className="w-full min-w-0">
                <FieldLabel htmlFor="coupon-description">
                  Description
                </FieldLabel>
                <QuizRichTextField
                  label="Coupon description"
                  value={description}
                  onChange={(val) => setDescription(val.slice(0, 500))}
                  documentId={`coupon-${couponId ?? "new"}-description`}
                  placeholder="Flat 50% off on all courses this Diwali!"
                  minHeight="min-h-24"
                />
                <p className="mt-1 text-right text-[12px] text-(--muted)">
                  {description.length}/500
                </p>
              </div>

              <div>
                <FieldLabel htmlFor="coupon-starts-at" required>
                  Starts
                </FieldLabel>
                <ThemedDateTimePicker
                  id="coupon-starts-at"
                  value={startsAt}
                  onChange={setStartsAt}
                  ariaLabel="Starts"
                  placeholder="dd/mm/yyyy --:--"
                  className="w-full"
                  triggerClassName="text-sm!"
                />
              </div>

              <div className="grid gap-3">
                <div className="flex flex-wrap items-center gap-3">
                  <Switch
                    checked={hasUsageLimit}
                    onChange={setHasUsageLimit}
                    label="Set usage limit"
                  />
                  <span className="text-sm text-(--text)">
                    Set usage limit (optional)
                  </span>
                  <input
                    type="number"
                    min={1}
                    value={usageLimit}
                    disabled={!hasUsageLimit}
                    onChange={handleUsageLimitChange}
                    placeholder="2000"
                    className={`${fieldClass} w-24 disabled:opacity-40`}
                  />
                  <span className="text-[12px] text-(--muted)">
                    Maximum number of times this coupon can be redeemed
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <label
                    htmlFor="coupon-per-user-limit"
                    className="text-sm text-(--text)"
                  >
                    Limit per user
                  </label>
                  <input
                    id="coupon-per-user-limit"
                    type="number"
                    min={1}
                    value={perUserLimit}
                    onChange={handlePerUserLimitChange}
                    placeholder="1"
                    className={`${fieldClass} w-24`}
                  />
                  <span className="text-[12px] text-(--muted)">
                    Maximum uses per individual user
                  </span>
                </div>
              </div>

              {rateCourses.length > 0 || courseRates.length > 0 ? (
                <CouponCourseRatesField
                  courses={rateCourses}
                  rates={courseRates}
                  onChange={setCourseRates}
                  defaultLabel={
                    discountType === "percentage"
                      ? `${Number(discountValue) || 0}%`
                      : `₹${Number(discountValue) || 0} off`
                  }
                />
              ) : null}

              <div>
                <FieldLabel>What learners see</FieldLabel>
                <CouponTicketPreview
                  code={code}
                  title={title}
                  discountType={discountType}
                  discountValue={Number(discountValue) || 0}
                  expiresAt={expiresAt}
                  restrictedCoursesLabel={restrictedCoursesLabel}
                />
              </div>
            </>
          ) : null}
        </div>

        <div className="shrink-0 border-t border-(--border) p-4">
          {errorMessage ? (
            <p
              role="alert"
              className="m-0 mb-3 flex items-center gap-2 text-sm text-rose-500"
            >
              <WarningCircle size={18} weight="bold" className="shrink-0" />
              {errorMessage}
            </p>
          ) : null}
          <div className="flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onDone}
              className="h-10 cursor-pointer rounded-xl px-4 text-sm font-semibold text-(--muted) hover:text-(--text)"
            >
              Cancel
            </button>
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting ? (
                <CircleNotch size={16} className="animate-spin" />
              ) : null}
              {isEditMode ? "Save changes" : "Create coupon"}
            </Button>
          </div>
        </div>
      </form>
    </>
  );
}
