import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LightbulbIcon as Lightbulb } from "@phosphor-icons/react/Lightbulb";
import { TagIcon as Tag } from "@phosphor-icons/react/Tag";
import {
  useCourseQuizPricing,
  useSetQuizCoursePricing,
} from "../services/quizzes";
import { Button } from "../components/Button";
import { ChoiceButtons } from "../components/lesson-editor/ChoiceButtons";
import { CourseEditSection } from "./course-edit/CourseEditSection";
import { PriceField } from "./course-edit/pricing/PriceField";
import { useReportSave } from "./course-edit/useCourseSaveState";

/** What a new paid quiz pass costs until it is changed. */
const DEFAULT_PASS_PRICE = "499";

function getCurrencySymbol(code: string): string {
  try {
    return (
      new Intl.NumberFormat(undefined, {
        style: "currency",
        currency: code,
      })
        .formatToParts(0)
        .find((part) => part.type === "currency")?.value ||
      (code === "INR" ? "₹" : "$")
    );
  } catch {
    return code === "INR" ? "₹" : code === "USD" ? "$" : code;
  }
}

export interface CourseQuizPricingCardProps {
  courseId: string | null;
  courseCurrency?: string;
  onNavigateTab?: (tab: string) => void;
}

export function CourseQuizPricingCard({
  courseId,
  courseCurrency = "INR",
}: CourseQuizPricingCardProps) {
  const pricingQuery = useCourseQuizPricing(courseId);
  const savedPricing = pricingQuery.data;
  const saveMutation = useSetQuizCoursePricing();

  const initialPricingType =
    savedPricing?.pricingType === "paid" ? "paid" : "free";
  const initialPrice =
    savedPricing && savedPricing.price > 0 ? String(savedPricing.price) : "";
  const initialSalePrice =
    savedPricing?.salePrice && savedPricing.salePrice > 0
      ? String(savedPricing.salePrice)
      : "";

  const [pricingType, setPricingType] = useState<"free" | "paid">(
    initialPricingType,
  );
  const [priceInput, setPriceInput] = useState(initialPrice);
  const [salePriceInput, setSalePriceInput] = useState(initialSalePrice);
  // Saving and saved show once, in the top bar's save state.
  const reportSave = useReportSave("course-quiz-pricing");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const timerRef = useRef<number | null>(null);
  const hasUserEditedRef = useRef(false);
  // "Try again" in the top bar: sends the price the card holds now.
  const retryRef = useRef<() => void>(() => {});

  // Sync with server data when it loads if user hasn't typed locally
  useEffect(() => {
    if (hasUserEditedRef.current) return;
    if (savedPricing) {
      setPricingType(savedPricing.pricingType === "paid" ? "paid" : "free");
      setPriceInput(savedPricing.price > 0 ? String(savedPricing.price) : "");
      setSalePriceInput(
        savedPricing.salePrice && savedPricing.salePrice > 0
          ? String(savedPricing.salePrice)
          : "",
      );
    }
  }, [savedPricing]);

  // Validation
  const validationError = useMemo(() => {
    if (pricingType !== "paid") return null;
    const numPrice = Number(priceInput);
    if (
      !priceInput.trim() ||
      isNaN(numPrice) ||
      numPrice <= 0 ||
      !Number.isInteger(numPrice)
    ) {
      return "Price must be a whole number greater than 0.";
    }
    if (salePriceInput.trim()) {
      const numSale = Number(salePriceInput);
      if (isNaN(numSale) || numSale <= 0 || !Number.isInteger(numSale)) {
        return "Sale price must be a positive whole number.";
      }
      if (numSale >= numPrice) {
        return "Sale price must be strictly lower than regular price.";
      }
    }
    return null;
  }, [pricingType, priceInput, salePriceInput]);

  const performSave = useCallback(
    async (nextType: "free" | "paid", nextPrice: string, nextSale: string) => {
      if (!courseId) return;

      if (nextType === "paid") {
        const numPrice = Number(nextPrice);
        if (
          !nextPrice.trim() ||
          isNaN(numPrice) ||
          numPrice <= 0 ||
          !Number.isInteger(numPrice)
        ) {
          return;
        }
        if (nextSale.trim()) {
          const numSale = Number(nextSale);
          if (
            isNaN(numSale) ||
            numSale <= 0 ||
            numSale >= numPrice ||
            !Number.isInteger(numSale)
          ) {
            return;
          }
        }
      }

      reportSave("saving");
      setErrorMessage(null);

      try {
        const payload = {
          pricingType: nextType,
          price: nextType === "paid" ? Number(nextPrice) : 0,
          salePrice:
            nextType === "paid" && nextSale.trim() ? Number(nextSale) : null,
        };

        // One course-level price covers every quiz in the course.
        await saveMutation.mutateAsync({ courseId, payload });

        reportSave("saved");
      } catch (err: unknown) {
        // The card still holds the price: "Try again" sends it, and so
        // does typing again or leaving the field.
        reportSave({ failed: true, retry: () => retryRef.current() });
        const msg =
          err && typeof err === "object" && "message" in err
            ? String((err as { message: unknown }).message)
            : "Failed to save quiz pricing";
        setErrorMessage(msg);
      }
    },
    [courseId, saveMutation, reportSave],
  );

  const scheduleSave = useCallback(
    (nextType: "free" | "paid", nextPrice: string, nextSale: string) => {
      hasUserEditedRef.current = true;
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      timerRef.current = window.setTimeout(() => {
        void performSave(nextType, nextPrice, nextSale);
      }, 700);
    },
    [performSave],
  );

  retryRef.current = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    void performSave(pricingType, priceInput, salePriceInput);
  };

  const numPrice = Number(priceInput);
  const numSale = Number(salePriceInput);
  const hasDiscount =
    pricingType === "paid" &&
    !isNaN(numPrice) &&
    !isNaN(numSale) &&
    numPrice > 0 &&
    numSale > 0 &&
    numSale < numPrice;
  const discountPercent = hasDiscount
    ? Math.round(((numPrice - numSale) / numPrice) * 100)
    : 0;

  const symbol = getCurrencySymbol(courseCurrency);
  const priceError =
    validationError && !validationError.startsWith("Sale price")
      ? validationError
      : null;
  // Emptying the field of a price already on sale does not make it free.
  const waitsForPrice =
    !priceInput.trim() && savedPricing?.pricingType !== "paid";
  const saleError =
    validationError && validationError.startsWith("Sale price")
      ? validationError
      : null;

  return (
    <CourseEditSection
      colour="yellow"
      icon={Lightbulb}
      title="Course quiz pricing"
      purpose="Whether the course quizzes cost extra"
    >
      {!courseId ? (
        <p className="m-0 text-[calc(0.8125rem*var(--le-scale,1))] text-(--le-text-3)">
          Save course basics before configuring quiz pricing.
        </p>
      ) : pricingQuery.isError ? (
        <div className="flex flex-col gap-3">
          <p className="m-0 text-[calc(0.8125rem*var(--le-scale,1))] font-medium text-(--danger)">
            Unable to load quiz pricing.{" "}
            {pricingQuery.error?.message ?? "Please try again."}
          </p>
          <Button
            type="button"
            onClick={() => void pricingQuery.refetch()}
            className="w-fit"
          >
            Retry
          </Button>
        </div>
      ) : (
        <>
          <ChoiceButtons<"free" | "paid">
            label="Course quiz pricing"
            touchSize
            value={pricingType}
            onChange={(next) => {
              hasUserEditedRef.current = true;
              setPricingType(next);
              if (next === "free") {
                void performSave("free", priceInput, salePriceInput);
                return;
              }
              // Without a price yet, this waits: typing one saves it.
              void performSave("paid", priceInput, salePriceInput);
            }}
            options={[
              { value: "free", label: "Free, included in the course" },
              { value: "paid", label: "Paid, course quiz pass" },
            ]}
          />
          <p className="m-0 text-[calc(0.8125rem*var(--le-scale,1))] leading-normal text-(--le-text-2)">
            {pricingType === "paid"
              ? "Learners buy one pass that opens every quiz in this course."
              : "Every quiz in this course comes with the course."}
          </p>
          {pricingType === "paid" ? (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                <PriceField
                  id="course-quiz-pass-price"
                  label="Quiz pass price"
                  symbol={symbol}
                  value={priceInput}
                  placeholder={DEFAULT_PASS_PRICE}
                  disabled={false}
                  error={waitsForPrice ? null : priceError}
                  onChange={(value) => {
                    const val = value.replace(/\D/g, "");
                    setPriceInput(val);
                    scheduleSave(pricingType, val, salePriceInput);
                  }}
                  onBlur={() =>
                    void performSave(pricingType, priceInput, salePriceInput)
                  }
                />
                <PriceField
                  id="course-quiz-pass-sale-price"
                  label="Quiz pass sale price"
                  symbol={symbol}
                  value={salePriceInput}
                  placeholder="Optional"
                  disabled={false}
                  error={saleError}
                  onChange={(value) => {
                    const val = value.replace(/\D/g, "");
                    setSalePriceInput(val);
                    scheduleSave(pricingType, priceInput, val);
                  }}
                  onBlur={() =>
                    void performSave(pricingType, priceInput, salePriceInput)
                  }
                />
              </div>
              <div className="flex flex-wrap items-center gap-3">
                {hasDiscount ? (
                  <span className="inline-flex items-center gap-1 rounded-md bg-[color-mix(in_srgb,var(--status-live)_14%,transparent)] px-2 py-0.5 text-xs font-bold whitespace-nowrap text-(--status-live)">
                    <Tag size={13} weight="bold" aria-hidden="true" />
                    {discountPercent}% off
                  </span>
                ) : null}
                <p className="m-0 text-[calc(0.8125rem*var(--le-scale,1))] text-(--le-text-3)">
                  {waitsForPrice
                    ? "Type a price to make the quizzes paid. Until then they stay free."
                    : "Changes to the price are saved as you type."}
                </p>
              </div>
            </>
          ) : null}
          {errorMessage ? (
            <p
              role="alert"
              className="m-0 text-[calc(0.8125rem*var(--le-scale,1))] font-medium text-(--danger)"
            >
              {errorMessage}
            </p>
          ) : null}
        </>
      )}
    </CourseEditSection>
  );
}
