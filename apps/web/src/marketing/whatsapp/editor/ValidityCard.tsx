import { WHATSAPP_TEMPLATE_LIMITS as LIMITS } from "@veolms/contracts";

import { ToggleSwitch } from "../../../components/ToggleSwitch";
import { ThemedSelect } from "../../../ThemedSelect";
import {
  fieldClass,
  selectTriggerClass,
} from "../../../workshops/workshopHelpers";
import { EditorCard, FieldLabel } from "../../marketingUi";
import type { DraftCardProps } from "./ContentCard";
import { InfoHint } from "./InfoHint";
import { Field } from "./problems";

/** Meta's own choices, in seconds, within what each category allows. */
const CHOICES = [
  30, 60, 120, 180, 300, 600, 900, 1800, 3600, 10_800, 21_600, 43_200,
];
const USUAL = 600;

function duration(seconds: number): string {
  if (seconds % 3600 === 0) {
    const hours = seconds / 3600;
    return `${hours} ${hours === 1 ? "hour" : "hours"}`;
  }
  if (seconds % 60 === 0) {
    const minutes = seconds / 60;
    return `${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
  }
  return `${seconds} seconds`;
}

export function ValidityCard({ draft, onChange }: DraftCardProps) {
  const utility = draft.category === "utility";
  const [min, max] = utility
    ? [LIMITS.utilityValiditySecondsMin, LIMITS.utilityValiditySecondsMax]
    : [
        LIMITS.authenticationValiditySecondsMin,
        LIMITS.authenticationValiditySecondsMax,
      ];
  const current = draft.validitySeconds;
  const values = CHOICES.filter((value) => value >= min && value <= max);
  if (current !== null && !values.includes(current)) values.push(current);
  return (
    <EditorCard
      title="Message validity period"
      description={
        "A message not delivered in time expires and is not charged."
      }
    >
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <h3 className="m-0 text-[15px] leading-5 font-bold text-(--text)">
            Set custom validity period for your message
          </h3>
          <p className="mt-0.5 mb-0 text-sm leading-5 text-(--muted)">
            Off: WhatsApp’s standard period.
          </p>
        </div>
        <ToggleSwitch
          checked={current !== null}
          onChange={(on) => onChange({ validitySeconds: on ? USUAL : null })}
          label="Set custom validity period for your message"
        />
      </div>
      {current === null ? null : (
        <Field name="validitySeconds">
          <FieldLabel
            htmlFor="whatsapp-validity"
            info={
              <InfoHint
                about="the validity period"
                text="How long WhatsApp keeps trying, for example while the phone is off."
              />
            }
          >
            Validity period
          </FieldLabel>
          <div className={`${fieldClass} flex w-full items-center`}>
            <ThemedSelect
              id="whatsapp-validity"
              value={String(current)}
              onValueChange={(value) =>
                onChange({ validitySeconds: Number(value) })
              }
              options={values
                .sort((a, b) => a - b)
                .map((value) => [String(value), duration(value)] as const)}
              ariaLabel="Validity period"
              triggerClassName={selectTriggerClass}
            />
          </div>
        </Field>
      )}
    </EditorCard>
  );
}
