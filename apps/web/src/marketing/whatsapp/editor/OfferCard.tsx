import { WHATSAPP_TEMPLATE_LIMITS as LIMITS } from "@veolms/contracts";

import { ToggleSwitch } from "../../../components/ToggleSwitch";
import { EditorCard, FieldLabel } from "../../marketingUi";
import type { DraftCardProps } from "./ContentCard";
import { CountedInput } from "./CountedInput";
import { Field } from "./problems";

export function OfferCard({ draft, onChange }: DraftCardProps) {
  const offer = draft.offer ?? { text: "", hasExpiration: true };
  return (
    <EditorCard
      title="Limited-time offer"
      description="The box above your message."
    >
      <Field name="offer.text">
        {(field) => (
          <>
            <FieldLabel htmlFor="whatsapp-offer-text">Offer heading</FieldLabel>
            <CountedInput
              id="whatsapp-offer-text"
              value={offer.text}
              max={LIMITS.offerText}
              aria-invalid={field.invalid}
              aria-describedby={field.describedBy}
              onChange={(event) =>
                onChange({ offer: { ...offer, text: event.target.value } })
              }
              placeholder="Offer ends soon"
            />
          </>
        )}
      </Field>
      <div className="flex items-center justify-between gap-3">
        <span className="min-w-0 text-[13px] text-(--text)">
          Show a countdown
          <span className="block text-[12px] text-(--muted)">
            You choose when the offer ends each time you send it.
          </span>
        </span>
        <ToggleSwitch
          checked={offer.hasExpiration}
          onChange={(hasExpiration) =>
            onChange({ offer: { ...offer, hasExpiration } })
          }
          label="Show a countdown"
        />
      </div>
    </EditorCard>
  );
}
