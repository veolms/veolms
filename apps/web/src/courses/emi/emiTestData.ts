/**
 * TEST DATA for the EMI screens: made up in the page so the owner can look
 * at them. The server decides all of this later (who is offered EMI, the
 * amounts, dates, sections and what is paid), and this file goes away.
 */
export const EMI_PARTS = 3;

export interface EmiSection {
  sectionId?: string;
  title: string;
  /** `[number, title, "1h 5m", …]`, as the curriculum holds them. */
  lessons: ReadonlyArray<readonly [number, string, string, ...unknown[]]>;
}

export interface EmiPart {
  number: number;
  amount: number;
  /** "Today", or the days it is asked for: "1–5 February". */
  due: string;
  sections: EmiSection[];
  lessons: number;
}

const seconds = (label: string) =>
  Number(label.match(/(\d+)h/)?.[1] ?? 0) * 3600 +
  Number(label.match(/(\d+)m/)?.[1] ?? 0) * 60;

function dueLabel(monthsAhead: number): string {
  const [year, month] = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
  })
    .format(new Date())
    .split("-")
    .map(Number) as [number, number];
  const name = new Intl.DateTimeFormat("en-IN", {
    month: "long",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1 + monthsAhead, 1)));
  return `1–5 ${name}`;
}

/** The EMIs of a price, or null where EMI is not offered. */
export function emiTestPlan(
  total: number,
  sections: readonly EmiSection[],
  parts: number = EMI_PARTS,
): EmiPart[] | null {
  const share = Math.floor(total / parts);
  if (share < 500 || sections.length < parts) return null;
  const length = (section: EmiSection) =>
    section.lessons.reduce((sum, lesson) => sum + seconds(lesson[2]), 0) ||
    section.lessons.length;
  const whole = sections.reduce((sum, section) => sum + length(section), 0);
  const day = Number(
    new Intl.DateTimeFormat("en-IN", {
      day: "numeric",
      timeZone: "Asia/Kolkata",
    }).format(new Date()),
  );
  let next = 0;
  let taken = 0;
  return Array.from({ length: parts }, (_, index) => {
    const own: EmiSection[] = [];
    // At least one section each, and enough left for the EMIs after this one.
    const keep = parts - index - 1;
    while (
      next < sections.length - keep &&
      (own.length === 0 ||
        keep === 0 ||
        taken + length(sections[next]!) / 2 <= (whole * (index + 1)) / parts)
    ) {
      taken += length(sections[next]!);
      own.push(sections[next++]!);
    }
    return {
      number: index + 1,
      amount: index === 0 ? total - share * (parts - 1) : share,
      due: index === 0 ? "Today" : dueLabel(index + (day > 15 ? 1 : 0)),
      sections: own,
      lessons: own.reduce((sum, section) => sum + section.lessons.length, 0),
    };
  });
}

/** The test learner has paid EMI 1: which EMI opens each locked section. */
export function emiTestLocks(plan: EmiPart[] | null): Map<string, number> {
  const locks = new Map<string, number>();
  for (const part of plan?.slice(1) ?? []) {
    for (const section of part.sections) {
      if (section.sectionId) locks.set(section.sectionId, part.number);
    }
  }
  return locks;
}
