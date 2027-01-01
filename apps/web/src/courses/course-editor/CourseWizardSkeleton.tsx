import "../../styles/features/course-wizard.css";
import { LESSON_EDITOR_HAIRLINE } from "../../components/lesson-editor/partIdentity";
import type { CourseWizardStepId } from "./wizardSteps";

/** A grey bar standing in for text or a field while the course loads. */
const BAR = "rounded-md bg-[color-mix(in_srgb,var(--text)_9%,transparent)]";
/** A field's box (an input, a dropdown). */
const FIELD = `h-11 w-full rounded-[10px] border border-(--le-field-line) bg-[color-mix(in_srgb,var(--text)_4%,transparent)]`;

type SectionShape = {
  /** Fields in the section, each a label above a box of this height. */
  fields?: ("field" | "tall" | "pair")[];
  /** Rows in the section, each a tile, two lines and an end control. */
  rows?: number;
};

/**
 * The sections each part draws, in its order (spec §9): a section card
 * with its bar, then its fields or rows.
 */
const PART_SHAPES: Record<CourseWizardStepId, SectionShape[]> = {
  basics: [
    { fields: ["field", "tall", "tall"] },
    { fields: ["tall"] },
    { rows: 2 },
  ],
  curriculum: [{ rows: 3 }, { rows: 2 }],
  "access-rules": [{ rows: 2 }, { rows: 3 }],
  pricing: [{ fields: ["field", "pair"] }, { fields: ["pair"] }, { rows: 2 }],
  extras: [{ rows: 1 }, { rows: 3 }, { rows: 2 }],
  publish: [{ fields: ["field"] }, { rows: 5 }],
};

function SectionBarPlaceholder() {
  return (
    <div
      className={`flex items-center gap-3.25 border-b px-4.5 py-3.75 ${LESSON_EDITOR_HAIRLINE}`}
    >
      <div className={`h-8 w-8 shrink-0 rounded-[9px] ${BAR}`} />
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className={`h-3.5 w-36 max-w-full ${BAR}`} />
        <div className={`h-3 w-64 max-w-full ${BAR}`} />
      </div>
    </div>
  );
}

function FieldPlaceholder({ kind }: { kind: "field" | "tall" | "pair" }) {
  if (kind === "pair") {
    return (
      <div className="grid gap-4 sm:grid-cols-2">
        <FieldPlaceholder kind="field" />
        <FieldPlaceholder kind="field" />
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <div className={`h-3 w-28 ${BAR}`} />
      <div className={kind === "tall" ? `${FIELD} h-24` : FIELD} />
    </div>
  );
}

function RowPlaceholder() {
  return (
    <div className="flex items-center gap-3">
      <div className={`h-6 w-6 shrink-0 rounded-[7px] ${BAR}`} />
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className={`h-3.5 w-40 max-w-full ${BAR}`} />
        <div className={`h-3 w-56 max-w-full ${BAR}`} />
      </div>
      <div className={`h-6 w-10 shrink-0 rounded-full ${BAR}`} />
    </div>
  );
}

/**
 * What a course part looks like while the course loads, drawn inside the
 * page's work area (its tabpanel): the part's section cards, each with its
 * bar and grey fields or rows. With less motion nothing pulses.
 */
export function CourseWizardSkeleton({
  activeStep = "basics",
}: {
  activeStep?: CourseWizardStepId;
}) {
  return (
    <div
      className="flex min-w-0 flex-col gap-4 motion-safe:[&_div:empty]:animate-pulse"
      aria-busy="true"
      data-testid="course-wizard-skeleton"
      data-wizard-step={activeStep}
    >
      {PART_SHAPES[activeStep].map((section, index) => (
        <div key={index} className="le-card min-w-0 rounded-xl bg-(--surface)">
          <SectionBarPlaceholder />
          <div className="flex flex-col gap-4 px-4.5 py-4">
            {section.fields?.map((kind, at) => (
              <FieldPlaceholder key={at} kind={kind} />
            ))}
            {Array.from({ length: section.rows ?? 0 }, (_, at) => (
              <RowPlaceholder key={at} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
