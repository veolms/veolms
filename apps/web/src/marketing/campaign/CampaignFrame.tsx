import { ArrowLeftIcon as ArrowLeft } from "@phosphor-icons/react/ArrowLeft";
import { ArrowRightIcon as ArrowRight } from "@phosphor-icons/react/ArrowRight";
import { useCallback, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router";

import { Button } from "../../components/Button";
import { PageHeading } from "../../components/PageHeading";
import { cn } from "../../lib/utils";
import { ErrorBanner, dividerClass } from "../marketingUi";
import { StepLine } from "../StepLine";

export const CAMPAIGN_STEPS = [
  { id: "details", label: "Details" },
  { id: "template", label: "Template" },
  { id: "message", label: "Message" },
  { id: "people", label: "People" },
  { id: "send", label: "Send" },
] as const;
export type CampaignStep = (typeof CAMPAIGN_STEPS)[number]["id"];

const placeOf = (step: CampaignStep) =>
  CAMPAIGN_STEPS.findIndex(({ id }) => id === step);

/**
 * The step, kept in the address (`?step=people`) for a reload. The browser's
 * Back leaves the campaign; the frame's own Back goes a step back. Without
 * one, `start` is chosen once: where a draft was left.
 */
export function useCampaignStep(start: () => CampaignStep) {
  const [params, setParams] = useSearchParams();
  const [first] = useState(start);
  const asked = params.get("step");
  const step = CAMPAIGN_STEPS.find(({ id }) => id === asked)?.id ?? first;
  const goTo = useCallback(
    (next: CampaignStep) => {
      setParams(
        (current) => {
          const changed = new URLSearchParams(current);
          changed.set("step", next);
          return changed;
        },
        { replace: true, preventScrollReset: true },
      );
      document.getElementById("courses-main-scrollport")?.scrollTo({ top: 0 });
    },
    [setParams],
  );
  return [step, goTo] as const;
}

/** The page around a campaign's steps: its name, the step line, Back and Next. */
export function CampaignFrame({
  title,
  step,
  unfinished,
  lastStep = "send",
  onStep,
  onLeave,
  status,
  tools,
  error,
  nextLabel = "Next",
  nextDisabled = false,
  nextPending = false,
  onNext,
  action,
  children,
}: {
  title: string;
  step: CampaignStep;
  /** Steps with something missing. */
  unfinished: ReadonlySet<CampaignStep>;
  /** The furthest step that can be opened. */
  lastStep?: CampaignStep;
  onStep: (step: CampaignStep) => void;
  /** Back to the campaigns. */
  onLeave: () => void;
  /** Whether it is saved. */
  status?: ReactNode;
  /** Beside the step line: the preview, below `xl`. */
  tools?: ReactNode;
  error?: string;
  nextLabel?: string;
  nextDisabled?: boolean;
  nextPending?: boolean;
  /** Left out: goes to the next step. */
  onNext?: () => void;
  /** In place of Next, on the last step. */
  action?: ReactNode;
  children: ReactNode;
}) {
  const place = placeOf(step);
  const next = CAMPAIGN_STEPS[place + 1];
  const before = CAMPAIGN_STEPS[place - 1];
  return (
    <main
      className="mx-auto grid w-full max-w-[1800px] gap-5"
      aria-labelledby="campaign-title"
    >
      <header className={cn("grid gap-3 border-b pb-4", dividerClass)}>
        <PageHeading
          id="campaign-title"
          title={title}
          onNavigateBack={onLeave}
          copyClassName="min-w-0 break-words"
        />
        <div className="flex min-h-10 flex-wrap items-center justify-between gap-3">
          <StepLine
            current={step}
            onStep={onStep}
            steps={CAMPAIGN_STEPS.map((item, index) => ({
              ...item,
              state:
                index >= place
                  ? "todo"
                  : unfinished.has(item.id)
                    ? "problem"
                    : "done",
              open: index <= placeOf(lastStep),
            }))}
          />
          <div className="flex flex-wrap items-center gap-3">
            {status}
            {tools}
          </div>
        </div>
      </header>

      {/* The margins keep a focused field clear of the bottom bar. */}
      <div className="min-w-0 [&_:is(input,textarea,button)]:scroll-my-28">
        {children}
      </div>

      <footer
        className={cn(
          "sticky bottom-[calc(0.625rem-var(--application-page-block-end,0px))] z-10 flex flex-wrap items-center gap-2 rounded-xl border bg-(--card-surface,var(--surface)) px-3 py-3 shadow-(--card-shadow) sm:px-5",
          dividerClass,
        )}
      >
        {error ? (
          <div className="basis-full">
            <ErrorBanner>{error}</ErrorBanner>
          </div>
        ) : null}
        {before ? (
          <Button variant="quiet" onClick={() => onStep(before.id)}>
            <ArrowLeft size={16} weight="bold" />
            Back
          </Button>
        ) : null}
        <span className="ml-auto flex flex-wrap items-center gap-2">
          {action ??
            (next ? (
              <Button
                disabled={nextDisabled || nextPending}
                aria-busy={nextPending}
                onClick={onNext ?? (() => onStep(next.id))}
              >
                {nextLabel}
                <ArrowRight size={16} weight="bold" />
              </Button>
            ) : null)}
        </span>
      </footer>
    </main>
  );
}
