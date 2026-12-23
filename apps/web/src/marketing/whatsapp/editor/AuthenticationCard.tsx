import { WHATSAPP_TEMPLATE_LIMITS as LIMITS } from "@veolms/contracts";

import { ToggleSwitch } from "../../../components/ToggleSwitch";
import { fieldClass } from "../../../workshops/workshopHelpers";
import { EditorCard, FieldLabel } from "../whatsappUi";
import type { DraftCardProps } from "./ContentCard";
import { Field } from "./problems";

/** A passcode message: Meta fixes the words; a few choices remain. */
export function AuthenticationCard({ draft, onChange }: DraftCardProps) {
  const auth = draft.authentication ?? {
    securityRecommendation: true,
    codeExpirationMinutes: 10,
    buttonText: "Copy code",
  };
  const set = (changes: Partial<typeof auth>) =>
    onChange({ authentication: { ...auth, ...changes } });
  return (
    <EditorCard
      title="Content"
      description="Meta writes the words of a passcode message. The preview shows them."
    >
      <div className="flex items-center justify-between gap-3">
        <span className="min-w-0 text-[13px] text-(--text)">
          Add security advice
          <span className="block text-[12px] text-(--muted)">
            “For your security, do not share this code.”
          </span>
        </span>
        <ToggleSwitch
          checked={auth.securityRecommendation}
          onChange={(securityRecommendation) => set({ securityRecommendation })}
          label="Add security advice"
        />
      </div>
      <Field name="authentication.codeExpirationMinutes">
        {(field) => (
          <>
            <FieldLabel htmlFor="whatsapp-auth-expiry" hint="Optional">
              Code expires after (minutes)
            </FieldLabel>
            <input
              id="whatsapp-auth-expiry"
              type="number"
              inputMode="numeric"
              min={LIMITS.codeExpirationMinutesMin}
              max={LIMITS.codeExpirationMinutesMax}
              value={auth.codeExpirationMinutes ?? ""}
              aria-invalid={field.invalid}
              aria-describedby={field.describedBy}
              onChange={(event) =>
                set({
                  codeExpirationMinutes: event.target.value
                    ? Math.round(Number(event.target.value))
                    : null,
                })
              }
              className={`${fieldClass} w-32`}
            />
          </>
        )}
      </Field>
      <Field name="authentication.buttonText">
        {(field) => (
          <>
            <FieldLabel
              htmlFor="whatsapp-auth-button"
              hint={`${auth.buttonText.length}/${LIMITS.authenticationButtonText}`}
            >
              Button text
            </FieldLabel>
            <input
              id="whatsapp-auth-button"
              value={auth.buttonText}
              maxLength={LIMITS.authenticationButtonText}
              aria-invalid={field.invalid}
              aria-describedby={field.describedBy}
              onChange={(event) => set({ buttonText: event.target.value })}
              className={`${fieldClass} w-full`}
            />
          </>
        )}
      </Field>
    </EditorCard>
  );
}
