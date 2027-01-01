import type { GatewayEmiBank } from "@veolms/contracts";

/** Razorpay names banks by code only. An unlisted one shows its code. */
const BANK_NAMES: Record<string, string> = {
  AMEX: "American Express",
  AUBL: "AU Small Finance Bank",
  BARB: "Bank of Baroda",
  CITI: "Citibank",
  FDRL: "Federal Bank",
  HDFC: "HDFC Bank",
  HSBC: "HSBC",
  ICIC: "ICICI Bank",
  IDFB: "IDFC FIRST Bank",
  INDB: "IndusInd Bank",
  KKBK: "Kotak Mahindra Bank",
  ONECARD: "OneCard",
  RATN: "RBL Bank",
  SBIN: "State Bank of India",
  SCBL: "Standard Chartered",
  UTIB: "Axis Bank",
  YESB: "Yes Bank",
};

const amountOf = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : undefined;

/**
 * The fee Razorpay names for a plan, if it is one we can state: a fixed sum
 * in paise or a percentage. How its "combination" adds up is not documented,
 * so no figure is given for it.
 */
function feeOf(raw: unknown) {
  const plan = raw as {
    type?: unknown;
    amount?: unknown;
    percentage?: unknown;
  } | null;
  const fixed = plan?.type === "fixed" ? amountOf(plan.amount) : undefined;
  if (fixed !== undefined) return { fixed };
  const percentage =
    plan?.type === "percentage" ? amountOf(Number(plan.percentage)) : undefined;
  return percentage === undefined ? undefined : { percentage };
}

/**
 * `emi_options` of GET /v1/methods: only the plans whose interest the buyer
 * pays. Anything not understood is skipped, so one odd entry does not take
 * the list with it.
 */
export function readEmiBanks(body: unknown): GatewayEmiBank[] {
  const methods = body as { emi?: unknown; emi_options?: unknown } | null;
  const options = methods?.emi_options;
  // `emi: false` says the account takes none, whatever else is listed.
  if (methods?.emi === false || !options || typeof options !== "object")
    return [];

  return Object.entries(options).flatMap(([code, entries]) => {
    if (!Array.isArray(entries)) return [];
    const plans = entries.flatMap((entry) => {
      const months = amountOf(entry?.duration);
      const annualRate = amountOf(entry?.interest);
      const minAmount = amountOf(entry?.min_amount);
      if (
        entry?.subvention !== "customer" ||
        !months ||
        !Number.isInteger(months) ||
        annualRate === undefined ||
        minAmount === undefined
      ) {
        return [];
      }
      const fee = feeOf(entry.processing_fee_plan);
      return [{ months, annualRate, minAmount, ...(fee ? { fee } : {}) }];
    });
    if (plans.length === 0) return [];

    const debit = code.endsWith("_DC");
    const bank = code.replace(/_DC$/u, "");
    const name = BANK_NAMES[bank] ?? bank;
    return [
      {
        code,
        name: debit ? `${name} debit card` : name,
        type: debit ? ("debit" as const) : ("credit" as const),
        plans: plans.sort((a, b) => a.months - b.months),
      },
    ];
  });
}
