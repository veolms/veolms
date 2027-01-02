import type { AccessRulesFormState } from "../course-editor/accessRulesState";
import {
  INTERNATIONAL_PRICE_CURRENCY,
  dollarsToCents,
  hasDiscountBadge,
  normalizePricingState,
  type PricingFormState,
} from "../course-editor/pricingState";

/** A price as the course's currency writes it ("₹4,999"); "no price" when empty. */
function formatPrice(amount: string, currency: string): string {
  const raw = amount.replace(/,/g, "").trim();
  const value = Number(raw);
  if (!raw || Number.isNaN(value)) return "no price";
  try {
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency: currency || "INR",
      currencyDisplay: "narrowSymbol",
      minimumFractionDigits: Number.isInteger(value) ? 0 : 2,
      maximumFractionDigits: 2,
    }).format(value);
  } catch {
    return `${currency} ${raw}`;
  }
}

const LEARNERS_SEE = "Learners see the new price as soon as you save.";

/**
 * What a waiting price change does, old and new values first:
 * "Price changed from ₹4,999 to ₹3,999. Learners see the new price as soon
 * as you save."
 */
export function pricingChangeMessage(
  savedForm: PricingFormState,
  draftForm: PricingFormState,
): string {
  const saved = normalizePricingState(savedForm);
  const draft = normalizePricingState(draftForm);
  const said: string[] = [];
  const linkedOnlyChanged = saved.linkedOnly !== draft.linkedOnly;
  if (linkedOnlyChanged) {
    said.push(
      draft.linkedOnly
        ? "Linked course only turns on: the course is no longer for sale on its own."
        : "Linked course only turns off: the course goes back on sale at its price.",
    );
  }
  if (saved.emiParts !== draft.emiParts) {
    said.push(
      draft.emiParts
        ? `EMI changes to ${draft.emiParts} EMIs.`
        : "EMI turns off.",
    );
  }
  if (
    saved.sellingPrice !== draft.sellingPrice ||
    saved.currency !== draft.currency
  ) {
    said.push(
      `Price changed from ${formatPrice(saved.sellingPrice, saved.currency)} to ${formatPrice(draft.sellingPrice, draft.currency)}.`,
    );
  }
  if (saved.originalPrice !== draft.originalPrice) {
    said.push(
      `Original price changed from ${formatPrice(saved.originalPrice, saved.currency)} to ${formatPrice(draft.originalPrice, draft.currency)}.`,
    );
  }
  if (hasDiscountBadge(saved) !== hasDiscountBadge(draft)) {
    said.push(
      hasDiscountBadge(draft)
        ? "The discount badge turns on."
        : "The discount badge turns off.",
    );
  }
  if (saved.internationalAuto !== draft.internationalAuto) {
    said.push(
      draft.internationalAuto
        ? "The international price is worked out automatically."
        : "The international price is set by hand.",
    );
  }
  if (!draft.internationalAuto) {
    for (const [field, name] of [
      ["internationalSellingPrice", "International price"],
      ["internationalOriginalPrice", "International original price"],
    ] as const) {
      if (dollarsToCents(saved[field]) !== dollarsToCents(draft[field])) {
        said.push(
          `${name} changed from ${formatPrice(saved[field], INTERNATIONAL_PRICE_CURRENCY)} to ${formatPrice(draft[field], INTERNATIONAL_PRICE_CURRENCY)}.`,
        );
      }
    }
  }
  if (said.length === 0) said.push("The price details changed.");
  // Only the linked-only switch: its sentence says what learners see.
  if (linkedOnlyChanged && said.length === 1) return said.join("");
  return `${said.join(" ")} ${LEARNERS_SEE}`;
}

/** How long access lasts, in words: "lifetime", "30 days", "1 year". */
function describeAccessLength(form: AccessRulesFormState): string {
  if (form.durationMode === "lifetime") return "lifetime";
  if (form.durationMode !== "fixed") return "not set";
  const count = Math.max(1, form.fixedDurationValue || 1);
  const unit = form.fixedDurationUnit.toLowerCase();
  return `${count} ${count === 1 ? unit.replace(/s$/u, "") : unit}`;
}

/**
 * What a waiting access-length change does: "Access changes from lifetime
 * to 30 days. Learners who already joined keep their date."
 */
export function accessChangeMessage(
  saved: AccessRulesFormState,
  draft: AccessRulesFormState,
): string {
  return `Access changes from ${describeAccessLength(saved)} to ${describeAccessLength(draft)}. Learners who already joined keep their date.`;
}
