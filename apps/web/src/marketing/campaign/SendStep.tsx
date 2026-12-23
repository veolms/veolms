import { CalendarBlankIcon as Calendar } from "@phosphor-icons/react/CalendarBlank";
import { PaperPlaneRightIcon as Send } from "@phosphor-icons/react/PaperPlaneRight";
import type { ReactNode } from "react";

import { cn } from "../../lib/utils";
import { ThemedDateTimePicker } from "../../ThemedDateTimePicker";
import { fieldClass } from "../../workshops/workshopHelpers";
import { EditorCard, FieldLabel, divideClass } from "../marketingUi";
import { ProblemsBanner } from "../ProblemsBanner";
import { useCouponCheck } from "../useCouponCheck";
import type { CampaignStep } from "./CampaignFrame";
import type { SendTime } from "./useSendTime";

export interface SummaryRow {
  label: string;
  value: ReactNode;
  /** Where Edit goes. */
  step: CampaignStep;
}

const WHEN = [
  { later: false, label: "Now", Icon: Send },
  { later: true, label: "Schedule", Icon: Calendar },
] as const;

/** The last look: what goes to whom, and when. */
export function SendStep({
  rows,
  onStep,
  time,
  problems,
  codes = [],
  note,
  preview,
}: {
  rows: readonly SummaryRow[];
  onStep: (step: CampaignStep) => void;
  time: SendTime;
  problems: readonly string[];
  /** The coupon codes in the message: one that won't work is pointed out. */
  codes?: readonly string[];
  /** Said under the time ("Meta charges…"). */
  note?: ReactNode;
  preview: ReactNode;
}) {
  const checkCode = useCouponCheck();
  const warnings = [...new Set(codes)].flatMap((code) => checkCode(code) ?? []);
  return (
    <div className="grid w-full min-w-0 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(360px,0.7fr)]">
      <div className="grid min-w-0 gap-5">
        <ProblemsBanner title="Before you send:" problems={problems} />
        <ProblemsBanner title="Check the code:" problems={warnings} />
        <EditorCard title="Check it">
          <dl className={cn("m-0", divideClass)}>
            {rows.map(({ label, value, step }) => (
              <div
                key={label}
                className="flex items-start justify-between gap-4 py-3 first:pt-0 last:pb-0"
              >
                <div className="min-w-0">
                  <dt className="text-xs text-(--muted)">{label}</dt>
                  <dd className="m-0 mt-0.5 text-sm font-semibold break-words text-(--text)">
                    {value}
                  </dd>
                </div>
                <button
                  type="button"
                  onClick={() => onStep(step)}
                  aria-label={`Edit ${label.toLowerCase()}`}
                  className="min-h-9 shrink-0 cursor-pointer border-none bg-transparent px-1 text-[13px] font-semibold text-(--accent) hover:underline"
                >
                  Edit
                </button>
              </div>
            ))}
          </dl>
        </EditorCard>
        <EditorCard title="When">
          <div
            role="radiogroup"
            aria-label="When"
            className="grid grid-cols-2 gap-3 sm:max-w-md"
          >
            {WHEN.map(({ later, label, Icon }) => (
              <button
                key={label}
                type="button"
                role="radio"
                aria-checked={time.later === later}
                onClick={() => time.setLater(later)}
                className={cn(
                  "flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-xl border px-3 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-(--accent)",
                  time.later === later
                    ? "border-(--accent) bg-(--accent)/8 text-(--accent)"
                    : "border-[color-mix(in_srgb,var(--text)_12%,transparent)] bg-transparent text-(--text) hover:border-(--accent)/40",
                )}
              >
                <Icon size={18} aria-hidden="true" />
                {label}
              </button>
            ))}
          </div>
          {time.later ? (
            <div className="sm:max-w-md">
              <FieldLabel htmlFor="campaign-send-at">
                Date and time, in your time zone
              </FieldLabel>
              <ThemedDateTimePicker
                id="campaign-send-at"
                ariaLabel="Date and time"
                value={time.value}
                onChange={time.setValue}
                triggerClassName={`${fieldClass} w-full`}
              />
              {time.isPast ? (
                <p
                  role="alert"
                  className="mt-1.5 mb-0 text-[12px] text-rose-500"
                >
                  Choose a time in the future.
                </p>
              ) : null}
            </div>
          ) : null}
          {note ? (
            <p className="m-0 text-[13px] text-(--muted)">{note}</p>
          ) : null}
        </EditorCard>
      </div>
      <div className="min-w-0 xl:sticky xl:top-4">{preview}</div>
    </div>
  );
}
