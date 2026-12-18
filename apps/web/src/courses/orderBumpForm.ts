import type {
  OrderBumpDraftInput,
  OrderBumpOfferView,
  OrderBumpParentType,
  OrderBumpStats,
} from "@veolms/contracts";
import { minorUnitsPerMajor } from "@veolms/contracts/commerce/money";

/** What the owner edits. Prices are whole major units as typed ("499"). */
export interface OrderBumpFormState {
  bumpType: OrderBumpParentType;
  bumpId: string;
  headline: string;
  description: string;
  imageMediaId: string | null;
  imageUrl: string | null;
  price: string;
  intlPrice: string;
  /** ISO date-times with an offset, or "" for none. */
  startsAt: string;
  endsAt: string;
}

export const HEADLINE_MAX = 80;
export const DESCRIPTION_MAX = 400;

export const emptyOrderBumpForm: OrderBumpFormState = {
  bumpType: "course",
  bumpId: "",
  headline: "",
  description: "",
  imageMediaId: null,
  imageUrl: null,
  price: "",
  intlPrice: "",
  startsAt: "",
  endsAt: "",
};

const majorText = (minor: number, currency: string): string =>
  String(minor / minorUnitsPerMajor(currency));

/** The draft being edited, else what is live, else a blank form. */
export function fromView(view: OrderBumpOfferView | null): OrderBumpFormState {
  const version = view?.draft ?? view?.published ?? null;
  if (!version) return { ...emptyOrderBumpForm };
  return {
    bumpType: version.bumpType,
    bumpId: version.bumpId,
    headline: version.headline,
    description: version.description,
    imageMediaId: version.imageMediaId,
    imageUrl: version.imageUrl,
    price: majorText(version.price, version.currency),
    intlPrice:
      version.intlPrice === null || !version.intlCurrency
        ? ""
        : majorText(version.intlPrice, version.intlCurrency),
    startsAt: version.startsAt ?? "",
    endsAt: version.endsAt ?? "",
  };
}

/** A typed amount: digits only, with up to two decimals when `decimals`. */
const amountOf = (text: string, decimals = false): number => {
  const typed = text.trim();
  const pattern = decimals ? /^\d+(\.\d{1,2})?$/u : /^\d+$/u;
  return pattern.test(typed) ? Number(typed) : Number.NaN;
};

/**
 * The request body. `currency` is the parent's; the international price is
 * sent only when the parent has one (`intlCurrency`) and one was typed.
 */
export function toDraftInput(
  form: OrderBumpFormState,
  currency: string,
  intlCurrency: string | null = null,
): OrderBumpDraftInput {
  const hasIntl = intlCurrency !== null && form.intlPrice.trim() !== "";
  return {
    bumpType: form.bumpType,
    bumpId: form.bumpId,
    headline: form.headline.trim(),
    description: form.description.trim(),
    imageMediaId: form.imageMediaId,
    price: Math.round(amountOf(form.price) * minorUnitsPerMajor(currency)),
    currency,
    intlPrice: hasIntl
      ? Math.round(
          amountOf(form.intlPrice, true) * minorUnitsPerMajor(intlCurrency),
        )
      : null,
    intlCurrency: hasIntl ? intlCurrency : null,
    startsAt: form.startsAt || null,
    endsAt: form.endsAt || null,
  };
}

const positive = (text: string, decimals = false): boolean =>
  amountOf(text, decimals) > 0;

/** The rules a person can break while typing; the server decides the rest. */
export function formErrors(
  form: OrderBumpFormState,
): Partial<Record<keyof OrderBumpFormState, string>> {
  const errors: Partial<Record<keyof OrderBumpFormState, string>> = {};
  const headline = form.headline.trim();
  if (!form.bumpId) errors.bumpId = "Choose what to offer.";
  if (!headline) errors.headline = "Write a headline.";
  else if (headline.length > HEADLINE_MAX) {
    errors.headline = `Keep the headline to ${HEADLINE_MAX} characters.`;
  }
  if (form.description.trim().length > DESCRIPTION_MAX) {
    errors.description = `Keep the description to ${DESCRIPTION_MAX} characters.`;
  }
  if (!positive(form.price)) {
    errors.price = "Set a whole price above 0.";
  }
  if (form.intlPrice.trim() !== "" && !positive(form.intlPrice, true)) {
    errors.intlPrice = "Set a price above 0, with up to two decimals.";
  }
  if (
    form.startsAt &&
    form.endsAt &&
    Date.parse(form.endsAt) <= Date.parse(form.startsAt)
  ) {
    errors.endsAt = "The end must be after the start.";
  }
  return errors;
}

/** `Offered 312 · Added 71 (22.8%) · ₹35,429`; rupees first when there are several. */
export function statsLine(
  stats: OrderBumpStats,
  formatMoney: (amount: number, options?: { currency?: string }) => string,
): string {
  if (stats.offered === 0) return "Offered 0 · Added 0";
  const parts = [`Offered ${stats.offered}`];
  const rate =
    stats.takeRatePercent === null ? "" : ` (${stats.takeRatePercent}%)`;
  parts.push(`Added ${stats.accepted}${rate}`);
  const revenue =
    stats.revenue.find((entry) => entry.currency === "INR") ?? stats.revenue[0];
  if (revenue) {
    let money = formatMoney(revenue.amount, { currency: revenue.currency });
    if (revenue.refunded > 0) {
      money += ` (${formatMoney(revenue.refunded, { currency: revenue.currency })} refunded)`;
    }
    parts.push(money);
  }
  return parts.join(" · ");
}

const pad = (value: number) => String(value).padStart(2, "0");

/** An ISO date-time as a `datetime-local` value in the viewer's time zone. */
export function isoToLocalInput(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** A `datetime-local` value (viewer's time zone) as an ISO date-time. */
export function localInputToIso(local: string): string {
  const date = new Date(local);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}
