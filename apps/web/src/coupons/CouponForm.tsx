import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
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
import { ToggleSwitch } from "../components/ToggleSwitch";
import { useSidePanelVariant } from "../components/useSidePanelVariant";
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
import {
  escapeCloses,
  SidePanelHeader,
  UnsavedPanelGuard,
  useSidePanel,
} from "../components/SidePanel";
import { CouponTicket, CouponUsage } from "./CouponTicket";
import {
  CouponCourseRatesField,
  type CourseRateDraft,
} from "./CouponCourseRatesField";
import {
  clearGreyClass,
  couponMoneyToForm,
  formatCouponAmount,
  getCouponStatus,
  inputClass,
  isoToLocalDateTimeValue,
  parseLocalDateTime,
  sanitizeNumberInput,
  toCouponMoneyPayload,
  toLocalDateTimeValue,
} from "./couponHelpers";
import { couponLinkPath } from "./useCouponsFilter";
import { CopyShortLinkButton } from "../page-links/CopyShortLinkButton";
import { dateFieldFill } from "../components/formStyles";
import { isUuid, shortId } from "../components/addressIds";

/** Everything typed in the form and not saved yet. */
interface CouponDraft {
  code: string;
  discountType: "percentage" | "fixed";
  discountValue: number | "";
  startsAt: string;
  expiresAt: string;
  hasUsageLimit: boolean;
  usageLimit: number | "";
  perUserLimit: number | "";
  restrictedCourseIds: string[];
  courseRates: CourseRateDraft[];
  /** The values it was filled in with, as the form compares them. */
  savedValues: string | null | undefined;
  showMore: boolean;
}

/**
 * One opening of a coupon in the panel, from its press until it closes. The
 * page keeps it: when the window becomes a phone's, a tablet's or a desktop's
 * the form is drawn anew, with its typing or a save still on its way.
 */
export interface CouponOpening {
  draft: CouponDraft | null;
  /** The form on the screen now; none once it closed. */
  form: {
    close: () => void;
    saved: () => void;
    saveFailed: (message: string) => void;
  } | null;
  saving: boolean;
  /** Saved: it closes without a question. */
  finished: boolean;
}

/** Coupons whose save is on its way, also after their form was left. */
const savingOpenings = new Map<string, CouponOpening>();

const NO_CODE = "Type a code first";
const CODE_TAKEN = "This code is already used. Choose another one.";

/** Opened again during its own save, a coupon is still locked, as it was left. */
export const couponOpening = (couponId: string | null): CouponOpening =>
  savingOpenings.get(couponId ?? "") ?? {
    draft: null,
    form: null,
    saving: false,
    finished: false,
  };

export interface CouponFormProps {
  /** The coupon to edit; "create" for a new one. */
  couponId: string;
  setNotice?: (message: string) => void;
  openingRef: RefObject<CouponOpening>;
  /** What the list's search box holds, for the short link. */
  listSearch: string;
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
  return <span className="text-(--accent-ink,var(--accent))"> *</span>;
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

/** A limit's name and what it counts, to the left of its field. */
function LimitName({
  htmlFor,
  name,
  hint,
}: {
  htmlFor: string;
  name: string;
  hint: string;
}) {
  return (
    <label htmlFor={htmlFor} className="min-w-0 flex-1">
      <span className="block text-[13px] font-medium text-(--text)">
        {name}
      </span>
      <span className="block text-xs leading-4.25 text-(--muted)">{hint}</span>
    </label>
  );
}

const fieldClass = `${inputClass} h-11! rounded-xl text-sm!`;
// The date fields take the other fields' colours (inputClass).
const dateFieldClass = `h-11 rounded-xl! text-sm! ${dateFieldFill}`;
// A box around an input shows the input's focus, as the other fields do.
const boxedFieldClass = `${fieldClass} flex w-full items-center gap-2 focus-within:border-(--accent) focus-within:ring-2 focus-within:ring-(--accent)/20`;
const lineClass =
  "border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)]";

/**
 * A coupon, new or existing, in the Coupons page's side panel. What every
 * coupon needs is in view; the rest waits under More options.
 */
export function CouponForm({
  couponId,
  setNotice,
  openingRef,
  listSearch,
}: CouponFormProps) {
  const { close } = useSidePanel();
  const isEditMode = couponId !== "create";
  const phone = useSidePanelVariant() === "phone";
  const [searchParams] = useSearchParams();
  const presetCourseId = searchParams.get("courseId");
  const couponQuery = useCouponById(isEditMode ? couponId : null);
  // A mistyped address is no id at all, which the server refuses as a bad
  // request rather than "not found".
  const noSuchCoupon =
    couponQuery.error?.status === 404 || (!!couponId && !isUuid(couponId));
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

  const [draft] = useState(() => openingRef.current.draft);
  const [code, setCode] = useState(draft?.code ?? "");
  const [discountType, setDiscountType] = useState<"percentage" | "fixed">(
    draft?.discountType ?? "percentage",
  );
  const [discountValue, setDiscountValue] = useState<number | "">(
    draft?.discountValue ?? 20,
  );
  const [startsAt, setStartsAt] = useState(draft?.startsAt ?? defaultStart);
  const [expiresAt, setExpiresAt] = useState(draft?.expiresAt ?? defaultEnd);
  const [hasUsageLimit, setHasUsageLimit] = useState(
    draft?.hasUsageLimit ?? false,
  );
  const [usageLimit, setUsageLimit] = useState<number | "">(
    draft?.usageLimit ?? 2000,
  );
  // Every coupon has a per-user limit of at least 1; there is no "unlimited".
  // The switch that used to sit here saved a limit of 1 when turned off.
  const [perUserLimit, setPerUserLimit] = useState<number | "">(
    draft?.perUserLimit ?? 1,
  );
  const [restrictedCourseIds, setRestrictedCourseIds] = useState<string[]>(
    draft?.restrictedCourseIds ?? [],
  );
  const [courseRates, setCourseRates] = useState<CourseRateDraft[]>(
    draft?.courseRates ?? [],
  );
  // Bundle rules have no editor here; they are kept as they are on save.
  const [otherRules, setOtherRules] = useState<CouponDiscountRule[]>([]);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  // What is wrong with the code stands under its field, not at the bottom.
  const codeError =
    errorMessage === NO_CODE || errorMessage === CODE_TAKEN
      ? errorMessage
      : null;
  const [saving, setSaving] = useState(() => openingRef.current.saving);
  const [showMore, setShowMore] = useState(draft?.showMore ?? false);
  // The code can be scrolled out of sight, and its message with it.
  const showCodeField = () => document.getElementById("coupon-code")?.focus();
  const codeRefused = codeError !== null && !saving;
  useEffect(() => {
    if (codeRefused) showCodeField();
  }, [codeRefused]);

  // What the form held when it was filled in, to tell unsaved typing.
  const typedValues = {
    code,
    discountType,
    discountValue,
    startsAt,
    expiresAt,
    hasUsageLimit,
    usageLimit,
    perUserLimit,
    restrictedCourseIds,
    courseRates,
  };
  const values = JSON.stringify(typedValues);
  // Not filled in yet: undefined. Just filled in, to be read next: null.
  const [savedValues, setSavedValues] = useState<string | null | undefined>(
    draft?.savedValues,
  );
  const unsaved = savedValues != null && values !== savedValues;
  const unsavedRef = useRef(unsaved);
  unsavedRef.current = unsaved;
  // What was said about the old values goes once one of them is changed.
  useEffect(() => setErrorMessage(null), [values]);
  useEffect(() => {
    openingRef.current.draft = unsaved
      ? { ...typedValues, savedValues, showMore }
      : null;
    // Its save is in: what is typed from here on is asked about again.
    if (!unsaved) openingRef.current.finished = false;
  });
  useEffect(() => {
    const opening = openingRef.current;
    opening.form = {
      close,
      saved: () => {
        setSavedValues(null);
        setSaving(false);
      },
      saveFailed: (message) => {
        setErrorMessage(message);
        setSaving(false);
      },
    };
    return () => {
      opening.form = null;
    };
  }, [openingRef, close]);

  const handleDiscountTypeChange = (value: string) => {
    const nextType = value as "percentage" | "fixed";
    setDiscountType(nextType);
    setDiscountValue(
      sanitizeNumberInput(discountValue, {
        max: nextType === "percentage" ? 100 : 100000,
      }),
    );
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
      const rules = existingCoupon.discountRules ?? [];
      setOtherRules(rules.filter((rule) => rule.targetType !== "course"));
      // Read again meanwhile (its switch in the list, a new use): what is
      // being typed stays.
      if (unsavedRef.current) return;
      const money = couponMoneyToForm(existingCoupon);
      setCode(existingCoupon.code);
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
      setCourseRates(
        rules
          .filter((rule) => rule.targetType === "course")
          .map((rule) => ({
            courseId: rule.targetId,
            discountType: rule.discountType,
            discountValue: rule.discountValue,
            maxDiscountAmount: rule.maxDiscountAmount,
          })),
      );
      setErrorMessage(null);
      setSavedValues(null);
      return;
    }

    if (!isEditMode && !unsavedRef.current) {
      setCode(generateRandomCode());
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

  const bundleCount = existingCoupon?.restrictedBundleIds?.length ?? 0;
  const bundlesLabel =
    bundleCount > 0
      ? `${bundleCount} ${bundleCount === 1 ? "bundle" : "bundles"}`
      : null;
  const coursesLabel =
    restrictedCourseIds.length === 1
      ? (courses.find((item) => item.id === restrictedCourseIds[0])?.title ??
        "1 course")
      : restrictedCourseIds.length > 1
        ? `${restrictedCourseIds.length} courses`
        : bundlesLabel
          ? null
          : "All courses";
  const worksOn = [
    coursesLabel,
    bundlesLabel,
    courseRates.length > 0
      ? `${courseRates.length} at ${courseRates.length === 1 ? "its" : "their"} own discount`
      : null,
  ]
    .filter(Boolean)
    .join(", ");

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

  const titleOf = (courseId: string) =>
    courses.find((course) => course.id === courseId)?.title ?? "Course";

  const handleSubmit = async (event?: React.FormEvent) => {
    event?.preventDefault();
    const opening = openingRef.current;
    if (opening.saving) return;
    setErrorMessage(null);

    const cleanCode = code.trim().toUpperCase();
    if (!cleanCode) {
      setErrorMessage(NO_CODE);
      showCodeField();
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

    const limits = [hasUsageLimit ? usageLimit : "", perUserLimit];
    const wholeNumbers = [
      ...limits,
      ...courseRates.map((r) => r.discountValue),
    ];
    if (
      ![discountValue, ...wholeNumbers].every((n) =>
        Number.isInteger(Number(n)),
      )
    ) {
      if (Number.isInteger(discountValue)) setShowMore(true);
      setErrorMessage("Use whole numbers, without a decimal point.");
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

    if (hasUsageLimit && !usageLimit) {
      setShowMore(true);
      setErrorMessage("Type a usage limit, or switch it off.");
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
      if (
        restrictedCourseIds.length > 0 &&
        !restrictedCourseIds.includes(rate.courseId)
      ) {
        setShowMore(true);
        setErrorMessage(
          `${titleOf(rate.courseId)} has its own discount, but the coupon does not work on it. Add the course or remove its discount.`,
        );
        return;
      }
    }
    const discountRules: CouponDiscountRule[] = [
      ...courseRates.map((rate) => ({
        targetType: "course" as const,
        targetId: rate.courseId,
        discountType: rate.discountType,
        discountValue: Number(rate.discountValue),
        maxDiscountAmount: rate.maxDiscountAmount,
      })),
      ...otherRules,
    ];

    const money = toCouponMoneyPayload({
      discountType,
      discountValue: numericDiscountValue,
    });

    opening.saving = true;
    if (existingCoupon) savingOpenings.set(existingCoupon.id, opening);
    setSaving(true);
    try {
      if (existingCoupon) {
        // Only what was changed here: somebody else may have saved the rest
        // meanwhile. minOrderAmount, description and isActive have no field.
        const before = JSON.parse(savedValues ?? "{}") as Partial<
          typeof typedValues
        >;
        const changed = (...keys: (keyof typeof typedValues)[]) =>
          keys.some(
            (key) =>
              JSON.stringify(typedValues[key]) !== JSON.stringify(before[key]),
          );
        const payload: UpdateCouponRequest = {
          ...(changed("discountType", "discountValue") && {
            discountType,
            discountValue: money.discountValue,
          }),
          ...(changed("startsAt") && { startsAt: startDateObj.toISOString() }),
          ...(changed("expiresAt") && { expiresAt: endDateObj.toISOString() }),
          ...(changed("hasUsageLimit", "usageLimit") && {
            globalUsageLimit:
              hasUsageLimit && usageLimit ? Number(usageLimit) : null,
          }),
          ...(changed("perUserLimit") && {
            perUserLimit: perUserLimit ? Number(perUserLimit) : 1,
          }),
          ...(changed("restrictedCourseIds") && {
            restrictedCourseIds:
              restrictedCourseIds.length > 0 ? restrictedCourseIds : null,
          }),
          ...(changed("courseRates") && { discountRules }),
        };
        await updateMutation.mutateAsync({ id: existingCoupon.id, payload });
        setNotice?.(`${existingCoupon.code} saved`);
      } else {
        const payload: CreateCouponRequest = {
          code: cleanCode,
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
        setNotice?.(`${cleanCode} created`);
      }
      opening.finished = true;
      // Not when another coupon or page was opened meanwhile.
      opening.form?.close();
      // Its row pressed again before the page is drawn without it: the form
      // stays, so it must not stay locked.
      opening.form?.saved();
    } catch (err) {
      const failure = getApiError(err);
      const message =
        failure.code === "COUPON_CODE_ALREADY_EXISTS"
          ? CODE_TAKEN
          : failure.message;
      if (opening.form) opening.form.saveFailed(message);
      else setNotice?.(`${cleanCode} was not saved. ${message}`);
    } finally {
      opening.saving = false;
      if (existingCoupon) savingOpenings.delete(existingCoupon.id);
    }
  };

  const header = (
    <SidePanelHeader
      title={isEditMode ? "Edit coupon" : "New coupon"}
      actions={
        existingCoupon ? (
          <CopyShortLinkButton
            variant="panel"
            path={() =>
              couponLinkPath(`/coupons/${shortId(couponId)}`, listSearch)
            }
            setNotice={setNotice}
          />
        ) : null
      }
    />
  );

  if (isEditMode && !existingCoupon) {
    return (
      <>
        {header}
        {couponQuery.isError ? (
          <div className="p-5 text-sm">
            <p role="alert" className="m-0 mb-4 text-(--text)">
              {noSuchCoupon
                ? "This coupon does not exist."
                : "This coupon could not be loaded."}
            </p>
            {noSuchCoupon ? (
              <Button onClick={close}>Back to the list</Button>
            ) : (
              <Button onClick={() => void couponQuery.refetch()}>
                Try again
              </Button>
            )}
          </div>
        ) : (
          <CenteredLoadingSpinner label="Loading coupon" className="py-24" />
        )}
      </>
    );
  }

  // What is set under More options shows while they are folded.
  const moreSummary = [
    courseRates.length > 0
      ? `${courseRates.length} own ${courseRates.length === 1 ? "discount" : "discounts"}`
      : null,
    hasUsageLimit && usageLimit
      ? `${usageLimit.toLocaleString("en-IN")} ${usageLimit === 1 ? "use" : "uses"} in all`
      : null,
    `${perUserLimit || 1} per person`,
  ]
    .filter(Boolean)
    .join(", ");

  // The ticket shows what is typed, so also the status it would have.
  const typed = {
    discountType,
    discountValue: Number(discountValue) || 0,
  };
  const status = getCouponStatus({
    isActive: existingCoupon?.isActive ?? true,
    startsAt: parseLocalDateTime(startsAt) ?? new Date(),
    expiresAt: parseLocalDateTime(expiresAt) ?? new Date(8.64e15),
  });

  return (
    <>
      <UnsavedPanelGuard
        // A new coupon's suggested values can be saved as they are.
        unsaved={unsaved || saving}
        allows={() => openingRef.current.finished}
        // Sent already: leaving does not take it back, so no "it is lost".
        {...(saving && {
          title: "Leave while saving?",
          description:
            "This coupon is still being saved. Leaving does not stop that.",
        })}
      />
      {header}
      <form
        {...escapeCloses}
        aria-busy={saving}
        onSubmit={handleSubmit}
        noValidate
        className="flex min-h-0 flex-1 flex-col"
      >
        <div
          // What is typed during a save would be lost when it closes.
          inert={saving}
          className="flex min-h-0 flex-1 flex-col gap-4.25 overflow-y-auto px-5 py-4.5"
        >
          {/* Drawn anew when a save starts: an open calendar or menu lies
              outside the locked fields, and closes with them. */}
          <div key={String(saving)} className="contents">
            <div>
              <CouponTicket
                {...typed}
                status={status}
                code={code}
                worksOn={worksOn}
                expiresAt={expiresAt}
                setNotice={setNotice}
              />
              {existingCoupon?.redemptionCount === undefined ? null : (
                <CouponUsage
                  used={existingCoupon.redemptionCount}
                  limit={hasUsageLimit && usageLimit ? usageLimit : undefined}
                />
              )}
            </div>
            <div className="min-w-0">
              <FieldLabel htmlFor="coupon-code" required>
                Coupon Code
              </FieldLabel>
              <div className={boxedFieldClass}>
                <input
                  id="coupon-code"
                  type="text"
                  value={code}
                  disabled={isEditMode}
                  // Not on a phone: its keyboard would cover the form.
                  autoFocus={!isEditMode && !phone}
                  aria-invalid={codeError ? true : undefined}
                  aria-describedby={codeError ? "coupon-code-error" : undefined}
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
                  className="w-full min-w-0 border-0 bg-transparent text-sm! font-semibold! uppercase outline-none disabled:opacity-60"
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
              {codeError ? (
                <p
                  id="coupon-code-error"
                  role="alert"
                  className="mt-1.5 text-[12px] text-(--danger)"
                >
                  {codeError}
                </p>
              ) : (
                <p className="mt-1.5 text-[12px] text-(--muted)">
                  Use uppercase letters, numbers only
                </p>
              )}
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
                    triggerClassName="h-11! p-0! bg-transparent! shadow-none! border-0! text-sm! font-medium! hover:bg-transparent! flex w-full items-center justify-between"
                  />
                </div>
              </div>
              <div className="min-w-0">
                <FieldLabel htmlFor="coupon-discount-value" required>
                  Discount Value
                </FieldLabel>
                <div className={boxedFieldClass}>
                  <input
                    id="coupon-discount-value"
                    type="number"
                    min={1}
                    max={discountType === "percentage" ? 100 : 100000}
                    value={discountValue}
                    onChange={handleDiscountValueChange}
                    placeholder={discountType === "percentage" ? "20" : "500"}
                    required
                    className="w-full min-w-0 border-0 bg-transparent text-sm! outline-none"
                  />
                  <span className={`text-sm font-semibold ${clearGreyClass}`}>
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
                triggerClassName={dateFieldClass}
              />
            </div>

            {isPending ||
            courses.length > 0 ||
            restrictedCourseIds.length > 0 ? (
              <div>
                <FieldLabel htmlFor="coupon-restrict-courses">
                  Courses
                </FieldLabel>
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
                    triggerClassName="h-11! p-0! bg-transparent! shadow-none! border-0! text-sm! font-medium! hover:bg-transparent! flex w-full items-center justify-between"
                  />
                </div>
                {restrictedCourseIds.length > 0 ? (
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {restrictedCourseIds.map((courseId) => {
                      const course = courses.find(
                        (item) => item.id === courseId,
                      );
                      const label = course?.title ?? "Course";
                      return (
                        <span
                          key={courseId}
                          className="inline-flex max-w-full items-center gap-1 rounded-full border border-(--accent)/40 bg-(--accent)/12 py-1 pl-3 pr-1.5 text-xs font-semibold text-(--accent-ink,var(--accent))"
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
                    {bundlesLabel
                      ? `Works on ${bundlesLabel} only, until you pick courses.`
                      : "Works on every course until you pick some."}
                  </p>
                )}
              </div>
            ) : null}

            <div className={`${lineClass} pt-2`}>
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
                {rateCourses.length > 0 || courseRates.length > 0 ? (
                  <>
                    <CouponCourseRatesField
                      courses={rateCourses}
                      titleOf={titleOf}
                      rates={courseRates}
                      onChange={setCourseRates}
                      defaultLabel={formatCouponAmount(typed)}
                    />
                    <div className={lineClass} />
                  </>
                ) : null}

                <div>
                  <FieldLabel htmlFor="coupon-starts-at" required>
                    Starts at
                  </FieldLabel>
                  <ThemedDateTimePicker
                    id="coupon-starts-at"
                    value={startsAt}
                    onChange={setStartsAt}
                    ariaLabel="Starts at"
                    placeholder="dd/mm/yyyy --:--"
                    className="w-full"
                    triggerClassName={dateFieldClass}
                  />
                </div>

                <div className="flex items-center gap-3">
                  <LimitName
                    htmlFor="coupon-usage-limit"
                    name="Set usage limit"
                    hint="Uses in all, by everyone"
                  />
                  <ToggleSwitch
                    size="small"
                    checked={hasUsageLimit}
                    onChange={setHasUsageLimit}
                    label="Set usage limit"
                  />
                  <input
                    id="coupon-usage-limit"
                    type="number"
                    min={1}
                    value={usageLimit}
                    disabled={!hasUsageLimit}
                    onChange={handleUsageLimitChange}
                    placeholder="2000"
                    className={`${fieldClass} w-21 shrink-0 disabled:opacity-40`}
                  />
                </div>
                <div className="flex items-center gap-3">
                  <LimitName
                    htmlFor="coupon-per-user-limit"
                    name="Limit per user"
                    hint="Uses by one person"
                  />
                  <input
                    id="coupon-per-user-limit"
                    type="number"
                    min={1}
                    value={perUserLimit}
                    onChange={handlePerUserLimitChange}
                    placeholder="1"
                    className={`${fieldClass} w-21 shrink-0`}
                  />
                </div>
              </>
            ) : null}
          </div>
        </div>

        <div className={`${lineClass} shrink-0 px-5 py-4`}>
          {errorMessage && !codeError ? (
            <p
              role="alert"
              className="m-0 mb-3 flex items-center gap-2 text-sm text-rose-700 [:root[data-theme=dark]_&]:text-rose-400"
            >
              <WarningCircle size={18} weight="bold" className="shrink-0" />
              {errorMessage}
            </p>
          ) : null}
          <div className="flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={close}
              className="h-10 cursor-pointer rounded-xl px-4 text-sm font-semibold text-(--muted) hover:text-(--text)"
            >
              Cancel
            </button>
            <Button type="submit" disabled={saving}>
              {saving ? (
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
