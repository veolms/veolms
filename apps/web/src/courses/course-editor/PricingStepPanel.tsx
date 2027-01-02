import { useId, useMemo, useState, type ReactNode } from "react";
import { GlobeIcon as Globe } from "@phosphor-icons/react/Globe";
import { TagIcon as Tag } from "@phosphor-icons/react/Tag";
import { Checkbox } from "../../components/Checkbox";
import {
  DescribedSelect,
  type DescribedSelectOption,
} from "../../components/lesson-editor/DescribedSelect";
import { Notice } from "../../components/lesson-editor/Notice";
import { Switch } from "../../home-page-settings/homePageSettingsControls";
import { useCapabilities } from "../../services/authorization";
import { CourseQuizPricingCard } from "../CourseQuizPricingCard";
import {
  CourseEditSection,
  SWITCH_PHONE_TOUCH,
} from "../course-edit/CourseEditSection";
import { MoreWaysToSell } from "../course-edit/pricing/MoreWaysToSell";
import { PriceField } from "../course-edit/pricing/PriceField";
import { type CourseWizardStepId, parseWizardTab } from "./wizardSteps";
import {
  type PricingControlKey,
  FieldSaveFailedMark,
} from "./statusIndicators";
import {
  type PricingField,
  type PricingFormState,
  getCurrencySymbol,
  validatePricing,
} from "./pricingState";

export interface PricingStepPanelProps {
  /** Why the price was not saved on leaving the part (cleared by typing). */
  pricingValidationError: string | null;
  getPricingControlDisplayStatus: (
    controlKey: PricingControlKey,
  ) => "saving" | "saved" | "failed" | null;
  pricing: PricingFormState;
  /** The form differs from the saved price: its errors show as typed. */
  isPricingDirty: boolean;
  handleCurrencyChange: (val: string) => Promise<void>;
  currencyOptions: (readonly [
    string,
    string,
    ({ searchKeywords?: string } | undefined)?,
  ])[];
  isSavingPricing: boolean;
  isPricingControlSaving: (controlKey: string) => boolean;
  handleSellingPriceChange: (val: string) => void;
  flushPricingPersistence: () => Promise<void>;
  handleOriginalPriceChange: (val: string) => void;
  handleInternationalPriceChange: (
    field: "internationalSellingPrice" | "internationalOriginalPrice",
    val: string,
  ) => void;
  handleInternationalAutoChange: (checked: boolean) => void;
  handleShowDiscountBadgeChange: (checked: boolean) => void;
  handleLinkedOnlyChange: (checked: boolean) => void;
  handleEmiPartsChange: (emiParts: PricingFormState["emiParts"]) => void;
  currentCourseId: string | null;
  navigateToStep: (destination: CourseWizardStepId) => Promise<void>;
  /** A price change waiting for "Save price" (published course). */
  stagedBar?: ReactNode;
  /** The person may change the price (linked courses, partial access read). */
  readsSellRows?: boolean;
}

/** The discount the two prices give, in whole percent; 0 for none. */
function discountPercent(pricing: PricingFormState): number {
  const sell = parseFloat(pricing.sellingPrice.replace(/,/g, ""));
  const orig = parseFloat(pricing.originalPrice.replace(/,/g, ""));
  if (isNaN(sell) || isNaN(orig) || sell < 0 || orig <= sell) return 0;
  return Math.round(((orig - sell) / orig) * 100);
}

/**
 * The Pricing part (spec §9): "Price details", "International price",
 * "Course quiz pricing", then "More ways to sell this course". With
 * "Linked course only" on, the price sections close and a note says why.
 */
export function PricingStepPanel({
  pricingValidationError,
  getPricingControlDisplayStatus,
  pricing,
  isPricingDirty,
  handleCurrencyChange,
  currencyOptions,
  isSavingPricing,
  isPricingControlSaving,
  handleSellingPriceChange,
  flushPricingPersistence,
  handleOriginalPriceChange,
  handleInternationalPriceChange,
  handleInternationalAutoChange,
  handleShowDiscountBadgeChange,
  handleLinkedOnlyChange,
  handleEmiPartsChange,
  currentCourseId,
  navigateToStep,
  stagedBar,
  readsSellRows = true,
}: PricingStepPanelProps) {
  // Quiz pricing is read and saved with quiz.settings.update.
  const setsQuizPricing = useCapabilities().can("quiz.settings.update");
  const currency = pricing.currency || "INR";
  const symbol = getCurrencySymbol(currency);
  // A price that cannot be saved says why under its field as it is typed
  // (drafts too), or after leaving the part refused it.
  const check = validatePricing(pricing);
  const shownError =
    !check.isValid && (isPricingDirty || pricingValidationError) ? check : null;
  const errorFor = (field: PricingField) =>
    shownError?.field === field ? shownError.error : null;
  const fieldsOff = isSavingPricing || isPricingControlSaving("pricingType");
  const percent = discountPercent(pricing);
  // The badge checkbox is off without a discount; the chip says why.
  const discountChipId = useId();
  const failedMark = (key: PricingControlKey) => (
    <FieldSaveFailedMark
      status={getPricingControlDisplayStatus(key)}
      testId={`pricing-field-status-${key}`}
    />
  );
  // Every price control is saved in one request, so its failure has one
  // mark: drawn beside the control that was changed last (looks only).
  const [lastChanged, setLastChanged] = useState<
    "details" | "international" | "linked" | "emi"
  >("details");
  const detailsMark = (where: typeof lastChanged) =>
    lastChanged === where ? failedMark("pricingDetails") : null;

  const currencyChoices = useMemo<DescribedSelectOption<string>[]>(
    () =>
      currencyOptions.map(([code, label, extra]) => ({
        value: code,
        label,
        description: `Shown as ${getCurrencySymbol(code)}1,999`,
        searchKeywords: extra?.searchKeywords,
      })),
    [currencyOptions],
  );

  // A new coupon for this course, in a new tab: the editor stays open here,
  // so the coupon page has nothing to return to.
  const couponsHref = currentCourseId
    ? `/coupons/create?${new URLSearchParams({ courseId: currentCourseId }).toString()}`
    : "/coupons/create";

  return (
    <div className="flex w-full min-w-0 flex-col gap-4">
      <CourseEditSection
        colour="green"
        icon={Tag}
        title="Price details"
        purpose="A price of 0 makes the course free"
        trailing={detailsMark("details")}
      >
        {pricing.linkedOnly ? (
          <Notice title="This course is not for sale on its own">
            It has no price and is hidden from the course list. Learners get it
            through a course that links it. Turn off “Linked course only” below
            to give it a price.
          </Notice>
        ) : (
          <>
            <div
              className="@container"
              onChangeCapture={() => setLastChanged("details")}
            >
              {/* On a phone the currency takes the row and the two prices
                  share the next one, as on the Narrow board. */}
              <div className="grid grid-cols-2 gap-x-3 gap-y-4 @xl:grid-cols-3 @xl:gap-x-4">
                <div className="col-span-2 flex min-w-0 flex-col gap-2 @xl:col-span-1 [&_[role=combobox]]:min-h-10! max-sm:[&_[role=combobox]]:min-h-11!">
                  <span className="flex items-center gap-2">
                    <span className="text-[calc(0.84375rem*var(--le-scale,1))] font-semibold text-(--text)">
                      Currency
                    </span>
                    {failedMark("currency")}
                  </span>
                  <DescribedSelect<string>
                    ariaLabel="Currency"
                    triggerRole="combobox"
                    value={currency}
                    onValueChange={(value) => {
                      setLastChanged("details");
                      void handleCurrencyChange(value);
                    }}
                    options={currencyChoices}
                    disabled={fieldsOff || isPricingControlSaving("currency")}
                    searchable
                    searchPlaceholder="Search currencies by name or code..."
                  />
                </div>
                <PriceField
                  id="selling-price"
                  label="Selling price"
                  symbol={symbol}
                  value={pricing.sellingPrice}
                  placeholder="1999"
                  disabled={fieldsOff}
                  error={errorFor("sellingPrice")}
                  status={failedMark("sellingPrice")}
                  hint="What learners pay. 0 makes it free."
                  onChange={handleSellingPriceChange}
                  onBlur={() => void flushPricingPersistence()}
                />
                <PriceField
                  id="original-price"
                  label="Original price"
                  symbol={symbol}
                  value={pricing.originalPrice}
                  placeholder="2999"
                  disabled={fieldsOff}
                  error={errorFor("originalPrice")}
                  status={failedMark("originalPrice")}
                  hint="Optional. Shown struck through."
                  onChange={handleOriginalPriceChange}
                  onBlur={() => void flushPricingPersistence()}
                />
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span
                id={discountChipId}
                className={`inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[calc(0.78125rem*var(--le-scale,1))] font-bold whitespace-nowrap ${
                  percent > 0
                    ? "bg-[color-mix(in_srgb,var(--status-live)_14%,transparent)] text-(--status-live)"
                    : "bg-[color-mix(in_srgb,var(--text)_7%,transparent)] text-(--le-text-3)"
                }`}
              >
                <Tag size={13} weight="bold" aria-hidden="true" />
                {percent > 0 ? `${percent}% off` : "No discount"}
              </span>
              <span className="text-[calc(0.8125rem*var(--le-scale,1))] text-(--le-text-3)">
                Worked out from the two prices
              </span>
              <Checkbox
                onCheckedChange={(checked) => {
                  setLastChanged("details");
                  handleShowDiscountBadgeChange(checked);
                }}
                id="pricing-show-discount-badge"
                className="-ml-2.5 basis-full max-sm:min-h-11 sm:ml-auto sm:basis-auto"
                checked={percent > 0 && pricing.showDiscountBadge}
                disabled={percent === 0}
                describedBy={percent === 0 ? discountChipId : undefined}
                label="Show the discount badge on the course card"
              />
            </div>
          </>
        )}
        {/* Under the fields it is about, as on the Pricing board. */}
        {stagedBar}
      </CourseEditSection>

      {pricing.linkedOnly ? null : (
        <CourseEditSection
          colour="sky"
          icon={Globe}
          title="International price"
          purpose="For buyers outside India, in US dollars"
          trailing={detailsMark("international")}
        >
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <p className="m-0 text-[calc(0.84375rem*var(--le-scale,1))] font-semibold text-(--text)">
                Set automatically
              </p>
              <p className="m-0 mt-0.5 text-[calc(0.8125rem*var(--le-scale,1))] leading-normal text-(--le-text-2)">
                {pricing.internationalAuto
                  ? "Worked out from the price above at today's rate, rounded up to .99. Typing a price here turns this off."
                  : `Off: buyers outside India pay the prices below. Leave both empty to sell in ${currency} everywhere.`}
              </p>
            </div>
            <Switch
              checked={pricing.internationalAuto}
              onChange={(checked) => {
                setLastChanged("international");
                handleInternationalAutoChange(checked);
              }}
              label="Set automatically"
              className={SWITCH_PHONE_TOUCH}
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <PriceField
              id="international-selling-price"
              label="Sale price (USD)"
              symbol="$"
              inputMode="decimal"
              value={pricing.internationalSellingPrice}
              placeholder="43.99"
              disabled={fieldsOff}
              error={errorFor("internationalSellingPrice")}
              status={failedMark("internationalSellingPrice")}
              onChange={(value) => {
                setLastChanged("international");
                handleInternationalPriceChange(
                  "internationalSellingPrice",
                  value,
                );
              }}
              onBlur={() => void flushPricingPersistence()}
            />
            <PriceField
              id="international-original-price"
              label="Price before discount (USD)"
              symbol="$"
              inputMode="decimal"
              value={pricing.internationalOriginalPrice}
              placeholder="64.99"
              disabled={fieldsOff}
              error={errorFor("internationalOriginalPrice")}
              status={failedMark("internationalOriginalPrice")}
              onChange={(value) => {
                setLastChanged("international");
                handleInternationalPriceChange(
                  "internationalOriginalPrice",
                  value,
                );
              }}
              onBlur={() => void flushPricingPersistence()}
            />
          </div>
          <p className="m-0 text-[calc(0.78125rem*var(--le-scale,1))] leading-normal text-(--le-text-3)">
            Coupons with a fixed amount off are in rupees; for these buyers they
            take off the same share of the price.
          </p>
        </CourseEditSection>
      )}

      {setsQuizPricing ? (
        <CourseQuizPricingCard
          courseId={currentCourseId}
          courseCurrency={currency}
          onNavigateTab={(tab) => {
            const stepId = parseWizardTab(tab);
            if (stepId) void navigateToStep(stepId);
          }}
        />
      ) : null}

      <MoreWaysToSell
        courseId={currentCourseId}
        linkedOnly={pricing.linkedOnly}
        onLinkedOnlyChange={(checked) => {
          setLastChanged("linked");
          handleLinkedOnlyChange(checked);
        }}
        linkedOnlyStatus={detailsMark("linked")}
        emiParts={pricing.emiParts}
        onEmiPartsChange={(emiParts) => {
          setLastChanged("emi");
          handleEmiPartsChange(emiParts);
        }}
        emiStatus={detailsMark("emi")}
        readsSellRows={readsSellRows}
        couponsHref={couponsHref}
      />
    </div>
  );
}
