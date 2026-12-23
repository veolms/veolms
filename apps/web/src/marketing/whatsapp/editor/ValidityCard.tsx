import { WHATSAPP_TEMPLATE_LIMITS as LIMITS } from "@veolms/contracts";

import { ThemedSelect } from "../../../ThemedSelect";
import {
  fieldClass,
  selectTriggerClass,
} from "../../../workshops/workshopHelpers";
import { EditorCard } from "../whatsappUi";
import type { DraftCardProps } from "./ContentCard";
import { Field } from "./problems";

const CHOICES = [
  30, 60, 120, 180, 300, 600, 900, 1800, 3600, 10_800, 21_600, 43_200,
];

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
  const [min, max] =
    draft.category === "utility"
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
      description="How long Meta keeps trying to deliver the message."
    >
      <Field name="validitySeconds">
        <div className={`${fieldClass} flex w-full items-center sm:max-w-60`}>
          <ThemedSelect
            value={current === null ? "" : String(current)}
            onValueChange={(value) =>
              onChange({ validitySeconds: value ? Number(value) : null })
            }
            options={[
              ["", "Meta's usual period"],
              ...values
                .sort((a, b) => a - b)
                .map((value) => [String(value), duration(value)] as const),
            ]}
            ariaLabel="Message validity period"
            triggerClassName={selectTriggerClass}
          />
        </div>
      </Field>
    </EditorCard>
  );
}
