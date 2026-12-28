import { useState, type FormEvent } from "react";
import { Checkbox } from "../../components/Checkbox";
import { cn } from "../../lib/utils";
import { useCreateSetupOwner, useStartGoogleSetup } from "../../services/auth";
import { validateEmail } from "../identifier";
import {
  LoginDivider,
  LoginFieldError,
  LoginSubmitButton,
  loginButtonClasses,
} from "../LoginCardParts";
import { GoogleBrandIcon } from "../SocialBrandIcons";
import { focusFirstError, SetupField } from "./SetupField";

const ACADEMY_ID = "setup-academy-name";
const TERMS_ID = "setup-terms";
const NAME_ID = "setup-owner-name";
const EMAIL_ID = "setup-owner-email";
const TERMS_ERROR_ID = `${TERMS_ID}-error`;

export interface SetupAccount {
  /** Null until typed: the server's name shows meanwhile. */
  academyName: string | null;
  name: string;
  email: string;
  termsAccepted: boolean;
}

const linkClasses = "underline underline-offset-2 hover:text-(--text)";

export function SetupAccountStep({
  account,
  onChange,
  serverAcademyName,
  googleAvailable,
  notice,
}: {
  account: SetupAccount;
  onChange: (changes: Partial<SetupAccount>) => void;
  serverAcademyName: string;
  googleAvailable: boolean;
  notice: string | null;
}) {
  const createOwner = useCreateSetupOwner();
  const startGoogle = useStartGoogleSetup();
  const [errors, setErrors] = useState<Record<string, string | null>>({});
  const academyName = account.academyName ?? serverAcademyName;
  const busy = createOwner.isPending || startGoogle.isPending;
  const formError =
    createOwner.error?.message ??
    startGoogle.error?.message ??
    (createOwner.isIdle && startGoogle.isIdle ? notice : null);

  const change = (id: string, changes: Partial<SetupAccount>) => {
    setErrors((current) => ({ ...current, [id]: null }));
    onChange(changes);
  };

  // What both ways of making the account need.
  const sharedErrors = () => ({
    [ACADEMY_ID]: academyName.trim() ? null : "Enter your academy name.",
    [TERMS_ID]: account.termsAccepted ? null : "Accept the terms to continue.",
  });

  const continueWithGoogle = () => {
    const found = sharedErrors();
    setErrors(found);
    if (focusFirstError(found)) return;
    createOwner.reset();
    startGoogle.mutate(
      { academyName: academyName.trim() },
      { onSuccess: ({ url }) => window.location.assign(url) },
    );
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const found = {
      ...sharedErrors(),
      [NAME_ID]: account.name.trim() ? null : "Enter your name.",
      [EMAIL_ID]: validateEmail(account.email) ? "Enter a valid email." : null,
    };
    setErrors(found);
    if (focusFirstError(found)) return;
    startGoogle.reset();
    createOwner.mutate({
      academyName: academyName.trim(),
      name: account.name.trim(),
      email: account.email.trim(),
    });
  };

  return (
    <form className="flex flex-col gap-3.5" noValidate onSubmit={submit}>
      <SetupField
        autoComplete="organization"
        error={errors[ACADEMY_ID] ?? null}
        id={ACADEMY_ID}
        label="Academy name"
        maxLength={255}
        onChange={(event) =>
          change(ACADEMY_ID, { academyName: event.target.value })
        }
        value={academyName}
      />

      <div className="text-(--muted)">
        <Checkbox
          checked={account.termsAccepted}
          className="-mx-2.5"
          describedBy={errors[TERMS_ID] ? TERMS_ERROR_ID : undefined}
          id={TERMS_ID}
          label={
            <span>
              I agree to the{" "}
              <a
                className={linkClasses}
                href="https://veolms.org/terms"
                rel="noreferrer"
                target="_blank"
              >
                Terms of Service
              </a>{" "}
              and{" "}
              <a
                className={linkClasses}
                href="https://veolms.org/privacy"
                rel="noreferrer"
                target="_blank"
              >
                Privacy Policy
              </a>
              .
            </span>
          }
          onCheckedChange={(termsAccepted) =>
            change(TERMS_ID, { termsAccepted })
          }
        />
        {errors[TERMS_ID] ? (
          <LoginFieldError id={TERMS_ERROR_ID}>
            {errors[TERMS_ID]}
          </LoginFieldError>
        ) : null}
      </div>

      {googleAvailable ? (
        <>
          <button
            aria-busy={startGoogle.isPending}
            className={cn(
              loginButtonClasses.base,
              loginButtonClasses.secondary,
            )}
            disabled={busy}
            onClick={continueWithGoogle}
            type="button"
          >
            <GoogleBrandIcon />
            Continue with Google
          </button>
          <LoginDivider />
        </>
      ) : null}

      <SetupField
        autoComplete="name"
        error={errors[NAME_ID] ?? null}
        id={NAME_ID}
        label="Your name"
        maxLength={100}
        onChange={(event) => change(NAME_ID, { name: event.target.value })}
        value={account.name}
      />
      <SetupField
        autoComplete="email"
        error={errors[EMAIL_ID] ?? null}
        id={EMAIL_ID}
        inputMode="email"
        label="Your email"
        onChange={(event) => change(EMAIL_ID, { email: event.target.value })}
        type="email"
        value={account.email}
      />

      {formError ? (
        <LoginFieldError id="setup-account-error">{formError}</LoginFieldError>
      ) : null}

      <LoginSubmitButton
        busy={createOwner.isPending}
        busyLabel="Creating your account…"
        disabled={busy}
        label="Continue to storage"
      />
    </form>
  );
}
