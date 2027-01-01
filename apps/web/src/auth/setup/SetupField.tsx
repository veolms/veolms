import type { ComponentProps } from "react";
import {
  LoginFieldLabel,
  loginFieldBoxClasses,
  loginInputClasses,
} from "../LoginCardParts";

export function SetupField({
  id,
  label,
  error,
  ...input
}: {
  id: string;
  label: string;
  error: string | null;
} & Omit<ComponentProps<"input">, "id" | "className">) {
  const errorId = `${id}-error`;
  return (
    <div className="flex flex-col gap-2">
      <LoginFieldLabel
        error={error}
        errorId={errorId}
        htmlFor={id}
        label={label}
      />
      <div className={loginFieldBoxClasses}>
        <input
          aria-describedby={error ? errorId : undefined}
          aria-invalid={error !== null}
          className={loginInputClasses}
          id={id}
          type="text"
          {...input}
        />
      </div>
    </div>
  );
}

/** For keys and secrets: nothing remembers, corrects or capitalises them. */
export const secretInputProps = {
  autoCapitalize: "off",
  autoCorrect: "off",
  spellCheck: false,
} as const;

/** Moves to the first wrong field; true when there was one. */
export function focusFirstError(
  errors: Record<string, string | null>,
): boolean {
  const id = Object.keys(errors).find((key) => errors[key]);
  if (id) document.getElementById(id)?.focus();
  return Boolean(id);
}
