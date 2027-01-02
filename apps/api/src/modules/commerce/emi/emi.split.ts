/** The rules that cut a course into EMIs. Nothing here reads or writes. */

/** The smallest EMI a course is sold in, in rupees. */
export const EMI_MIN_RUPEES = 500;

/** Whole rupees in equal shares, the remainder on the first. */
export function emiAmounts(totalRupees: number, parts: number): number[] {
  const share = Math.floor(totalRupees / parts);
  return Array.from({ length: parts }, (_, index) =>
    index === 0 ? totalRupees - share * (parts - 1) : share,
  );
}

export interface EmiSectionSize {
  id: string;
  seconds: number;
  lessons: number;
}

/**
 * The sections, in order, cut into `parts` runs as even as possible by
 * video length (by lessons when the course has no video). Every run gets at
 * least one section. There must be at least `parts` sections.
 */
export function emiSections(
  sections: readonly EmiSectionSize[],
  parts: number,
): string[][] {
  const byVideo = sections.some((section) => section.seconds > 0);
  const size = (section: EmiSectionSize) =>
    byVideo ? section.seconds : section.lessons;
  const whole = sections.reduce((sum, section) => sum + size(section), 0);
  let next = 0;
  let taken = 0;
  return Array.from({ length: parts }, (_, index) => {
    const own: string[] = [];
    // Enough are left for the runs after this one.
    const keep = parts - index - 1;
    while (
      next < sections.length - keep &&
      (own.length === 0 ||
        keep === 0 ||
        taken + size(sections[next]!) / 2 <= (whole * (index + 1)) / parts)
    ) {
      taken += size(sections[next]!);
      own.push(sections[next++]!.id);
    }
    return own;
  });
}

/** The date in India, as `yyyy-mm-dd`. */
export function indianDate(at: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(
    at,
  );
}

/**
 * The day of each EMI: the purchase's own for the first, then the 1st of
 * each following month, starting a month later for a purchase after the
 * 15th. Indian time.
 */
export function emiDueDates(boughtAt: Date, parts: number): string[] {
  const bought = indianDate(boughtAt);
  const [year, month, day] = bought.split("-").map(Number) as [
    number,
    number,
    number,
  ];
  const skip = day > 15 ? 1 : 0;
  return Array.from({ length: parts }, (_, index) =>
    index === 0
      ? bought
      : new Date(Date.UTC(year, month - 1 + index + skip, 1))
          .toISOString()
          .slice(0, 10),
  );
}
