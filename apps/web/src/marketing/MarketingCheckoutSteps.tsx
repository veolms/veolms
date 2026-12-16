import type { MarketingAutomationSettings } from "@veolms/contracts";
import { useState } from "react";
import { useMarketingAutomations } from "../services/marketing";
import { fieldClass } from "../workshops/workshopHelpers";
import {
  discountOf,
  quietHoursOn,
  secondReminderOf,
  wholeNumberWithin,
} from "./checkoutReminderLabels";

/**
 * A whole number in a range. It keeps what is typed until the field is left
 * (a number is only held to its range then), so typing "30" never fights the
 * "3" on the way.
 */
function RangeNumberField({
  id,
  label,
  value,
  min,
  max,
  onCommit,
}: {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  onCommit: (value: number) => void;
}) {
  const [text, setText] = useState<string | null>(null);
  return (
    <input
      id={id}
      type="number"
      inputMode="numeric"
      aria-label={label}
      min={min}
      max={max}
      value={text ?? value}
      onChange={(event) => {
        setText(event.target.value);
        const typed = wholeNumberWithin(event.target.value, min, max);
        if (typed !== null) onCommit(typed);
      }}
      onBlur={() => {
        const typed = Number(text ?? value);
        const held = Math.max(
          min,
          Math.min(max, Math.round(Number.isFinite(typed) ? typed : min)),
        );
        setText(null);
        if (held !== value) onCommit(held);
      }}
      className={`${fieldClass} w-24`}
    />
  );
}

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
  const discount = discountOf(settings);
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
      {second.enabled ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <label className="inline-flex items-center gap-2 text-sm text-(--text)">
            <input
              id="marketing-second-discount"
              type="checkbox"
              checked={discount.enabled}
              onChange={(event) =>
                onChange({
                  ...settings,
                  coupon: { ...discount, enabled: event.target.checked },
                })
              }
            />
            Add a one-time discount to step 2
          </label>
          {discount.enabled ? (
            <span className="inline-flex flex-wrap items-center gap-2 text-sm text-(--muted)">
              <RangeNumberField
                id="marketing-discount-percent"
                label="Percent off"
                value={discount.percentOff}
                min={5}
                max={50}
                onCommit={(percentOff) =>
                  onChange({
                    ...settings,
                    coupon: { ...discount, percentOff },
                  })
                }
              />
              % off, good for
              <RangeNumberField
                id="marketing-discount-hours"
                label="Hours the discount lasts"
                value={discount.expiresHours}
                min={24}
                max={168}
                onCommit={(expiresHours) =>
                  onChange({
                    ...settings,
                    coupon: { ...discount, expiresHours },
                  })
                }
              />
              hours
            </span>
          ) : null}
        </div>
      ) : null}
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
