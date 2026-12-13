/**
 * The TDS a payout suggests (PRD section 10, "Tax figures on a payout").
 * A suggestion only: the academy and its accountant decide, and the admin
 * can change the figure before marking the payout paid.
 *
 * Commission paid to one person attracts TDS once the year's total passes
 * ₹20,000 (Section 194H; Section 393(1) of the new Act from 1 April 2026):
 * 2% with a PAN, 20% without one, on the year's whole total: the payout that
 * crosses the threshold carries the TDS of the earlier ones too.
 */

/** ₹20,000 in paise. */
export const TDS_THRESHOLD_MINOR = 2_000_000;
/** Basis points. */
export const TDS_RATE_WITH_PAN = 200;
export const TDS_RATE_WITHOUT_PAN = 2000;

export interface TdsSuggestion {
  /** Basis points used. */
  rate: number;
  suggested: number;
  /**
   * This payout takes the year's total over the threshold for the first
   * time; its suggestion includes the earlier payouts' TDS.
   */
  crossesThreshold: boolean;
}

export function suggestTds(input: {
  /** Commission already paid to this affiliate in the financial year. */
  yearPaidMinor: number;
  /** TDS already deducted from those payouts. */
  yearTdsMinor?: number;
  grossMinor: number;
  panOnFile: boolean;
}): TdsSuggestion {
  const rate = input.panOnFile ? TDS_RATE_WITH_PAN : TDS_RATE_WITHOUT_PAN;
  const total = input.yearPaidMinor + input.grossMinor;
  if (input.grossMinor <= 0 || total <= TDS_THRESHOLD_MINOR) {
    return { rate, suggested: 0, crossesThreshold: false };
  }
  const crossesThreshold = input.yearPaidMinor <= TDS_THRESHOLD_MINOR;
  // Once the year passes the threshold, TDS is due on the year's whole total,
  // so the payout that crosses it also carries what the earlier ones did not
  // (less what was deducted from them), up to its own gross.
  const suggested = crossesThreshold
    ? Math.min(
        input.grossMinor,
        Math.max(
          0,
          Math.round((total * rate) / 10_000) - (input.yearTdsMinor ?? 0),
        ),
      )
    : Math.round((input.grossMinor * rate) / 10_000);
  return { rate, suggested, crossesThreshold };
}

/**
 * The Indian financial year holding a day: 1 April to 31 March. Returns the
 * first and last day as YYYY-MM-DD.
 */
export function financialYearOf(day: string): { from: string; to: string } {
  const [year, month] = day.split("-").map(Number) as [number, number];
  const start = month >= 4 ? year : year - 1;
  return { from: `${start}-04-01`, to: `${start + 1}-03-31` };
}

/** Today in India, YYYY-MM-DD. */
export function indiaToday(now = new Date()): string {
  return new Date(now.getTime() + 330 * 60 * 1000).toISOString().slice(0, 10);
}

/**
 * A `date` column as YYYY-MM-DD. The driver reads dates as a Date at local
 * midnight, so the local parts are the day that was stored.
 */
export function dayString(value: string | Date | null): string | null {
  if (value === null || typeof value === "string") return value;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
}
