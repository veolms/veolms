import type { MarketingAutomationSettings } from "@veolms/contracts";
import { useMarketingAutomations } from "../services/marketing";
import { fieldClass } from "../workshops/workshopHelpers";
import { quietHoursOn, secondReminderOf } from "./checkoutReminderLabels";

/** What step 1 of Finish your checkout adds to "When it sends". */
export function CheckoutStepOneOptions({
  settings,
  onChange,
  onEditStepTwo,
}: {
  settings: MarketingAutomationSettings;
  onChange: (settings: MarketingAutomationSettings) => void;
  onEditStepTwo: () => void;
}) {
  const second = secondReminderOf(settings);
  const earliest = settings.wait + 2;
  return (
    <div className="grid gap-3 border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] pt-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <label className="inline-flex items-center gap-2 text-sm text-(--text)">
          <input
            id="marketing-second-step"
            type="checkbox"
            checked={second.enabled}
            onChange={(event) =>
              onChange({
                ...settings,
                secondStep: {
                  enabled: event.target.checked,
                  wait: Math.max(second.wait, earliest),
                },
              })
            }
          />
          Send a second reminder
        </label>
        {second.enabled ? (
          <span className="inline-flex items-center gap-2 text-sm text-(--muted)">
            <input
              id="marketing-second-wait"
              type="number"
              inputMode="numeric"
              aria-label="Hours after the checkout starts"
              min={earliest}
              max={168}
              value={second.wait}
              onChange={(event) =>
                onChange({
                  ...settings,
                  secondStep: {
                    enabled: true,
                    wait: Math.max(
                      earliest,
                      Math.min(
                        168,
                        Math.round(Number(event.target.value) || 0),
                      ),
                    ),
                  },
                })
              }
              className={`${fieldClass} w-24`}
            />
            hours after the checkout starts
          </span>
        ) : null}
        {second.enabled ? (
          <button
            type="button"
            onClick={onEditStepTwo}
            className="cursor-pointer border-none bg-transparent p-0 text-sm font-medium text-(--accent) hover:underline"
          >
            Edit step 2 email
          </button>
        ) : null}
      </div>
      <label className="inline-flex items-center gap-2 text-sm text-(--text)">
        <input
          id="marketing-quiet-hours"
          type="checkbox"
          checked={quietHoursOn(settings)}
          onChange={(event) =>
            onChange({ ...settings, quietHours: event.target.checked })
          }
        />
        Don&apos;t send between 9 pm and 8 am
      </label>
    </div>
  );
}

/** The note on step 2: its timing is set on step 1. */
export function CheckoutStepTwoNote({
  onEditStepOne,
}: {
  onEditStepOne: () => void;
}) {
  const automations = useMarketingAutomations();
  const settings = automations.data?.automations.find(
    (automation) => automation.key === "checkout_reminder",
  )?.settings;
  const hours = secondReminderOf(settings ?? null).wait;
  return (
    <p className="m-0 text-[13px] text-(--muted)">
      Step 2 of Finish your checkout · Sends {hours} hours after checkout
      starts. Timing is set on step 1.{" "}
      <button
        type="button"
        onClick={onEditStepOne}
        className="cursor-pointer border-none bg-transparent p-0 text-[13px] font-medium text-(--accent) hover:underline"
      >
        Edit step 1
      </button>
    </p>
  );
}
