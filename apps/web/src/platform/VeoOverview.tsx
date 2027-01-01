import type { VeoOverviewDays } from "@veolms/contracts";
import { useState } from "react";

import { useVeoOverview } from "../services/veo-agent";
import { SETTINGS_SELECT_TRIGGER } from "../settings/SettingsControls";
import { ThemedSelect, type ThemedSelectOption } from "../ThemedSelect";
import { PlatformSettingsStatus } from "./PlatformSettingsStatus";

const PERIODS: readonly ThemedSelectOption<"7" | "30">[] = [
  ["7", "Last 7 days"],
  ["30", "Last 30 days"],
];

/** One message costs far less than a cent: small sums keep their digits. */
const dollars = (value: number) =>
  `$${value.toFixed(value > 0 && value < 1 ? 4 : 2)}`;

/** Platform → AI: how Veo did in the last days. */
export function VeoOverview() {
  const [period, setPeriod] = useState<"7" | "30">("7");
  const query = useVeoOverview(Number(period) as VeoOverviewDays);
  const data = query.data;
  if (data === null) return null;
  return (
    <div className="mb-6">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h4 className="m-0 text-sm font-semibold text-(--text)">
          How Veo is doing
        </h4>
        <ThemedSelect<"7" | "30">
          triggerClassName={SETTINGS_SELECT_TRIGGER}
          id="veo-overview-period"
          ariaLabel="Period"
          value={period}
          options={PERIODS}
          onValueChange={setPeriod}
        />
      </div>
      {data ? (
        <dl className="m-0 grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-3">
          {[
            ["Tickets made", data.tickets.toLocaleString()],
            ["Unanswered questions", data.unanswered.toLocaleString()],
            ["Corrected by the team", data.corrections.toLocaleString()],
            ["Messages failed", data.failed.toLocaleString()],
            [
              "AI cost",
              dollars(data.costUsd),
              data.trialCostUsd > 0
                ? `${dollars(data.trialCostUsd)} of it for silent tests`
                : undefined,
            ],
          ].map(([label, value, note]) => (
            <div key={label} className="flex flex-col-reverse justify-end">
              <dt className="text-xs text-(--muted)">{label}</dt>
              <dd className="m-0 text-xl font-semibold text-(--text) tabular-nums">
                {value}
                {note ? (
                  <span className="block text-xs font-normal text-(--muted)">
                    {note}
                  </span>
                ) : null}
              </dd>
            </div>
          ))}
        </dl>
      ) : (
        <PlatformSettingsStatus
          isError={query.isError}
          onRetry={() => void query.refetch()}
        />
      )}
    </div>
  );
}
