import { WarningCircleIcon as WarningCircle } from "@phosphor-icons/react/WarningCircle";

export type BasicsFieldKey =
  | "title"
  | "shortDescription"
  | "courseDescription"
  | "instructorAlias"
  | "showInstructorName";

export type AccessRulesControlKey =
  | "accessType"
  | "durationMode"
  | "fixedDuration"
  | "enableQA"
  | "enableComments"
  | "enableDownloads"
  | "enableNotes";

export type PricingControlKey =
  | "pricingType"
  | "currency"
  | "sellingPrice"
  | "originalPrice"
  | "internationalSellingPrice"
  | "internationalOriginalPrice"
  | "pricingDetails";

/** A price field of the form: the one whose save state a status shows. */
export type PricingPriceField =
  | "sellingPrice"
  | "originalPrice"
  | "internationalSellingPrice"
  | "internationalOriginalPrice";

/**
 * A field's mark beside its label: only "Save failed" now. Saving and
 * saved show once, in the top bar's save state, not beside each field.
 */
const FieldSaveFailedMark = ({
  status,
  testId,
}: {
  status: "saving" | "saved" | "failed" | null;
  testId?: string;
}) => {
  if (status !== "failed") return null;
  return (
    <span
      data-testid={testId}
      className="inline-flex items-center gap-1 text-[0.75rem] font-medium text-rose-500"
      role="alert"
    >
      <WarningCircle
        size={12}
        weight="fill"
        className="shrink-0 text-rose-500"
      />
      <span>Save failed</span>
    </span>
  );
};

export const BasicsFieldStatusIndicator = FieldSaveFailedMark;
export const AccessRulesControlStatusIndicator = FieldSaveFailedMark;
export const PricingControlStatusIndicator = FieldSaveFailedMark;
export const ExtrasControlStatusIndicator = FieldSaveFailedMark;
export const CurriculumItemStatusIndicator = FieldSaveFailedMark;
