/** The fields of a revenue response that hold money, in minor units. */
const MONEY_FIELDS = new Set([
  "amount",
  "averageOrderValue",
  "discountGiven",
  "discountTotal",
  "grossSales",
  "netRevenue",
  "refundedAmount",
  "revenue",
  "totalEarnings",
  "trend",
]);

/**
 * A copy of a revenue response in another currency: every money field times
 * `factor` (a figure with its change, `{ value, changePercent }`, by its
 * value), and every `currency` the new one.
 */
export function convertRevenue<T>(
  node: T,
  factor: number,
  currency: string,
  isMoney = false,
): T {
  if (typeof node === "number") {
    return (isMoney ? Math.round(node * factor) : node) as T;
  }
  if (Array.isArray(node)) {
    return node.map((item) =>
      convertRevenue(item, factor, currency, isMoney),
    ) as T;
  }
  if (node === null || typeof node !== "object") return node;
  return Object.fromEntries(
    Object.entries(node).map(([key, value]) => [
      key,
      key === "currency"
        ? currency
        : convertRevenue(
            value,
            factor,
            currency,
            MONEY_FIELDS.has(key) || (isMoney && key === "value"),
          ),
    ]),
  ) as T;
}
