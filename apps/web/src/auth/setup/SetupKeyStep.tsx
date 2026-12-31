import { useState, type FormEvent } from "react";
import { LoginFieldError, LoginSubmitButton } from "../LoginCardParts";
import { useVerifySetupToken } from "../../services/auth";
import { focusFirstError, secretInputProps, SetupField } from "./SetupField";

const KEY_ID = "setup-key";

export function SetupKeyStep({
  setupKey,
  onSetupKeyChange,
  notice,
}: {
  setupKey: string;
  onSetupKeyChange: (value: string) => void;
  /** Why the key is asked for, until it is sent again. */
  notice: string | null;
}) {
  const verify = useVerifySetupToken();
  const [keyError, setKeyError] = useState<string | null>(null);
  const error = verify.isIdle
    ? notice
    : (verify.error?.message ??
      // Still on this step after a success: the cookie was not kept.
      (verify.isSuccess
        ? "This browser did not keep the setup session. Allow cookies and try again."
        : null));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const message = setupKey.trim() ? null : "Paste your setup key.";
    setKeyError(message);
    if (focusFirstError({ [KEY_ID]: message })) return;
    verify.mutate(setupKey.trim());
  };

  return (
    <form className="flex flex-col gap-3.5" noValidate onSubmit={submit}>
      <SetupField
        {...secretInputProps}
        autoComplete="new-password"
        error={keyError}
        id={KEY_ID}
        label="Setup key"
        onChange={(event) => {
          setKeyError(null);
          onSetupKeyChange(event.target.value);
        }}
        type="password"
        value={setupKey}
      />
      {error ? (
        <LoginFieldError id="setup-key-form-error">{error}</LoginFieldError>
      ) : null}
      <LoginSubmitButton
        busy={verify.isPending}
        busyLabel="Checking…"
        label="Continue"
      />
    </form>
  );
}
