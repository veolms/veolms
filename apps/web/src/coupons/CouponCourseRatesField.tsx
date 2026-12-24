import { XIcon as X } from "@phosphor-icons/react/X";
import { ThemedSelect } from "../ThemedSelect";
import { inputClass, sanitizeNumberInput } from "./couponHelpers";

/** One course's own discount under the coupon, as the form edits it. */
export interface CourseRateDraft {
  courseId: string;
  discountType: "percentage" | "fixed";
  discountValue: number | "";
  /** The most it takes off. Not edited here, only kept. */
  maxDiscountAmount: number | null;
}

const fieldClass = `${inputClass} h-11! rounded-xl text-sm!`;
const selectTriggerClass =
  "h-11! p-0! bg-transparent! shadow-none! border-0! text-sm! font-medium! hover:bg-transparent! flex w-full items-center justify-between";

const rateTypeOptions: readonly [string, string][] = [
  ["percentage", "%"],
  ["fixed", "₹ off"],
];

/**
 * Gives some courses their own discount under one coupon (HAPPYDIWALI: 40%
 * on Node.js, 50% on everything else). The coupon's own discount stays the
 * default for every other course it applies to.
 */
export function CouponCourseRatesField({
  courses,
  titleOf,
  rates,
  onChange,
  defaultLabel,
}: {
  /** Courses the coupon applies to, so only those can have a rate. */
  courses: ReadonlyArray<{ id: string; title: string }>;
  titleOf: (courseId: string) => string;
  rates: readonly CourseRateDraft[];
  onChange: (rates: CourseRateDraft[]) => void;
  /** The coupon's own discount, e.g. "20%". */
  defaultLabel: string;
}) {
  const options = courses
    .filter((course) => !rates.some((rate) => rate.courseId === course.id))
    .map((course) => [course.id, course.title] as const);

  const update = (courseId: string, patch: Partial<CourseRateDraft>) =>
    onChange(
      rates.map((rate) =>
        rate.courseId === courseId ? { ...rate, ...patch } : rate,
      ),
    );

  return (
    <div>
      <span className="mb-1.5 block text-[13px] font-medium text-(--text)">
        Different discount per course
      </span>
      <p className="mt-0 mb-2.5 text-[12px] text-(--muted)">
        Courses not listed here get the coupon&apos;s discount ({defaultLabel}
        ).
      </p>

      {rates.length > 0 ? (
        <ul className="m-0 mb-2.5 grid list-none gap-2 p-0">
          {rates.map((rate) => {
            const title = titleOf(rate.courseId);
            return (
              <li
                key={rate.courseId}
                className="grid grid-cols-[minmax(0,1fr)_auto_auto_auto] items-center gap-1.5"
              >
                <span className="truncate text-sm text-(--text)">{title}</span>
                <input
                  type="number"
                  min={1}
                  max={rate.discountType === "percentage" ? 100 : 100000}
                  value={rate.discountValue}
                  onChange={(event) =>
                    update(rate.courseId, {
                      discountValue: sanitizeNumberInput(event.target.value, {
                        max: rate.discountType === "percentage" ? 100 : 100000,
                      }),
                    })
                  }
                  aria-label={`Discount for ${title}`}
                  className={`${fieldClass} w-17 px-2!`}
                />
                <div className={`${fieldClass} flex w-23 items-center`}>
                  <ThemedSelect
                    value={rate.discountType}
                    onValueChange={(value) => {
                      const discountType =
                        value as CourseRateDraft["discountType"];
                      update(rate.courseId, {
                        discountType,
                        discountValue: sanitizeNumberInput(rate.discountValue, {
                          max: discountType === "percentage" ? 100 : 100000,
                        }),
                      });
                    }}
                    options={rateTypeOptions}
                    ariaLabel={`Discount type for ${title}`}
                    triggerClassName={selectTriggerClass}
                  />
                </div>
                <button
                  type="button"
                  aria-label={`Remove the discount for ${title}`}
                  onClick={() =>
                    onChange(rates.filter((r) => r.courseId !== rate.courseId))
                  }
                  className="flex h-11 w-7 items-center justify-center rounded-lg text-(--muted) hover:bg-(--accent)/12 hover:text-(--text) cursor-pointer"
                >
                  <X size={14} weight="bold" />
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}

      <div className={`${fieldClass} flex w-full items-center`}>
        <ThemedSelect
          id="coupon-course-rate-add"
          value=""
          onValueChange={(courseId) => {
            if (!courseId) return;
            onChange([
              ...rates,
              {
                courseId,
                discountType: "percentage",
                discountValue: "",
                maxDiscountAmount: null,
              },
            ]);
          }}
          options={options}
          searchable
          searchPlaceholder="Search courses..."
          defaultLimit={6}
          disabled={options.length === 0}
          ariaLabel="Add a course with its own discount"
          className="w-full"
          triggerClassName={selectTriggerClass}
        />
      </div>
    </div>
  );
}
