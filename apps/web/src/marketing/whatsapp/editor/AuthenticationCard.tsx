import { WHATSAPP_TEMPLATE_LIMITS as LIMITS } from "@veolms/contracts";

import { Checkbox } from "../../../components/Checkbox";
import { cn } from "../../../lib/utils";
import { fieldClass } from "../../../workshops/workshopHelpers";
import { EditorCard, FieldLabel, TextLink } from "../../marketingUi";
import type { DraftCardProps } from "./ContentCard";
import { Field } from "./problems";
import { WHATSAPP_MANAGER_URL } from "./templateTypes";

const DELIVERY = [
  ["Zero-tap auto-fill", "Filled in without a tap, on Android."],
  ["One-tap auto-fill", "Sent to your app with one tap."],
  ["Copy code", "Students copy the code and paste it."],
] as const;

/** A passcode message: Meta fixes the words; a few choices remain. */
export function AuthenticationCard({ draft, onChange }: DraftCardProps) {
  const auth = draft.authentication ?? {
    securityRecommendation: true,
    codeExpirationMinutes: null,
    buttonText: "Copy code",
  };
  const set = (changes: Partial<typeof auth>) =>
    onChange({ authentication: { ...auth, ...changes } });
  const minutes = auth.codeExpirationMinutes;
  return (
    <>
      <EditorCard
        title="Code delivery setup"
        description={
          <>
            How the code gets into your app.{" "}
            <TextLink href="https://developers.facebook.com/docs/whatsapp/business-management-api/authentication-templates/">
              About passcodes
            </TextLink>
          </>
        }
        className="gap-3"
      >
        <ul className="m-0 grid list-none gap-1 p-0">
          {DELIVERY.map(([label, line]) => {
            const chosen = label === "Copy code";
            return (
              <li
                key={label}
                className={cn(
                  "flex min-w-0 items-start gap-2.5 rounded-lg px-2 py-2",
                  chosen && "bg-(--accent)/12",
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "grid size-6 shrink-0 place-items-center rounded-full border border-solid",
                    chosen
                      ? "border-(--accent) bg-(--accent)/15"
                      : "border-[color-mix(in_srgb,var(--text)_14%,transparent)]",
                  )}
                >
                  {chosen ? (
                    <span className="size-3 rounded-full bg-(--accent)" />
                  ) : null}
                </span>
                <p className="m-0 min-w-0 text-xs leading-4 text-(--muted)">
                  <span className="mb-0.5 block text-sm leading-5 text-(--text)">
                    {label}
                    {chosen ? <span className="sr-only"> (used)</span> : null}
                  </span>
                  {line}{" "}
                  {chosen ? null : (
                    <TextLink href={WHATSAPP_MANAGER_URL}>
                      Set it up in WhatsApp Manager
                    </TextLink>
                  )}
                </p>
              </li>
            );
          })}
        </ul>
      </EditorCard>
      <EditorCard
        title="Content"
        description="Meta fixes the words. You can add:"
        className="gap-2"
      >
        <Checkbox
          checked={auth.securityRecommendation}
          onCheckedChange={(securityRecommendation) =>
            set({ securityRecommendation })
          }
          label="Add security recommendation"
          className="-ml-2.5 justify-self-start"
        />
        <Checkbox
          checked={minutes !== null}
          onCheckedChange={(on) =>
            set({ codeExpirationMinutes: on ? 10 : null })
          }
          label="Add expiry time for the code"
          className="-ml-2.5 justify-self-start"
        />
        {minutes === null ? null : (
          <Field
            name="authentication.codeExpirationMinutes"
            className="sm:max-w-52"
          >
            {(field) => (
              <>
                <FieldLabel htmlFor="whatsapp-auth-expiry">
                  Expires in (minutes)
                </FieldLabel>
                <input
                  id="whatsapp-auth-expiry"
                  type="number"
                  inputMode="numeric"
                  min={LIMITS.codeExpirationMinutesMin}
                  max={LIMITS.codeExpirationMinutesMax}
                  value={minutes || ""}
                  aria-invalid={field.invalid}
                  aria-describedby={field.describedBy}
                  onChange={(event) =>
                    set({
                      codeExpirationMinutes: Math.round(
                        Number(event.target.value),
                      ),
                    })
                  }
                  className={`${fieldClass} w-full`}
                />
              </>
            )}
          </Field>
        )}
      </EditorCard>
    </>
  );
}
