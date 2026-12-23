import type {
  MarketingAudience,
  MarketingSegmentType,
} from "@veolms/contracts";
import { XIcon as X } from "@phosphor-icons/react/X";

import { useMarketingAudienceOptions } from "../../services/marketing";
import { ThemedSelect } from "../../ThemedSelect";
import {
  fieldClass,
  selectTriggerClass,
} from "../../workshops/workshopHelpers";
import { SEGMENT_CHOICES, defaultSegment } from "../marketingHelpers";
import { FieldLabel } from "../marketingUi";

type DaysSegment = "new" | "inactive" | "leads";

const DAYS_LABELS: Record<DaysSegment, string> = {
  new: "Joined in",
  inactive: "Inactive for",
  leads: "Interested in",
};

const DAY_CHOICES: Record<DaysSegment, readonly [string, string][]> = {
  leads: [
    ["7", "Last 7 days"],
    ["30", "Last 30 days"],
    ["90", "Last 90 days"],
  ],
  new: [
    ["3", "Last 3 days"],
    ["7", "Last 7 days"],
    ["14", "Last 14 days"],
    ["30", "Last 30 days"],
    ["90", "Last 90 days"],
  ],
  inactive: [
    ["7", "No learning for 7 days"],
    ["14", "No learning for 14 days"],
    ["30", "No learning for 30 days"],
    ["60", "No learning for 60 days"],
    ["90", "No learning for 90 days"],
  ],
};

/** Courses picked one after another, each a chip that can be taken off. */
export function CourseChips({
  label,
  selected,
  options,
  onChange,
  placeholder,
}: {
  label: string;
  selected: readonly string[];
  options: readonly { id: string; title: string }[];
  onChange: (ids: string[]) => void;
  placeholder: string;
}) {
  const remaining = options.filter((course) => !selected.includes(course.id));
  return (
    <div className="grid gap-2">
      {selected.length ? (
        <ul
          className="m-0 flex list-none flex-wrap gap-1.5 p-0"
          aria-label={label}
        >
          {selected.map((id) => {
            const title =
              options.find((course) => course.id === id)?.title ?? "Course";
            return (
              <li
                key={id}
                className="inline-flex max-w-full items-center gap-1 rounded-full border border-(--accent)/25 bg-(--accent)/10 py-0.5 pr-1 pl-2.5 text-[12px] font-semibold text-(--accent)"
              >
                <span className="truncate">{title}</span>
                <button
                  type="button"
                  onClick={() =>
                    onChange(selected.filter((other) => other !== id))
                  }
                  className="inline-flex size-6 cursor-pointer items-center justify-center rounded-full border-none bg-transparent text-(--accent) hover:bg-(--accent)/15"
                  aria-label={`Remove ${title}`}
                >
                  <X size={11} weight="bold" />
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
      {remaining.length ? (
        <div className={`${fieldClass} flex w-full items-center`}>
          <ThemedSelect
            value=""
            onValueChange={(id) => {
              if (id) onChange([...selected, id]);
            }}
            options={[
              ["", placeholder],
              ...remaining.map((course) => [course.id, course.title] as const),
            ]}
            searchable={remaining.length > 8}
            searchPlaceholder="Search courses"
            ariaLabel={label}
            triggerClassName={selectTriggerClass}
          />
        </div>
      ) : options.length === 0 ? (
        <p className="m-0 text-[12px] text-(--muted)">No courses yet.</p>
      ) : null}
    </div>
  );
}

const SEGMENT_OPTIONS = SEGMENT_CHOICES.map(
  (option) => [option.type, option.label] as const,
);

/** The ready audiences: one of them, with its course, workshop or days. */
export function SegmentFields({
  segment,
  onChange,
}: {
  segment: MarketingAudience["segment"];
  onChange: (segment: MarketingAudience["segment"]) => void;
}) {
  const options = useMarketingAudienceOptions();
  const courses = options.data?.courses ?? [];
  const workshops = options.data?.workshops ?? [];
  if (segment.type === "not_opened") {
    return (
      <p className="m-0 text-sm text-(--text)">
        People who didn’t open the first email.
      </p>
    );
  }
  const hint = SEGMENT_CHOICES.find(({ type }) => type === segment.type)?.hint;

  return (
    <div className="grid gap-4">
      <div className="min-w-0">
        <div className={`${fieldClass} flex w-full items-center`}>
          <ThemedSelect
            id="marketing-audience"
            value={segment.type}
            onValueChange={(type) =>
              onChange(defaultSegment(type as MarketingSegmentType))
            }
            options={SEGMENT_OPTIONS}
            ariaLabel="Start with"
            triggerClassName={selectTriggerClass}
          />
        </div>
        {hint ? (
          <p className="mt-1.5 mb-0 text-[12px] text-(--muted)">{hint}</p>
        ) : null}
      </div>

      {segment.type === "bought" ||
      segment.type === "not_bought" ||
      segment.type === "not_started" ? (
        <div className="min-w-0">
          <FieldLabel>
            {segment.type === "not_started"
              ? "Courses (leave empty for any course)"
              : "Courses"}
          </FieldLabel>
          <CourseChips
            label="Courses"
            selected={segment.courseIds}
            options={courses}
            onChange={(courseIds) => onChange({ ...segment, courseIds })}
            placeholder="Add a course"
          />
        </div>
      ) : null}

      {segment.type === "workshop" ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="min-w-0">
            <FieldLabel>Workshop</FieldLabel>
            <div className={`${fieldClass} flex w-full items-center`}>
              <ThemedSelect
                value={segment.workshopId}
                onValueChange={(workshopId) =>
                  onChange({ ...segment, workshopId })
                }
                options={[
                  ["", "Choose a workshop"],
                  ...workshops.map(
                    (workshop) => [workshop.id, workshop.title] as const,
                  ),
                ]}
                searchable={workshops.length > 8}
                searchPlaceholder="Search workshops"
                ariaLabel="Workshop"
                triggerClassName={selectTriggerClass}
              />
            </div>
          </div>
          <div className="min-w-0">
            <FieldLabel>Who</FieldLabel>
            <div className={`${fieldClass} flex w-full items-center`}>
              <ThemedSelect
                value={segment.attendance}
                onValueChange={(attendance) =>
                  onChange({
                    ...segment,
                    attendance: attendance as typeof segment.attendance,
                  })
                }
                options={[
                  ["all", "Everyone registered"],
                  ["attended", "Those who joined"],
                  ["missed", "Those who didn't join"],
                ]}
                ariaLabel="Who"
                triggerClassName={selectTriggerClass}
              />
            </div>
          </div>
        </div>
      ) : null}

      {segment.type === "new" ||
      segment.type === "inactive" ||
      segment.type === "leads" ? (
        <div className="min-w-0 sm:max-w-xs">
          <FieldLabel>{DAYS_LABELS[segment.type]}</FieldLabel>
          <div className={`${fieldClass} flex w-full items-center`}>
            <ThemedSelect
              value={String(segment.days)}
              onValueChange={(days) =>
                onChange({ ...segment, days: Number(days) })
              }
              options={DAY_CHOICES[segment.type]}
              ariaLabel={DAYS_LABELS[segment.type]}
              triggerClassName={selectTriggerClass}
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}
