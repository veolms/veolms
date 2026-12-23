import {
  MARKETING_AUTOMATIONS,
  type MarketingAutomation,
} from "@veolms/contracts";
import { ArrowRightIcon as ArrowRight } from "@phosphor-icons/react/ArrowRight";
import { LightningIcon as Lightning } from "@phosphor-icons/react/Lightning";
import { useState } from "react";

import { CenteredLoadingSpinner } from "../components/LoadingSpinner";
import { ToggleSwitch } from "../components/ToggleSwitch";
import { getApiError } from "../lib/api-error";
import type { NavigateTo } from "../routing/navigation";
import {
  useMarketingAutomations,
  useSetMarketingAutomationActive,
} from "../services/marketing";
import { surfaceClass } from "../workshops/workshopHelpers";
import { secondReminderOf } from "./checkoutReminderLabels";
import {
  automationTimingSentence,
  formatCount,
  marketingAutomationPath,
  rateOf,
} from "./marketingHelpers";
import { MarketingToolbar } from "./MarketingToolbar";
import { ErrorBanner, LoadFailed, dividerClass } from "./marketingUi";

function AutomationCard({
  automation,
  onOpen,
  onToggle,
  pending,
}: {
  automation: MarketingAutomation;
  onOpen: () => void;
  onToggle: (active: boolean) => void;
  pending: boolean;
}) {
  const meta = MARKETING_AUTOMATIONS[automation.key];
  const email = automation.email;
  const active = email?.status === "active";
  const timing = automationTimingSentence(
    automation.key,
    automation.settings.wait,
    meta.unit,
    automation.key === "checkout_reminder" &&
      secondReminderOf(automation.settings).enabled
      ? secondReminderOf(automation.settings).wait
      : null,
  );
  return (
    <li className={`${surfaceClass} flex flex-col gap-4 p-5`}>
      <div className="flex items-start justify-between gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-(--accent)/10 text-(--accent)">
          <Lightning size={20} weight="duotone" />
        </span>
        <ToggleSwitch
          checked={active}
          onChange={onToggle}
          label={`${meta.title}: ${active ? "turn off" : "turn on"}`}
          disabled={pending}
        />
      </div>
      <div className="min-w-0 flex-1">
        <h3 className="m-0 text-[15px] font-bold tracking-tight text-(--text)">
          {meta.title}
        </h3>
        <p className="mt-1 mb-0 text-[13px] leading-5 text-(--muted)">
          {meta.description}
        </p>
        <p className="mt-2 mb-0 text-[12px] font-medium text-(--text-secondary,var(--text))">
          {timing}
          {meta.stopsWhen
            ? `. Skipped if ${meta.stopsWhen.toLowerCase()}.`
            : "."}
        </p>
      </div>
      <div
        className={`flex items-center justify-between gap-3 border-t pt-3 ${dividerClass}`}
      >
        <span className="text-[12px] text-(--muted)">
          {email && email.stats.sent
            ? `${formatCount(email.stats.sent)} sent · ${rateOf(email.stats.opened, email.stats)} opened`
            : active
              ? "On. Nothing sent yet."
              : "Off"}
        </span>
        <button
          type="button"
          onClick={onOpen}
          className="inline-flex cursor-pointer items-center gap-1 border-none bg-transparent p-0 text-[13px] font-semibold text-(--accent) hover:underline"
        >
          Edit email
          <ArrowRight size={14} weight="bold" />
        </button>
      </div>
    </li>
  );
}

/** Emails that send themselves: each student once, at the right moment. */
export function MarketingAutomations({
  onNavigatePage,
  setNotice,
}: {
  onNavigatePage?: NavigateTo;
  setNotice?: (message: string) => void;
}) {
  const automations = useMarketingAutomations();
  const setActive = useSetMarketingAutomationActive();
  const [error, setError] = useState<string | null>(null);

  return (
    <>
      <MarketingToolbar
        channel="email"
        section="automations"
        onNavigatePage={onNavigatePage}
      />
      {error ? <ErrorBanner>{error}</ErrorBanner> : null}
      {automations.isLoading ? (
        <CenteredLoadingSpinner
          label="Loading automations"
          className="min-h-40 py-16"
        />
      ) : automations.isError ? (
        <LoadFailed
          text="The automations couldn’t load."
          onRetry={() => void automations.refetch()}
        />
      ) : (
        <ul
          aria-label="Automations"
          className="m-0 grid list-none gap-4 p-0 sm:grid-cols-2 2xl:grid-cols-3"
        >
          {(automations.data?.automations ?? []).map((automation) => (
            <AutomationCard
              key={automation.key}
              automation={automation}
              pending={setActive.isPending}
              onOpen={() =>
                onNavigatePage?.(marketingAutomationPath(automation.key))
              }
              onToggle={(active) => {
                setError(null);
                void setActive
                  .mutateAsync({ key: automation.key, active })
                  .then(() =>
                    setNotice?.(
                      `${MARKETING_AUTOMATIONS[automation.key].title} is ${active ? "on" : "off"}.`,
                    ),
                  )
                  .catch((failure: unknown) =>
                    setError(getApiError(failure).message),
                  );
              }}
            />
          ))}
        </ul>
      )}
    </>
  );
}
